import SwiftUI

/// The sidebar's foot: connect a wallet, or show the connected one. With a WalletConnect project set
/// (D-APP-17) the app shows a QR code for a phone wallet and signs in itself; without one, or when the
/// person asks, it goes through the Portal in the browser and waits for the sign-in to come back.
/// The work is GridAccount's; this only shows it.
struct WalletFooter: View {
    @EnvironmentObject private var app: AppModel
    @EnvironmentObject private var account: GridAccount

    var body: some View {
        Group {
            if let wallet = account.wallet {
                connected(wallet)
            } else if case .waiting = account.handoff {
                waiting
            } else {
                connect
            }
        }
        .padding(.horizontal, 16)
        .popover(isPresented: Binding(get: { account.qr != .idle }, set: { if !$0 { account.cancelWalletQR() } }), arrowEdge: .trailing) {
            WalletQRPanel(browser: browser)
        }
    }

    /// Sign in through the Portal in the Mac's browser instead.
    private func browser() {
        account.cancelWalletQR()
        guard let grid = app.settings.grid, let portal = app.portal else { return }
        Task { await account.connectWallet(grid: grid, portal: portal) }
    }

    /// `0x1234…abcd`: the start and end people compare a wallet address by.
    static func short(_ address: String) -> String {
        address.count > 10 ? "\(address.prefix(6))…\(address.suffix(4))" : address
    }

    private func connected(_ wallet: String) -> some View {
        HStack(spacing: 8) {
            Circle().fill(.green).frame(width: 8, height: 8)
            Text(Self.short(wallet))
                .font(.system(.body, design: .monospaced))
                .textSelection(.enabled)
                .help(wallet)
            Spacer(minLength: 4)
            Button("Disconnect") {
                Task {
                    if let grid = app.settings.grid { await account.signOut(email: app.settings.accountEmail, grid: grid) }
                    app.settings.accountEmail = ""
                }
            }
            .controlSize(.small)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .background(Capsule().fill(.quaternary))
    }

    private var waiting: some View {
        HStack(spacing: 8) {
            ProgressView().controlSize(.small)
            Text("Waiting for the browser…").font(.callout)
            Spacer(minLength: 4)
            Button("Cancel") { account.cancelConnectWallet() }.controlSize(.small)
        }
        .padding(.vertical, 8)
    }

    private var connect: some View {
        VStack(alignment: .leading, spacing: 6) {
            Button {
                guard let grid = app.settings.grid, let portal = app.portal else { return }
                guard let project = WalletQR.projectID else { return browser() }
                Task { await account.connectWalletByQR(grid: grid, portal: portal, link: WalletConnectLink(projectID: project)) }
            } label: {
                Text("Connect Wallet").fontWeight(.semibold).frame(maxWidth: .infinity)
            }
            .buttonStyle(.borderedProminent)
            .tint(coral)
            .controlSize(.large)
            .disabled(app.settings.grid == nil || app.portal == nil || account.handoff == .starting || account.qr.busy)
            .help(WalletQR.projectID == nil
                  ? "Sign in with a wallet on the Portal, in your browser; the sign-in comes back to this app."
                  : "Scan a QR code with your phone's wallet and approve the sign-in there.")
            if case .failed(let why) = account.handoff {
                Text(why).font(.caption).foregroundStyle(coral).fixedSize(horizontal: false, vertical: true)
            } else if account.signedInWithoutWallet {
                Text("Signed in from the browser, no wallet linked. Sign in there with a wallet to link one.")
                    .font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            }
        }
    }
}

/// The in-app wallet connection, step by step: the QR code, the wallet's approval, the Grid's check.
private struct WalletQRPanel: View {
    @EnvironmentObject private var account: GridAccount
    let browser: () -> Void

    var body: some View {
        VStack(spacing: 12) {
            Text("Connect Wallet").font(.headline)
            switch account.qr {
            case .idle, .preparing:
                ProgressView().frame(width: 220, height: 220)
                Text("Getting a code…").font(.callout).foregroundStyle(.secondary)
            case .scan(let uri):
                if let image = WalletQR.image(for: uri) {
                    Image(nsImage: image).interpolation(.none).resizable().frame(width: 220, height: 220)
                        .padding(8).background(Color.white, in: RoundedRectangle(cornerRadius: 8))
                        .accessibilityLabel("QR code for your wallet")
                }
                Text("Scan this with your phone's wallet app, then approve the connection there.")
                    .font(.callout).foregroundStyle(.secondary).multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
                Button("Copy the link instead") {
                    NSPasteboard.general.clearContents()
                    NSPasteboard.general.setString(uri, forType: .string)
                }.buttonStyle(.link)
            case .approve(let address):
                ProgressView().controlSize(.large).padding(.vertical, 20)
                Text(WalletFooter.short(address)).font(.system(.body, design: .monospaced))
                Text("Approve the sign-in message in your wallet. It costs nothing and moves nothing.")
                    .font(.callout).foregroundStyle(.secondary).multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
            case .checking:
                ProgressView().controlSize(.large).padding(.vertical, 20)
                Text("The Grid is checking the signature…").font(.callout).foregroundStyle(.secondary)
            case .failed(let why):
                Image(systemName: "exclamationmark.triangle").font(.largeTitle).foregroundStyle(coral).padding(.vertical, 12)
                Text(why).font(.callout).multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
            }
            Divider()
            HStack {
                Button("Use the browser instead", action: browser).buttonStyle(.link)
                Spacer()
                Button(account.qr.busy ? "Cancel" : "Close") { account.cancelWalletQR() }.keyboardShortcut(.cancelAction)
            }
        }
        .padding(16)
        .frame(width: 280)
    }
}
