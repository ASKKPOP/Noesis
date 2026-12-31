import AppKit
import Combine
import SwiftUI
import UniformTypeIdentifiers

enum Pane: String, CaseIterable, Identifiable {
    case dashboard, chat, map, grid, myNous, works, profile, memory, wiki, skills, connectors, localAI, logs, config
    case helpCenter, guide, faq, glossary, support

    var id: String { rawValue }

    var title: String {
        switch self {
        case .dashboard: return "Dashboard"
        case .chat: return "Chat"
        case .map: return "3D Map"
        case .grid: return "Grid Access"
        case .myNous: return "My Nous"
        case .works: return "Works"
        case .profile: return "Profile"
        case .memory: return "Memory"
        case .wiki: return "Personal Wiki"
        case .skills: return "Skills"
        case .connectors: return "Connectors"
        case .localAI: return "Local AI"
        case .logs: return "Brain Process"
        case .config: return "Configuration"
        case .helpCenter: return "Help Center"
        case .guide: return "Getting Started"
        case .faq: return "FAQ"
        case .glossary: return "Glossary"
        case .support: return "Support"
        }
    }

    var symbol: String {
        switch self {
        case .dashboard: return "square.grid.2x2"
        case .chat: return "bubble.left.and.bubble.right"
        case .map: return "globe"
        case .grid: return "person.badge.key"
        case .myNous: return "person.2"
        case .works: return "checklist"
        case .profile: return "person.text.rectangle"
        case .memory: return "clock.arrow.circlepath"
        case .wiki: return "book"
        case .skills: return "wand.and.stars"
        case .connectors: return "point.3.connected.trianglepath.dotted"
        case .localAI: return "cpu"
        case .logs: return "terminal"
        case .config: return "doc.text"
        case .helpCenter: return "questionmark.circle"
        case .guide: return "flag"
        case .faq: return "text.bubble"
        case .glossary: return "character.book.closed"
        case .support: return "lifepreserver"
        }
    }

    /// The Help rows of the sidebar, in order: the app's own screens, drawn from the Portal's help (D-EMBED-02).
    static let help: [Pane] = [.helpCenter, .guide, .faq, .glossary, .support]

    /// The Portal page a Help row stands for: its "Open on the Portal" button, and the source of its text.
    var portalPath: String? {
        switch self {
        case .helpCenter: return "/portal/help"
        case .guide: return "/portal/help/guide"
        case .faq: return "/portal/help/faq"
        case .glossary: return "/portal/help/glossary"
        case .support: return "/portal/help/contact"
        default: return nil
        }
    }
}

struct ChatMessage: Codable, Identifiable, Equatable {
    enum Role: String, Codable { case human, nous, problem }
    var id = UUID()
    let role: Role
    let text: String
    var date = Date()
    /// What the Nous did to give this reply (tools it ran); nil for older saved chats.
    var actions: [ChatAction]? = nil
    /// The answers the Nous offered when it asked its owner a question (D-MIND-16); nil otherwise.
    var choices: [String]? = nil
    /// The Nous's step list at the end of a longer job (three or more steps); nil otherwise.
    var plan: [PlanStep]? = nil
    /// Small copies (JPEG) of the images sent with this message (D-APP-17); nil when there were none.
    var images: [Data]? = nil

    var legacyChoices: [String]? { choices.flatMap { $0.isEmpty ? nil : $0 } }
}

/// Everything the window shows: settings, the Brain process, and the conversation.
@MainActor
final class AppModel: ObservableObject {
    let discussionEdits = PassthroughSubject<DiscussionEdit, Never>()
    @Published var pane: Pane = .myNous {
        didSet {
            if pane != oldValue {
                detail = nil
                consent.cancel()
                processResult = nil
            }
        }
    }
    @Published var selectedGrid = DesktopGrid.genesis
    @Published var detail: Pane?
    @Published var consent = ProcessConsent()
    @Published var processResult: String?
    @Published private(set) var executingProcess: ProcessCommand?

