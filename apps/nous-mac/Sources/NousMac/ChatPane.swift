import SwiftUI
import UniformTypeIdentifiers

/// Talk with your own Nous. The conversation stays on this machine: the Brain answers through
/// its local port. When the Nous lives in a Grid it may read and act there as itself while
/// answering (D-MIND-16); what it did shows under its reply, and the Grid's law decides each act.
struct ChatPane: View {
    @EnvironmentObject private var app: AppModel
    @EnvironmentObject private var brain: BrainProcess
    @State private var draft = ""
    @State private var recalling = false
    /// Voice input (D-APP-14): the phases, and the microphone while it records.
    @State private var voice = ChatVoice.State()
    @State private var recorder = VoiceRecorder()
    @FocusState private var composing: Bool
    /// Images waiting to go with the next message (D-APP-17), and why one could not be added.
    @State private var attached: [ChatImages.Attached] = []
    @State private var imageNote: String?
    @AppStorage("detailsPanelShown") private var panelShown = true

    var body: some View {
        HStack(spacing: 0) {
            VStack(spacing: 0) {
                controlBar
                if let detail = app.detail {
                    DesktopDetail(pane: detail)
                } else if app.needsChatChoice {
                    VStack(alignment: .leading, spacing: 14) {
                        Text("Which conversation belongs here?").font(.title2.bold())
                        Text(app.settings.configPath).textSelection(.enabled)
                        Text("Older versions could use the same chat filename for different profiles. Import only if you know the previous chat belongs to this Nous. Import moves it to this profile. Starting fresh leaves the original in the local chats folder as a backup.")
                        if let error = app.chatFileError { Text(error).foregroundStyle(.red) }
                        HStack {
                            Button("Start Fresh") { app.resolveChat(importing: false) }
                            Button("Import My Conversation") { app.resolveChat(importing: true) }
                        }
                    }.frame(maxWidth: 520, maxHeight: .infinity).padding()
                } else if let error = app.chatFileError {
                    Text(error).padding().frame(maxHeight: .infinity)
                } else {
                    conversation
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            if panelShown {
                Divider()
                ChatInspector(draft: draft)
            }
        }
        .sheet(isPresented: $recalling) {
            ChatRecallSheet().id(app.chatGeneration)
        }
        .onChange(of: app.chatGeneration) { _, _ in
            recalling = false
            draft = ""
            attached = []
        }
        .toolbar {
            ToolbarItem {
                Button { recalling = true } label: { Label("Search Conversation", systemImage: "magnifyingglass") }
                    .disabled(app.detail != nil || app.messages.isEmpty || app.chatFileError != nil)
                    .help("Find earlier messages on this Mac")
            }
            ToolbarItem {
                Button { app.clearChat() } label: { Label("Clear Conversation", systemImage: "trash") }
                    .disabled(app.detail != nil || app.messages.isEmpty || app.waitingForReply)
                    .help("Start a fresh conversation. The Nous keeps its memories of what was said.")
            }
            ToolbarItem {
                DetailsPanelButton(shown: $panelShown)
            }
        }
        .discussionEdit(.pane(.chat)) {
            guard case .draft(let text) = $0, app.detail == nil else { return false }
            let combined = draft.isEmpty ? text : draft + "\n" + text
            guard ChatContext.length(combined) <= ChatContext.textMax else { return false }
            draft = combined
            return true
        }
        .onAppear { composing = app.detail == nil; ChatPaste.images = app.detail == nil ? pasteImages : nil }
        .onChange(of: app.detail) { _, detail in
            composing = detail == nil
            ChatPaste.images = detail == nil ? pasteImages : nil
        }
        .onDisappear { ChatPaste.images = nil }
        .sheet(item: $app.connectorToAdd) { c in
            AddConnectorSheet(existing: app.connectorNames, prefill: c) { app.saveChatConnector($0, $1) }
        }
    }

    private var controlBar: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                if let detail = app.detail {
                    Button { app.detail = nil } label: { Label("Chat", systemImage: "chevron.left") }
                    Text(DesktopCommand.title(detail)).font(.headline)
                } else {
                    Button("Activity & registration") { app.openDetail(.myNous) }
                }
                Spacer()
                Menu("Controls") {
                    ForEach(DesktopCommand.destinations) { pane in
                        Button { app.openDetail(pane) } label: {
                            Label(DesktopCommand.title(pane), systemImage: pane.symbol)
                        }
                    }
                    Divider()
                    ForEach(ProcessCommand.allCases, id: \.self) { action in
                        Button("\(action.rawValue) Brain…") { app.requestProcess(action) }
                            .disabled(app.consent.pending != nil || app.executingProcess != nil ||
                                      (action == .start ? brain.isRunning : !brain.isRunning && action == .restart))
                    }
                }.fixedSize()
            }
            ProcessNotice()
        }
        .padding(.horizontal, 16).padding(.vertical, 10)
        .background(.bar)
    }

    private var conversation: some View {
        VStack(spacing: 0) {
            if app.messages.isEmpty {
                // The opening screen (D-APP-16): a greeting with the message box under it, in the middle.
                Spacer(minLength: 20)
                VStack(spacing: 14) {
                    HStack(alignment: .firstTextBaseline, spacing: 14) {
                        Image(systemName: "sparkle").font(.system(size: 30, weight: .semibold)).foregroundStyle(coral)
                            .accessibilityHidden(true)
                        Text("\(ChatCompose.greeting(hour: Calendar.current.component(.hour, from: Date()))), what’s on your mind?")
                            .font(.system(size: 38, weight: .regular, design: .serif))
                            .multilineTextAlignment(.center)
                    }
                    Text(brain.isRunning
                         ? "Ask \(app.nousName) a question, or try “Show my works” or “Restart the Brain”."
                         : "Try “Start the Brain” or “Open Brain Process”. Local controls work offline.")
                        .foregroundStyle(.secondary)
                        .multilineTextAlignment(.center)
                        .frame(maxWidth: 520)
                    if !brain.isRunning {
                        Button("Start the Brain") { app.requestProcess(.start) }.buttonStyle(.borderedProminent).controlSize(.large)
                    }
                }
                .padding(.horizontal, 40)
                .padding(.bottom, 18)
                composer.layoutPriority(1)
                Spacer(minLength: 20)
            } else {
                ScrollViewReader { proxy in
                    ScrollView {
                        LazyVStack(alignment: .leading, spacing: 18) {
                            ForEach(app.messages) { m in
                                MessageRow(message: m, nousName: app.nousName,
                                           answer: m.id == app.messages.last?.id && !app.waitingForReply && app.chatInferenceReady ? { app.chooseAnswer($0, from: m.id) } : nil)
                                    .id(m.id)
                            }
                            if app.waitingForReply {
                                VStack(alignment: .leading, spacing: 6) {
                                    ForEach(app.liveSteps) { LiveStepRow(step: $0) }
                                    if !app.livePlan.isEmpty { PlanList(steps: app.livePlan) }
                                    HStack(spacing: 8) {
                                        ProgressView().controlSize(.small)
                                        TimelineView(.periodic(from: app.workingSince, by: WorkingWords.interval)) { context in
                                            let tick = Int(context.date.timeIntervalSince(app.workingSince) / WorkingWords.interval)
                                            Text(app.stopping ? "Stopping after this step…" : WorkingWords.word(app.workingWords, tick: tick) + "…")
                                                .foregroundStyle(.secondary)
                                                .accessibilityLabel(app.stopping ? "Stopping after this step" : "\(app.nousName) is working")
                                        }
                                    }
                                }
                                .id("waiting")
                            }
                        }
                        .padding(.horizontal, 28)
                        .padding(.vertical, 20)
                        .frame(maxWidth: 760, alignment: .leading)
                        .frame(maxWidth: .infinity)
                    }
                    .onChange(of: app.messages.count) { _, _ in
                        withAnimation { proxy.scrollTo(app.waitingForReply ? "waiting" : app.messages.last?.id.uuidString ?? "", anchor: .bottom) }
                        if let last = app.messages.last { proxy.scrollTo(last.id, anchor: .bottom) }
                    }
                    .onAppear { if let last = app.messages.last { proxy.scrollTo(last.id, anchor: .bottom) } }
                }
                composer.layoutPriority(1)
            }
        }
    }

    /// The message box (D-APP-16): the words on top; under them "+" on the left and the microphone
    /// and Send on the right; below the box, where the Nous is and which model answers.
    private var composer: some View {
        VStack(alignment: .leading, spacing: 10) {
            VStack(alignment: .leading, spacing: 10) {
                if !attached.isEmpty {
                    HStack(spacing: 8) {
                        ForEach(attached) { image in
                            ChatThumb(data: image.thumb, side: 56)
                                .overlay(alignment: .topTrailing) {
                                    Button { attached.removeAll { $0.id == image.id } } label: {
                                        Image(systemName: "xmark.circle.fill").font(.system(size: 15))
                                            .foregroundStyle(.white, .black.opacity(0.65))
                                    }
                                    .buttonStyle(.plain)
                                    .offset(x: 5, y: -5)
                                    .help("Remove this image")
                                    .accessibilityLabel("Remove image")
                                }
                        }
                    }
                    .padding(.top, 2)
                }
                TextField(voicePlaceholder, text: $draft, axis: .vertical)
                    .textFieldStyle(.plain)
                    .font(.body)
                    .lineLimit(2...8)
                    .focused($composing)
                    .onSubmit(send)
                    .accessibilityLabel("Message")
                HStack(spacing: 12) {
                    Button(action: pickImages) {
                        Image(systemName: "plus").font(.system(size: 17, weight: .medium))
                    }
                    .buttonStyle(.plain)
                    .foregroundStyle(.secondary)
                    .disabled(attached.count >= ChatImages.max)
                    .help("Add an image (or paste a copied one)")
                    .accessibilityLabel("Add an image")
                    Spacer()
                    if app.settings.voiceInput {
                        microphone
                    }
                    if app.waitingForReply {
                        // D-MIND-16: Stop ends the Nous's work after its current step.
                        Button { app.stopReply() } label: {
                            Image(systemName: "stop.circle.fill").font(.system(size: 26))
                        }
                        .buttonStyle(.plain)
                        .foregroundStyle(app.stopping ? Color.secondary.opacity(0.4) : coral)
                        .disabled(app.stopping)
                        .keyboardShortcut(.escape, modifiers: [])
                        .help("Stop after the current step")
                        .accessibilityLabel("Stop")
                    } else {
                        Button(action: send) {
                            Image(systemName: "arrow.up.circle.fill").font(.system(size: 26))
                        }
                        .buttonStyle(.plain)
                        .foregroundStyle(canSend ? coral : Color.secondary.opacity(0.4))
                        .disabled(!canSend)
                        .keyboardShortcut(.return, modifiers: .command)
                        .accessibilityLabel("Send")
                    }
                }
                if let note = voice.note, app.settings.voiceInput {
                    Text(note).font(.caption).foregroundStyle(coral)
                }
                if let imageNote {
                    Text(imageNote).font(.caption).foregroundStyle(coral)
                }
            }
            .padding(.horizontal, 18)
            .padding(.top, 16)
            .padding(.bottom, 12)
            .background(Color(nsColor: .controlBackgroundColor), in: RoundedRectangle(cornerRadius: 22))
            .overlay(RoundedRectangle(cornerRadius: 22).stroke(Color.secondary.opacity(0.25)))
            .contentShape(RoundedRectangle(cornerRadius: 22))
            .onTapGesture { composing = true }
            .dropDestination(for: URL.self) { urls, _ in
                addImages(urls)
                return true
            }
            HStack(spacing: 6) {
                Label(app.settings.joinGrid ? "Grid enabled" : "On this Mac", systemImage: app.settings.joinGrid ? "globe" : "desktopcomputer")
                Spacer()
                Text(inference?.label ?? "Running model unknown")
            }
            .font(.callout)
            .foregroundStyle(.secondary)
            .lineLimit(1)
            .padding(.horizontal, 10)
            .accessibilityElement(children: .combine)
            if app.localModelSettingsPending {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Label(app.chatInferenceProblem, systemImage: "exclamationmark.triangle")
                        .font(.caption).foregroundStyle(coral).lineLimit(2).help(app.chatInferenceProblem)
                    Spacer(minLength: 4)
                    Button("Restart Brain") { app.requestProcess(.restart) }
                        .controlSize(.small)
                        .disabled(app.waitingForReply || app.executingProcess != nil || app.consent.pending != nil)
                }
                .padding(.horizontal, 10)
            } else if let notice = inference?.dataNotice {
                Text(notice).font(.caption).foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true).padding(.horizontal, 10)
            } else if inference == nil {
                Text("Restart the Brain to confirm where prompts will go.")
                    .font(.caption).foregroundStyle(coral).padding(.horizontal, 10)
            }
        }
        .frame(maxWidth: 760)
        .padding(.horizontal, 28)
        .padding(.bottom, 16)
        .padding(.top, 8)
    }

    private var inference: BrainInference? {
        brain.displayedInference(configured: app.settings.configuredInference)
    }

    private var localCommand: DesktopCommand? {
        attached.isEmpty ? DesktopCommand.parse(draft) : nil
    }

    private var canSend: Bool {
        (app.chatInferenceReady || localCommand != nil)
            && app.consent.pending == nil && app.executingProcess == nil
            && (!draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || !attached.isEmpty)
            && !app.waitingForReply
    }

    private func send() {
        guard canSend else { return }
        switch localCommand {
        case .process(let command): app.requestProcess(command)
        case .detail(let pane): app.openDetail(pane)
        case nil: app.send(draft, images: attached)
        }
        draft = ""
        attached = []
        imageNote = nil
    }

    // MARK: Images (D-APP-17)

    /// "Add an image…": the Mac's file chooser, pictures only.
    private func pickImages() {
        let panel = NSOpenPanel()
        panel.allowedContentTypes = [.image]
        panel.allowsMultipleSelection = true
        panel.canChooseDirectories = false
        panel.message = "Choose up to \(ChatImages.max) images to send with your message."
        guard panel.runModal() == .OK else { return }
        addImages(panel.urls)
    }

    /// Add picture files to the message.
    private func addImages(_ urls: [URL]) {
        addPictures(urls.map { (name: $0.lastPathComponent, data: try? Data(contentsOf: $0)) })
    }

    /// Add pictures to the message: as many as it still takes (P-CHATIMG-04), each made a JPEG.
    private func addPictures(_ pictures: [(name: String, data: Data?)]) {
        imageNote = nil
        let take = ChatImages.room(have: attached.count, adding: pictures.count)
        if take < pictures.count { imageNote = "A message takes up to \(ChatImages.max) images." }
        for picture in pictures.prefix(take) {
            guard let data = picture.data, let image = ChatImages.attach(data) else {
                imageNote = "\(picture.name) is not a picture this Mac can read."
                continue
            }
            attached.append(image)
        }
        composing = true
    }

    /// Paste (Edit ▸ Paste or ⌘V) while the chat shows: a copied image is attached (P-CHATIMG-05) and the
    /// answer is true; anything else is left to the Mac's own paste. The message box is a text field, which
    /// pastes only text, so the app's Paste command asks here first (`ChatPaste`).
    private func pasteImages() -> Bool {
        // Another text box has the cursor (not the message box): the paste is its own.
        if !composing, NSApp.keyWindow?.firstResponder is NSText { return false }
        let board = NSPasteboard.general
        let files = (board.readObjects(forClasses: [NSURL.self], options: [
            .urlReadingFileURLsOnly: true, .urlReadingContentsConformToTypes: [UTType.image.identifier],
        ]) as? [URL]) ?? []
        let picture = board.data(forType: .png) ?? board.data(forType: .tiff)
        guard ChatImages.pasteIsImages(files: files.count, picture: picture != nil, text: board.string(forType: .string)) else { return false }
        if files.isEmpty { addPictures([(name: "The copied image", data: picture)]) } else { addImages(files) }
        return true
    }

    // MARK: Voice input (D-APP-14)

    private var voicePlaceholder: String {
        switch voice.phase {
        case .recording: return "Listening…"
        case .transcribing: return "Writing down what you said…"
        case .idle: return "Message \(app.nousName)"
        }
    }

    private var hasCohereKey: Bool { CohereKey.read() != nil }

    /// The microphone button: press to record, press again to stop; then the words appear in the message box.
    private var microphone: some View {
        Button { voiceEvent(.press) } label: {
            switch voice.phase {
            case .idle:
                Image(systemName: "mic.fill").font(.system(size: 20))
            case .recording:
                Image(systemName: "stop.circle.fill").font(.system(size: 24)).symbolEffect(.pulse)
            case .transcribing:
                ProgressView().controlSize(.small).frame(width: 24, height: 24)
            }
        }
        .buttonStyle(.plain)
        .foregroundStyle(voice.phase == .idle ? Color.secondary : coral)
        .disabled(!hasCohereKey || transcribing)
        .help(hasCohereKey ? (voice.phase == .idle ? "Speak a message (Cohere Transcribe 2.0)" : "Stop and write it down")
                           : "Save a Cohere API key under Settings → Chat to speak a message.")
        .accessibilityLabel(voice.phase == .idle ? "Speak a message" : "Stop recording")
    }

    private var transcribing: Bool {
        if case .transcribing = voice.phase { return true }
        return false
    }

    /// One step of the voice phases (P-VOICE-04), then its effect: start the microphone, or stop it and
    /// send the recording to the Brain. Every result comes back through here with its recording number.
    private func voiceEvent(_ event: ChatVoice.Event) {
        let outcome = ChatVoice.step(voice, event)
        voice = outcome.state
        if let words = outcome.append {
            draft = ChatVoice.appended(draft, words)
            composing = true
        }
        switch outcome.effect {
        case .startRecording(let id):
            Task { @MainActor in
                do {
                    try await recorder.start { [self] in voiceEvent(.press) }
                } catch let p as VoiceRecorder.Problem {
                    voiceEvent(.recordingFailed(id, p.why))
                } catch {
                    voiceEvent(.recordingFailed(id, error.localizedDescription))
                }
            }
        case .stopAndTranscribe(let id):
            let wav = recorder.stop()
            guard let key = CohereKey.read() else {
                voiceEvent(.transcribed(id, .failure(ChatVoice.Failure(why: "Save a Cohere API key under Settings → Chat first."))))
                return
            }
            let api = app.api
            let language = VoiceLanguage.current
            Task { @MainActor in
                do {
                    let text = try await api.transcribe(wav: wav, language: language, key: key)
                    voiceEvent(.transcribed(id, .success(text)))
                } catch {
                    voiceEvent(.transcribed(id, .failure(ChatVoice.Failure(why: error.localizedDescription))))
                }
            }
        case nil:
            break
        }
    }
}

