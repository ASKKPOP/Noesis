import Combine
import Foundation
import WalletConnectNetworking
import WalletConnectPairing
import WalletConnectRelay
import WalletConnectSign
import WalletConnectSigner
import WalletConnectKMS
import WalletConnectUtils
import Events

/// WalletConnect as the app's way to a wallet on a phone (D-APP-18). The app is the asking side only: it
/// offers a connection, and asks for one `personal_sign`. It never holds a wallet key.
/// Each link is its own WalletConnect client with everything in memory: nothing is written to the Mac, and
/// nothing is left when the link is closed. (The SDK's own setup keeps keys in a keychain this app may not
/// use; see patch-walletconnect.sh.)
final class WalletConnectLink: WalletLink, @unchecked Sendable {
    private let lock = NSLock()
    private var topic: String?
    private let relay: RelayClient
    private let client: SignClient

    init(projectID: String) {
        let quiet = ConsoleLogger(loggingLevel: .off)
        let keys = MemoryKeys(), store = RuntimeKeyValueStorage(), events = NoEvents()
        relay = RelayClientFactory.create(relayHost: "relay.walletconnect.org", projectId: projectID, keyValueStorage: store,
                                          keychainStorage: keys, socketFactory: Sockets(), socketConnectionType: .manual,
                                          networkMonitor: NetworkMonitor(), logger: quiet)
        let network = NetworkingClientFactory.create(relayClient: relay, logger: quiet, keychainStorage: keys, keyValueStorage: store)
        let pairing = PairingClientFactory.create(logger: quiet, keyValueStorage: store, keychainStorage: keys,
                                                  networkingClient: network, eventsClient: events)
        let metadata = AppMetadata(
            name: "Nous", description: "The Nous desktop app signs in to a Grid's Portal.", url: "https://noesiis.com",
            icons: ["https://noesiis.com/icon.png"],
            // The app takes no link back from a wallet: the answer comes over the relay.
            redirect: (try? AppMetadata.Redirect(native: "nous://", universal: nil))!)
        client = SignClientFactory.create(metadata: metadata, logger: quiet, keyValueStorage: store, keychainStorage: keys,
                                          pairingClient: pairing, networkingClient: network, iatProvider: DefaultIATProvider(),
                                          projectId: projectID, crypto: Hashes(), eventsClient: events)
    }

    func open() async throws -> String {
        guard let mainnet = Blockchain("eip155:1") else { throw WalletLinkError(reason: "WalletConnect could not start.") }
        let unreachable = WalletLinkError(reason: "WalletConnect could not be reached. Check the network and the project ID.")
        let client = self.client, relay = self.relay
        // The relay does not answer a project it does not know: give up after half a minute.
        return try await withThrowingTaskGroup(of: String.self) { group in
            group.addTask {
                do {
                    try relay.connect()
                    return try await client.connect(namespaces: ["eip155": ProposalNamespace(chains: [mainnet], methods: ["personal_sign"], events: [])]).absoluteString
                } catch is CancellationError {
                    throw CancellationError()
                } catch {
                    throw unreachable
                }
            }
            group.addTask {
                try await Task.sleep(for: .seconds(30))
                throw unreachable
            }
            defer { group.cancelAll() }
            guard let uri = try await group.next() else { throw unreachable }
            return uri
        }
    }

    private enum Taken { case session(Session), refused(String) }

    func account() async throws -> WalletAccount {
        let settled = client.sessionSettlePublisher.map { Taken.session($0.session) }
        let refused = client.sessionRejectionPublisher.map { Taken.refused($0.1.message) }
        switch try await Self.first(settled.merge(with: refused).eraseToAnyPublisher()) {
        case .refused: throw WalletLinkError(reason: "The wallet refused the connection.")
        case .session(let session):
            lock.withLock { topic = session.topic }
            guard let account = session.accounts.first(where: { $0.blockchain.namespace == "eip155" }),
                  let chain = Int(account.blockchain.reference)
            else { throw WalletLinkError(reason: "The wallet shared no Ethereum account.") }
            return WalletAccount(address: account.address, chainId: chain, topic: session.topic)
        }
    }

    func sign(_ text: String, by account: WalletAccount) async throws -> String {
        guard let chain = Blockchain("eip155:\(account.chainId)") else { throw WalletLinkError(reason: "The wallet's chain could not be read.") }
        let request = try Request(topic: account.topic, method: "personal_sign",
                                  params: AnyCodable([WalletQR.hex(text), account.address]), chainId: chain)
        let answers = client.sessionResponsePublisher.filter { $0.id == request.id }.eraseToAnyPublisher()
        let answer = try await Self.first(answers) {
            do { try await client.request(params: request) } catch {
                throw WalletLinkError(reason: "The wallet could not be asked to sign.")
            }
        }
        switch answer.result {
        case .response(let value):
            guard let signature = try? value.get(String.self) else { throw WalletLinkError(reason: "The wallet's answer was not a signature.") }
            return signature
        case .error: throw WalletLinkError(reason: "The wallet refused to sign.")
        }
    }