    func openDetail(_ target: Pane) {
        if pane == .myNous || pane == .chat { detail = target }
        else { pane = target }
    }

    func openRegistration() {
        pane = .myNous
        detail = .myNous
    }

    func processButton(_ command: ProcessCommand) {
        guard executingProcess == nil else { return }
        if pane == .myNous || pane == .chat {
            requestProcess(command)
        } else {
            switch command {
            case .start: startBrain()
            case .stop: stopBrain()
            case .restart: break
            }
        }
    }

    func requestProcess(_ command: ProcessCommand) {
        guard executingProcess == nil else { return }
        processResult = nil
        consent.request(command)
    }

    func confirmProcess() {
        guard let command = consent.confirm(), executingProcess == nil else { return }
        switch command {
        case .start:
            guard !brain.isRunning else { processResult = "Brain already running."; return }
            executingProcess = command
            startBrain()
        case .stop:
            if brain.isRunning { executingProcess = command }
            else { processResult = "Brain stopped." }
            stopBrain()
        case .restart:
            guard brain.isRunning else { processResult = "Brain stopped. Choose Start."; return }
            executingProcess = command
            brain.stop()
        }
    }
    @Published var settings: AppSettings { didSet { if settings != oldValue { settingsChanged(from: oldValue) } } }
    @Published var omlxKeyRevision = 0 {
        didSet { resetLocalAIWatch() }
    }
    @Published private var runningLocalModelServer: LocalModels.Server?
    @Published private(set) var secret: String
    @Published private(set) var needsChatChoice = false
    @Published private(set) var chatFileError: String?
    @Published private(set) var chatGeneration = UUID()
    private var runningChatProfile: String?
    @Published private(set) var messages: [ChatMessage] = []
    @Published private(set) var waitingForReply = false
    private var replyAPI: BrainAPI?
    /// What the Nous is doing right now, while it answers (D-MIND-16 working messages).
    @Published private(set) var liveSteps: [LiveStep] = []
    /// The step list the Nous is working through (D-MIND-16); empty unless the job has three or more steps.
    @Published private(set) var livePlan: [PlanStep] = []
    /// Stop was pressed for the running turn.
    @Published private(set) var stopping = false
    /// The running turn's working words (`WorkingWords`) and when the turn began.
    @Published private(set) var workingWords: [String] = WorkingWords.all
    @Published private(set) var workingSince = Date()
    @Published var startProblem: String?
    /// A connector the owner confirmed in chat that needs secret values: Chat opens the Add connector sheet
    /// filled in with it, and nothing is written until the owner types the values and clicks Add.
    @Published var connectorToAdd: Connectors.Connector?
    /// Why the Brain is not up right now while it is meant to be, and what the app is doing about it.
    @Published private(set) var brainNotice: String?
    /// Set while the local model server does not answer.
    @Published private(set) var localAINotice: String?
    /// Why the last alert did not also go out by email, if it did not.
    @Published private(set) var emailNotice: String?

    let viewer = ViewerModel()
    let brain = BrainProcess()
    let map = MapBrowser()
    let account = GridAccount()
    let localAI = LocalAIMonitor()
    let installer = BrainInstaller()

    init() {
        settings = AppFiles.loadSettings()
        secret = AppFiles.brainSecret()
        loadProfile()
        messages = loadMessages()
        stopBrainWhenKilled()
        brain.onExit = { [weak self] in self?.brainExited() }
        // No Brain yet: get the latest one by itself. A Brain this app installed: look for a newer one.
        Task { [weak self] in
            guard let self else { return }
            if BrainLaunch.needsPythonInstall(self.settings) { await self.installBrain() }
            else if !self.settings.managedBrainVersion.isEmpty { await self.installer.check(installedTag: self.settings.managedBrainVersion) }
        }
    }

    /// Download, check and install the latest Brain, then use it. A running Brain is restarted on
    /// the new one; on any failure nothing changes (the installer says why).
    func installBrain() async {
        guard let done = await installer.installLatest() else { return }
        settings = BrainRelease.settings(settings, after: (done.tag, done.brainDir))
        if brain.isRunning {
            brain.stop()
            startProblem = launchBrain()
        }
    }