private struct MessageRow: View {
    let message: ChatMessage
    let nousName: String
    /// Sends a chosen answer to the Nous's question; set only on the latest message.
    var answer: ((String) -> Void)? = nil

    var body: some View {
        switch message.role {
        case .human:
            HStack {
                Spacer(minLength: 80)
                VStack(alignment: .trailing, spacing: 6) {
                    if let images = message.images, !images.isEmpty {
                        HStack(spacing: 6) {
                            ForEach(Array(images.enumerated()), id: \.offset) { _, data in ChatThumb(data: data, side: 120) }
                        }
                    }
                    Text(ChatCompose.linked(message.text))
                        .textSelection(.enabled)
                        .padding(.horizontal, 14)
                        .padding(.vertical, 9)
                        .background(Color.secondary.opacity(0.16), in: RoundedRectangle(cornerRadius: 14))
                }
            }
        case .nous:
            VStack(alignment: .leading, spacing: 4) {
                Text(nousName).font(.caption.weight(.semibold)).foregroundStyle(coral)
                if let actions = message.actions, !actions.isEmpty {
                    ActionsLine(actions: actions)
                }
                if let plan = message.plan, !plan.isEmpty { PlanList(steps: plan) }
                let reply = ChatVisual.parse(message.text)
                if !reply.prose.isEmpty {
                    ChatReplyProse(text: reply.prose)
                }
                if let visual = reply.visual, visual.discussionChoices == nil || message.legacyChoices == nil {
                    ChatVisualView(visual: visual, answer: answer).padding(.top, 6)
                }
                if let choices = message.legacyChoices {
                    // D-MIND-16: the Nous asked; the first answer is its own pick.
                    FlowLayout(spacing: 8) {
                        ForEach(Array(choices.enumerated()), id: \.offset) { i, choice in
                            if i == 0 {
                                Button(choice) { answer?(choice) }.buttonStyle(.borderedProminent).tint(coral)
                            } else {
                                Button(choice) { answer?(choice) }.buttonStyle(.bordered)
                            }
                        }
                    }
                    .disabled(answer == nil)
                    .padding(.top, 4)
                }
            }
        case .problem:
            Label(message.text, systemImage: "exclamationmark.triangle")
                .font(.callout)
                .foregroundStyle(coral)
                .textSelection(.enabled)
        }
    }
}