    func close() async {
        if let topic = lock.withLock({ () -> String? in defer { self.topic = nil }; return self.topic }) {
            try? await client.disconnect(topic: topic)
        }
        try? relay.disconnect(closeCode: .normalClosure)
    }

    /// The first value a publisher sends after `action` ran; listening starts before `action`, so an answer
    /// that comes at once is not missed. Ends with CancellationError when the task is cancelled.
    private static func first<T>(_ publisher: AnyPublisher<T, Never>, after action: () async throws -> Void = {}) async throws -> T {
        var listening: AnyCancellable?
        let values = AsyncStream<T> { stream in listening = publisher.sink { stream.yield($0) } }
        defer { listening?.cancel() }
        try await action()
        for await value in values { return value }
        throw CancellationError()
    }
}

/// The relay's web socket on the Mac's own URLSession (the SDK brings none).
private struct Sockets: WebSocketFactory {
    func create(with url: URL) -> WebSocketConnecting { Socket(url: url) }
}

private final class Socket: NSObject, WebSocketConnecting, URLSessionWebSocketDelegate, @unchecked Sendable {
    var isConnected = false
    var onConnect: (() -> Void)?
    var onDisconnect: ((Error?) -> Void)?
    var onText: ((String) -> Void)?
    var request: URLRequest
    private var task: URLSessionWebSocketTask?
    private lazy var session = URLSession(configuration: .ephemeral, delegate: self, delegateQueue: nil)

    init(url: URL) { request = URLRequest(url: url) }

    func connect() {
        let task = session.webSocketTask(with: request)
        self.task = task
        task.resume()
        listen(task)
    }

    func disconnect() {
        task?.cancel(with: .normalClosure, reason: nil)
        ended(task, nil)
    }

    func write(string: String, completion: (() -> Void)?) {
        task?.send(.string(string)) { _ in completion?() }
    }

    private func listen(_ task: URLSessionWebSocketTask) {
        task.receive { [weak self] result in
            guard let self, self.task === task else { return }
            switch result {
            case .success(.string(let text)): self.onText?(text)
            case .success: break
            case .failure(let error): return self.ended(task, error)
            }
            self.listen(task)
        }
    }

    /// One "disconnected" per connection, whichever way it ended.
    private func ended(_ task: URLSessionWebSocketTask?, _ error: Error?) {
        guard let task, self.task === task else { return }
        self.task = nil
        isConnected = false
        onDisconnect?(error)
    }

    func urlSession(_ session: URLSession, webSocketTask: URLSessionWebSocketTask, didOpenWithProtocol protocol: String?) {
        guard task === webSocketTask else { return }
        isConnected = true
        onConnect?()
    }

    func urlSession(_ session: URLSession, webSocketTask: URLSessionWebSocketTask, didCloseWith closeCode: URLSessionWebSocketTask.CloseCode, reason: Data?) {
        ended(webSocketTask, nil)
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        ended(task as? URLSessionWebSocketTask, error)
    }
}

/// The SDK asks for these to check a wallet's signature itself. The app does not: the Grid checks it. The
/// hash is real; recovering a key is not offered, so the SDK's own check can never pass by mistake.
private struct Hashes: CryptoProvider {
    struct NotOffered: Error {}
    func recoverPubKey(signature: EthereumSignature, message: Data) throws -> Data { throw NotOffered() }
    func keccak256(_ data: Data) -> Data { Keccak.hash256(data) }
}

/// The SDK's key store, in memory: a connection's keys live as long as the link and no longer.
private final class MemoryKeys: KeychainStorageProtocol, @unchecked Sendable {
    struct Missing: Error {}
    private let lock = NSLock()
    private var items: [String: Data] = [:]
    func add<T: GenericPasswordConvertible>(_ item: T, forKey key: String) throws { lock.withLock { items[key] = item.rawRepresentation } }
    func read<T: GenericPasswordConvertible>(key: String) throws -> T {
        guard let data = lock.withLock({ items[key] }) else { throw Missing() }
        return try T(rawRepresentation: data)
    }
    func delete(key: String) throws { lock.withLock { _ = items.removeValue(forKey: key) } }
    func deleteAll() throws { lock.withLock { items.removeAll() } }
}

/// The SDK's usage reports: none are kept or sent.
private struct NoEvents: EventsClientProtocol {
    func startTrace(topic: String) {}
    func saveTraceEvent(_ event: TraceEventItem) {}
    func setTopic(_ topic: String) {}
    func setTelemetryEnabled(_ enabled: Bool) {}
    func saveMessageEvent(_ event: MessageEventType) {}
}