    private var termination: DispatchSourceSignal?

    /// Being terminated from outside is quitting: the Nous keeps running or stops exactly as on Quit (D-APP-12),
    /// and a Brain left running has its record, so the app takes it back when it opens.
    private func stopBrainWhenKilled() {
        signal(SIGTERM, SIG_IGN)
        let source = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
        source.setEventHandler { [weak self] in
            self?.happened(.terminating)
            exit(0)
        }
        source.resume()
        termination = source
    }

    private var life = AppLife.State()

    /// The app opened, quit, or its window opened or closed (P-BGRUN-02): the work runs for the app's whole life.
    func happened(_ event: AppLife.Event) {
        let (state, steps) = AppLife.next(life, event)
        life = state
        for step in steps {
            switch step {
            case .startWork: startWork()
            case .quit: quit()
            }
        }
    }

    private func startWork() {
        // A configuration path may be given on the command line.
        if let path = CommandLine.arguments.dropFirst().first(where: { !$0.hasPrefix("-") }) {
            useConfig(at: path)
        }
        Task { await restoreAccount() }
        Task { await keepAlive() }
        Task { await localAI.watch { self.settings.brainProvider == .ollama ? self.settings.ollamaHost : nil } }
    }

    var localModelServer: LocalModels.Server? { settings.localModelServer(keyRevision: omlxKeyRevision) }
    var chatInferenceReady: Bool {
        brain.isRunning && runningChatProfile == BrainLaunch.configFile(settings) && BrainInference.matches(running: brain.runningRecord?.inference,
                                                 selected: settings.configuredInference,
                                                 runningServer: runningLocalModelServer,
                                                 selectedServer: localModelServer)
    }

    var localModelSettingsPending: Bool { brain.isRunning && !chatInferenceReady }

    var chatInferenceProblem: String {
        localModelSettingsPending
            ? "Restart the Brain to use your selected model: \(settings.configuredInference.label)."
            : "Start or restart the Brain to confirm its model before sending."
    }

    var api: BrainAPI { BrainAPI(port: settings.httpPort, secret: secret) }

    /// The Nous's name from its configuration, via the Rust core.
    var nousName: String { viewer.view?.name ?? "Nous" }

    /// The Portal: the site of the map address in Settings. Nil until that address is a web address.
    var portal: URL? {
        guard let url = URL(string: settings.mapURL.trimmingCharacters(in: .whitespaces)),
              let scheme = url.scheme, ["http", "https"].contains(scheme), url.host != nil else { return nil }
        return url
    }

    // MARK: Configuration

    func chooseConfigFile() {
        let panel = NSOpenPanel()
        panel.allowedContentTypes = [UTType(filenameExtension: "yaml"), UTType(filenameExtension: "yml")].compactMap { $0 }
        panel.message = "Choose a Nous configuration file"
        if panel.runModal() == .OK, let url = panel.url { useConfig(at: url.path) }
    }

    func chooseBrainDirectory() {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.message = "Choose the Noēsis brain directory"
        if panel.runModal() == .OK, let url = panel.url { settings.brainDir = url.path }
    }

    /// Use the configuration at `path`. A file inside a `brain/` checkout also sets the
    /// Brain directory when none is set yet.
    func useConfig(at path: String) {
        var next = settings
        next.configPath = path
        if next.brainDir.isEmpty, let range = path.range(of: "/brain/", options: .backwards) {
            next.brainDir = String(path[..<range.lowerBound]) + "/brain"
        }
        settings = next
    }

    private func loadProfile() {
        viewer.load(path: settings.configPath)
        // Settings also sends partial paths while typing. Only seed an existing configuration.
        let config = BrainLaunch.configFile(settings)
        var directory: ObjCBool = false
        guard !settings.configPath.isEmpty, FileManager.default.fileExists(atPath: config, isDirectory: &directory),
              !directory.boolValue else { return }
        do { try BaseSkills.install(home: BrainEnv.home(configPath: config)) }
        catch { startProblem = "Could not install base skills: \(error.localizedDescription)" }
    }