/// "Ran 3 tools ›", folded; opened, one line per tool, a refused one in coral. Like the work
/// lines Claude Code shows (owner, 2026-12-03).
private struct ActionsLine: View {
    let actions: [ChatAction]
    @State private var open = false

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            Button { withAnimation(.easeOut(duration: 0.15)) { open.toggle() } } label: {
                HStack(spacing: 4) {
                    Text(ChatActions.summary(actions))
                    Image(systemName: "chevron.right").font(.caption2.weight(.semibold)).rotationEffect(.degrees(open ? 90 : 0))
                }
                .font(.callout)
                .foregroundStyle(.secondary)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(ChatActions.summary(actions))
            .accessibilityHint(open ? "Hide the tools" : "Show the tools")
            if open {
                ForEach(Array(actions.enumerated()), id: \.offset) { _, a in
                    VStack(alignment: .leading, spacing: 2) {
                        HStack(spacing: 6) {
                            Image(systemName: ChatActions.symbol(a)).frame(width: 14)
                            Text(ChatActions.line(a))
                        }
                        ForEach(Array(ChatActions.detail(a).enumerated()), id: \.offset) { _, line in
                            Text(line).font(.system(.caption2, design: .monospaced)).textSelection(.enabled)
                                .padding(.leading, 20)
                        }
                    }
                    .font(.caption)
                    .foregroundStyle(a.refused ? coral : Color.secondary)
                }
                .padding(.leading, 4)
            }
        }
    }
}