    private func settingsChanged(from old: AppSettings) {
        AppFiles.save(settings)
        if settings.localModelServer(keyRevision: omlxKeyRevision) != old.localModelServer(keyRevision: omlxKeyRevision) {
            resetLocalAIWatch()
        }
        if settings.appearance != old.appearance { applyAppearance() }
        if BrainLaunch.configFile(settings) != BrainLaunch.configFile(old) || settings.configPath != old.configPath {
            chatGeneration = UUID()
            liveSteps = []
            livePlan = []
            loadProfile()
            messages = loadMessages()
        }
    }

    /// Light, dark or as this Mac is set, for every window of the app (Settings → Appearance).
    func applyAppearance() {
        NSApp.appearance = settings.appearance.nsAppearance
    }

    func regenerateSecret() {
        secret = AppFiles.brainSecret(regenerate: true)
    }

    // MARK: Grid account

    /// Sign in with the stored password if there is one and the session needs it.
    func restoreAccount() async {
        guard let grid = settings.grid else { return }
        await account.restore(email: settings.accountEmail, grid: grid)
    }

    // MARK: Brain process

    private var brainWatch = FailureWatch()
    private var localAIWatch = FailureWatch()
    private var brainStartedAt = Date.distantPast
    private var watching = false
    private var quitting = false

    /// Start the Brain and keep it running from now on: it is started again with the app
    /// and restarted whenever it exits, until Stop.
    func startBrain() {
        Task {
            startProblem = await resumeOrLaunch()
            if executingProcess == .start || executingProcess == .restart {
                processResult = startProblem ?? (executingProcess == .restart ? "Brain restarted." : "Brain started.")
                executingProcess = nil
            }
            guard startProblem == nil else { return }
            started()
        }
    }

    private func started() {
        settings.keepBrainRunning = true
        brainWatch = FailureWatch()
        brainNotice = nil
        Alerts.askPermission()
    }

    /// Quitting leaves the Nous running in the background unless the setting says otherwise (D-APP-12); a Brain
    /// that was stopped stays stopped.
    private func quit() {
        quitting = true
        if settings.keepNousRunningAfterQuit, settings.keepBrainRunning, brain.isRunning {
            brain.detach()
        } else {
            brain.stop()
        }
    }

    /// The only way the Brain stays stopped.
    func stopBrain() {
        settings.keepBrainRunning = false
        brainNotice = nil
        localAINotice = nil
        emailNotice = nil
        brain.stop()
    }

    /// Called once when the app opens: bring the Brain back if it was left running, and
    /// keep watching the local model server.
    private func keepAlive() async {
        guard !watching else { return }
        watching = true
        if settings.keepBrainRunning, !brain.isRunning {
            // A Brain left running when the app last quit: take it back rather than start a second one.
            if let problem = await resumeOrLaunch() {
                startProblem = problem
                brainFailed()
            }
        }
        while !Task.isCancelled {
            if settings.keepBrainRunning { await checkLocalAI() }
            try? await Task.sleep(for: .seconds(15))
        }
    }

    /// Decide from the Brain's record what to do (BrainRecord.decide, P-BGRUN-01) and do it; why it could not, or nil.
    private func resumeOrLaunch() async -> String? {
        let dir = settings.brainDataDir
        let record = BrainRecord.read(dir)
        // A Brain an older version of this app left running has no record, and its output still goes into a pipe to
        // that app, which is gone: every line it writes fails, and so do its replies. If it is one of the app's own
        // Brains (answers this app's secret, the app's program), restart it once so its output goes to brain.log —
        // never take over or stop another program.
        if record == nil, await PortProbe.inUse(settings.httpPort), await brainAnswers(port: settings.httpPort),
           let found = BrainRecord.listener(port: settings.httpPort, brainsDir: AppFiles.directory.appendingPathComponent("brains").path,
                                            bundledProgram: BrainLaunch.bundledRustProgram()) {
            brain.note("[app] a Brain an older version of the app started (pid \(found.pid)) is still running; restarting it so its output goes to brain.log")
            await end(found.pid)
            return launchBrain()
        }
        var seen: BrainRecord.Seen?
        if let record {
            let look = BrainRecord.look(record)
            let answers = look.alive && look.sameProgram ? await brainAnswers(port: record.port) : false
            seen = .init(alive: look.alive, sameProgram: look.sameProgram, answers: answers)
        }
        let portBusy = await PortProbe.inUse(settings.httpPort)
        // How the app would start the Brain now: a Brain left running that was started another way (a setting
        // changed, or an update replaced the program) is stopped and started again, not taken back (P-BGRUN-03).
        let launch = BrainLaunch.stamp(settings, secret: secret, nousName: nousName, credential: launchCredential(),
                                       rustProgram: BrainLaunch.bundledRustProgram(),
                                       isExecutable: { FileManager.default.isExecutableFile(atPath: $0) },
                                       program: BrainLaunch.programFile)
        switch BrainRecord.decide(record: record, seen: seen, port: settings.httpPort, portAnswers: portBusy, launch: launch) {
        case .adopt:
            if let record {
                brain.adopt(record, dataDir: dir)
                runningChatProfile = launch != nil && record.launch == launch ? BrainLaunch.configFile(settings) : nil
                runningLocalModelServer = launch != nil && record.launch == launch ? localModelServer : nil
            }
            brainStartedAt = Date()
            return nil
        case .replace(let pid):
            if let record, record.port == settings.httpPort, seen?.answers == true {
                brain.note("[app] the Brain left running (pid \(pid)) was started with other settings or an older program; restarting it")
            }
            await end(pid)
            BrainRecord.forget(dir)
            return launchBrain()
        case .portTaken:
            return "Port \(settings.httpPort) is already in use by another program, so the Brain cannot start. Quit that program, or choose another local port in Settings."
        case .start:
            BrainRecord.forget(dir)
            return launchBrain()
        }
    }

    /// Stop a Brain of this Nous the app did not start this time: asked, then ended by force after 5 seconds.
    private func end(_ pid: Int32) async {
        kill(pid, SIGTERM)
        for _ in 0..<20 where kill(pid, 0) == 0 { try? await Task.sleep(for: .milliseconds(250)) }
        if kill(pid, 0) == 0 { kill(pid, SIGKILL) }
        for _ in 0..<8 where await PortProbe.inUse(settings.httpPort) { try? await Task.sleep(for: .milliseconds(250)) }
    }

    /// The Brain on `port` answers this app's secret.
    private func brainAnswers(port: Int) async -> Bool {
        (try? await BrainAPI(port: port, secret: secret).get("/local/state")) != nil
    }

    private func launchCredential() -> BrainCredential? {
        guard let key = settings.brainProvider.apiKey, let value = key.read() else { return nil }
        return BrainCredential(key: key, value: value)
    }

    private func launchBrain() -> String? {
        let problem = brain.start(settings: settings, secret: secret, nousName: nousName, credential: launchCredential())
        if problem == nil {
            brainStartedAt = Date()
            runningChatProfile = BrainLaunch.configFile(settings)
            runningLocalModelServer = localModelServer
        }
        return problem
    }

    private func brainExited() {
        if executingProcess == .stop {
            processResult = "Brain stopped."
            executingProcess = nil
            return
        }
        if executingProcess == .restart, !quitting {
            startBrain()
            return
        }
        guard settings.keepBrainRunning, !quitting else { return }
        // The Grid refused this Nous: starting again would only be refused again (P-ENROLL-02).
        if let why = BrainExit.refusal(status: brain.lastExitStatus ?? 0, logs: brain.logs) {
            settings.keepBrainRunning = false
            brainNotice = "The Grid refused this Nous (\(why)). The Brain was not restarted. "
                + "Turn off “This Nous joins the Grid” in Grid Access to run it on this Mac only, "
                + "or fix its registration on the Portal, then press Start."
            return
        }
        if Date().timeIntervalSince(brainStartedAt) >= FailureWatch.settledAfter { brainWatch.recovered() }
        brainFailed()
    }