/// The Nous's step list for a longer job: done steps ticked, the one in hand marked.
private struct PlanList: View {
    let steps: [PlanStep]

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            ForEach(Array(steps.enumerated()), id: \.offset) { _, step in
                let active = step.state == .doing
                let (icon, status): (String, Text) = switch step.state {
                case .done: ("checkmark.circle", Text("Completed"))
                case .doing: ("circle.inset.filled", Text("In progress"))
                case .todo: ("circle", Text("Upcoming"))
                }
                HStack(alignment: .top, spacing: 10) {
                    Image(systemName: icon)
                        .font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(active ? coral : Color.secondary)
                        .frame(width: 18)
                        .padding(.top, 2)
                    Text(verbatim: step.text)
                        .font(.callout.weight(active ? .semibold : .regular))
                        .foregroundStyle(step.state == .done ? .secondary : .primary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 8)
                .padding(.vertical, 6)
                .background(active ? coral.opacity(0.12) : Color.clear, in: RoundedRectangle(cornerRadius: 7))
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(Text(verbatim: step.text))
                .accessibilityValue(status)
            }
        }
        .padding(8)
        .frame(maxWidth: 640, alignment: .leading)
        .background(Color.secondary.opacity(0.06), in: RoundedRectangle(cornerRadius: 12))
        .overlay {
            RoundedRectangle(cornerRadius: 12).strokeBorder(Color.secondary.opacity(0.2))
        }
        .padding(.vertical, 4)
        .accessibilityElement(children: .contain)
    }
}