    /// The Brain is down while it should be up: tell the user if this has gone on, then try again.
    private func brainFailed() {
        if brainWatch.failed() {
            alert("\(nousName)'s Brain keeps stopping",
                  "It has failed to stay running \(FailureWatch.alertAfter) times in a row. The app keeps trying. Open Brain Process to see why.",
                  email: .brainDown)
        }
        let wait = brainWatch.retryDelay
        brainNotice = "The Brain stopped. Starting it again in \(Int(wait)) seconds (try \(brainWatch.failures))."
        Task {
            try? await Task.sleep(for: .seconds(wait))
            guard settings.keepBrainRunning, !quitting, !brain.isRunning else { return }
            // a start the settings refuse is shown, not only retried; a Brain still holding the port is taken back
            startProblem = await resumeOrLaunch()
            if startProblem == nil { brainNotice = nil } else { brainFailed() }
        }
    }

    /// A Notification Center message and, given `email`, the same alert by email through the signed-in
    /// account on the Grid; neither when the owner turned alerts off in Settings → Notifications.
    private func alert(_ title: String, _ message: String, email: GridAccount.Alert? = nil) {
        guard settings.alerts else { return }
        Alerts.send(title: title, message: message)
        guard let email, let grid = settings.grid else { return }
        Task { emailNotice = await account.emailAlert(email, nous: nousName, email: settings.accountEmail, grid: grid) }
    }

    /// The Brain asks the model server afresh for every thought, so it reconnects by
    /// itself the moment the server answers again; this keeps checking and reports.
    private func resetLocalAIWatch() {
        localAINotice = nil
        localAIWatch = FailureWatch()
    }

    private func checkLocalAI() async {
        // Hosted providers use their own model servers.
        guard !localModelSettingsPending, let server = localModelServer else {
            resetLocalAIWatch()
            return
        }
        do {
            _ = try await LocalModels.installed(server)
            guard !localModelSettingsPending, localModelServer == server else { return }
            if localAIWatch.recovered() {
                alert("Local AI is connected again", "\(nousName) can think again.")
            }
            localAINotice = nil
        } catch {
            guard !localModelSettingsPending, localModelServer == server else { return }
            if localAIWatch.failed() {
                alert("\(nousName) cannot reach its local AI",
                      "The local model server has not answered \(FailureWatch.alertAfter) times in a row. The app keeps trying. Check that your selected server is running.",
                      email: .localAIDown)
            }
            localAINotice = "Local AI is not answering. Trying again every 15 seconds (try \(localAIWatch.failures))."
        }
    }

    // MARK: Chat

    private var archive: ChatArchive? { ChatArchive(directory: AppFiles.directory, settings: settings) }

    private func loadMessages() -> [ChatMessage] {
        chatFileError = nil
        needsChatChoice = archive?.needsChoice == true
        do { return try archive?.load() ?? [] }
        catch { chatFileError = "Could not read this conversation. Its file has been preserved."; return [] }
    }

    func resolveChat(importing: Bool) {
        do {
            try archive?.resolve(importing: importing)
            messages = loadMessages()
        } catch {
            chatFileError = "Could not open the previous conversation. Its file has been preserved."
        }
    }

    private func saveMessages() {
        guard let archive, !needsChatChoice, chatFileError == nil else { return }
        do {
            try FileManager.default.createDirectory(at: archive.file.deletingLastPathComponent(), withIntermediateDirectories: true)
            try JSONEncoder().encode(messages.filter { $0.role != .problem }).write(to: archive.file, options: .atomic)
        } catch { chatFileError = "Could not save the conversation. Check local storage before continuing." }
    }

    func chooseAnswer(_ choice: String, from message: UUID) {
        guard chatInferenceReady, let latest = messages.last, latest.role == .nous else { return }
        let offered = latest.legacyChoices ?? ChatVisual.parse(latest.text).visual?.discussionChoices ?? []
        if let answer = ChatVisual.selectedAnswer(choice, from: message, latest: latest.id, waiting: waitingForReply, offered: offered) {
            send(answer)
        }
    }

    func send(_ text: String, images attached: [ChatImages.Attached] = []) {
        let attached = Array(attached.prefix(ChatImages.max))
        var text = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if text.isEmpty, !attached.isEmpty { text = ChatImages.wordless(attached.count) }
        let images = attached.map(\.jpeg)
        guard !text.isEmpty, !waitingForReply, !needsChatChoice, chatFileError == nil else { return }
        guard chatInferenceReady, let record = brain.runningRecord else {
            messages.append(ChatMessage(role: .problem, text: chatInferenceProblem))
            return
        }
        // What the Nous is shown of the conversation so far (the Brain keeps the most recent part).
        let history = ChatContext.history(messages)
        messages.append(ChatMessage(role: .human, text: text, images: attached.isEmpty ? nil : attached.map(\.thumb)))
        saveMessages()
        waitingForReply = true
        liveSteps = []
        livePlan = []
        stopping = false
        var rng = SystemRandomNumberGenerator()
        workingWords = WorkingWords.order(using: &rng)
        workingSince = Date()
        let api = BrainAPI(port: record.port, secret: secret)
        replyAPI = api
        let generation = chatGeneration
        Task {
            defer {
                liveSteps = []
                livePlan = []
                waitingForReply = false
                replyAPI = nil
                stopping = false
            }
            guard generation == chatGeneration else { return }
            let turn = TurnState()
            do {
                guard chatInferenceReady, brain.runningRecord == record else {
                    throw BrainAPIError(message: chatInferenceProblem)
                }
                let streamed = try await api.chatStream(text, history: history, images: images) { [weak self] event in
                    guard let self, self.chatGeneration == generation else { return }
                    self.liveSteps = LiveTurn.apply(self.liveSteps, event)
                    switch event {
                    case .plan(let steps): self.livePlan = PlanStep.shown(steps)
                    case .setting(let setting, let value): turn.setting = (setting, value)
                    case .connector(let change): turn.connector = change
                    case .ask(_, let offered): turn.choices = offered.isEmpty ? nil : offered
                    case .stopped: turn.stopped = true
                    case .reply(let reply):
                        turn.answered = true
                        let shown = reply.text.isEmpty ? (turn.stopped ? "(stopped)" : "(no reply)") : reply.text
                        let acts = ChatActions.withDetail(reply.actions, self.liveSteps)
                        self.messages.append(ChatMessage(role: .nous, text: shown,
                                                         actions: acts.isEmpty ? nil : acts, choices: turn.choices,
                                                         plan: self.livePlan.isEmpty ? nil : self.livePlan))
                    case .error(let why):
                        turn.answered = true
                        self.messages.append(ChatMessage(role: .problem, text: why))
                    default: break
                    }
                }
                guard generation == chatGeneration else { return }
                if !streamed {  // an older Brain: no stream, ask the plain way
                    guard chatInferenceReady, brain.runningRecord == record else {
                        throw BrainAPIError(message: chatInferenceProblem)
                    }
                    let reply = try await api.chat(text, history: history, images: images)
                    guard generation == chatGeneration else { return }
                    turn.answered = true
                    messages.append(ChatMessage(role: .nous, text: reply.text.isEmpty ? "(no reply)" : reply.text,
                                                actions: reply.actions.isEmpty ? nil : reply.actions))
                }
                if !turn.answered { messages.append(ChatMessage(role: .problem, text: "The Brain stopped answering before it replied.")) }
            } catch {
                guard generation == chatGeneration else { return }
                messages.append(ChatMessage(role: .problem, text: BrainWait.explain(error, running: brain.isRunning, logs: brain.logs)))
            }
            if let change = turn.setting { applyChatSetting(change.0, change.1) }
            if let change = turn.connector { applyChatConnector(change) }
            saveMessages()
        }
    }