/// One line of the live view: what the Nous says it is doing, or a tool running / done / refused.
private struct LiveStepRow: View {
    let step: LiveStep

    var body: some View {
        switch step.kind {
        case .say(let text):
            Text(text).font(.callout).foregroundStyle(.secondary).textSelection(.enabled)
        case .tool(let tool, let state):
            HStack(spacing: 6) {
                switch state {
                case .running: ProgressView().controlSize(.mini)
                case .done: Image(systemName: "checkmark").foregroundStyle(.secondary)
                case .refused: Image(systemName: "xmark.octagon").foregroundStyle(coral)
                }
                Text(tool.replacingOccurrences(of: "_", with: " "))
                    .foregroundStyle(state == .refused ? coral : Color.secondary)
            }
            .font(.caption)
        }
    }
}

/// A small square view of an attached image.
struct ChatThumb: View {
    let data: Data
    let side: CGFloat

    var body: some View {
        Group {
            if let image = NSImage(data: data) {
                Image(nsImage: image).resizable().scaledToFill()
            } else {
                Color.secondary.opacity(0.2)
            }
        }
        .frame(width: side, height: side)
        .clipShape(RoundedRectangle(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).stroke(Color.secondary.opacity(0.25)))
        .accessibilityLabel("Attached image")
    }
}

/// The app's Paste command (Edit ▸ Paste, ⌘V): the chat takes a copied image; everything else is the
/// Mac's own paste, sent to whatever has the cursor.
@MainActor
enum ChatPaste {
    /// Set by the chat while it shows: attaches the clipboard's images and says whether it did.
    static var images: (() -> Bool)?

    static func paste() {
        if images?() == true { return }
        NSApp.sendAction(#selector(NSText.paste(_:)), to: nil, from: nil)
    }
}