    /// Apply a change the owner confirmed in chat, and restart a running Brain on it.
    private func applyChatSetting(_ setting: String, _ value: String) {
        if setting == "connector_on" || setting == "connector_off" {
            switchConnector(value, on: setting == "connector_on")
            return
        }
        switch ChatSetting.apply(settings, setting, value, hasAnthropicKey: BrainAPIKey.anthropic.read() != nil) {
        case .failure(let refused):
            messages.append(ChatMessage(role: .problem, text: refused.why))
        case .success(let changed):
            guard changed != settings else { return }
            settings = changed
            restartRunningBrain()
        }
    }

    private func restartRunningBrain() {
        guard brain.isRunning else { return }
        brain.stop()
        startProblem = launchBrain()
    }

    /// Where this Nous's `mcp.json` lives, and its Keychain service (as the Connectors pane has them).
    private var connectorHome: URL { BrainEnv.home(configPath: BrainLaunch.configFile(settings)) }
    private var connectorService: String { Connectors.keychainService(nous: nousName) }

    /// The connector names `mcp.json` lists now.
    var connectorNames: [String] { Connectors.list(Connectors.read(home: connectorHome)).map(\.name) }

    /// Apply a connector change the owner confirmed in chat (P-CHATCONN-03); connectors are read at Brain start.
    private func applyChatConnector(_ change: ChatConnector.Change) {
        let doc = Connectors.read(home: connectorHome)
        switch ChatConnector.apply(doc, change) {
        case .failure(let refused):
            messages.append(ChatMessage(role: .problem, text: refused.why))
        case .success(.needsSecrets(let c)):
            connectorToAdd = c
        case .success(.written(let next, let gone)):
            do {
                try Connectors.write(next, home: connectorHome)
            } catch {
                messages.append(ChatMessage(role: .problem, text: "Could not write mcp.json: \(error.localizedDescription)"))
                return
            }
            for s in gone { Keychain.delete(account: s, service: connectorService) }
            switch change {
            case .add(let name, _, _, _): messages.append(ChatMessage(role: .nous, text: "Added the connector \(name)."))
            case .remove(let name): messages.append(ChatMessage(role: .nous, text: "Removed the connector \(name)."))
            }
            restartRunningBrain()
        }
    }

    /// The owner finished the Add connector sheet opened from chat: save as the pane does, then restart.
    func saveChatConnector(_ c: Connectors.Connector, _ values: [String: String]) {
        switch Connectors.save(c, values: values, to: Connectors.read(home: connectorHome), home: connectorHome, service: connectorService) {
        case .failure(let failed):
            messages.append(ChatMessage(role: .problem, text: failed.why))
        case .success:
            messages.append(ChatMessage(role: .nous, text: "Added the connector \(c.name)."))
            saveMessages()
            restartRunningBrain()
        }
    }

    /// A connector the owner confirmed in chat: the app writes `mcp.json` and restarts a running Brain.
    private func switchConnector(_ name: String, on: Bool) {
        let home = BrainEnv.home(configPath: BrainLaunch.configFile(settings))
        guard let doc = Connectors.switching(name, on: on, in: Connectors.read(home: home)) else {
            messages.append(ChatMessage(role: .problem, text: "There is no connector named “\(name)”."))
            return
        }
        do { try Connectors.write(doc, home: home) } catch {
            messages.append(ChatMessage(role: .problem, text: "Could not save the connectors: \(error.localizedDescription)"))
            return
        }
        if brain.isRunning {
            brain.stop()
            startProblem = launchBrain()
        }
    }

    /// Stop the Nous's running turn after its current tool (D-MIND-16).
    func stopReply() {
        guard let api = replyAPI, !stopping else { return }
        stopping = true
        Task { await api.stopChat() }
    }

    func clearChat() {
        chatGeneration = UUID()
        messages = []
        saveMessages()
    }
}

/// What one streamed chat turn has seen so far (D-MIND-16).
@MainActor
private final class TurnState {
    var choices: [String]?
    var setting: (String, String)?
    var connector: ChatConnector.Change?
    var stopped = false
    var answered = false
}
