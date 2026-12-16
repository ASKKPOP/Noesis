import Foundation

/// How a reply's tool calls read in Chat (D-MIND-16). Pure, so it is tested on its own.
enum ChatActions {
    /// "Ran 1 tool" / "Ran 3 tools", with "· 1 refused" when the Grid said no to any.
    static func summary(_ actions: [ChatAction]) -> String {
        let n = actions.count
        let refused = actions.filter(\.refused).count
        let ran = "Ran \(n) tool\(n == 1 ? "" : "s")"
        return refused == 0 ? ran : "\(ran) · \(refused) refused"
    }

    /// One tool, as a line: its name in words and what kind of tool it is.
    static func line(_ a: ChatAction) -> String {
        let name = a.tool.replacingOccurrences(of: "_", with: " ")
        let kind: String
        switch a.kind {
        case "read": kind = "looked in the Grid"
        case "act": kind = "acted in the Grid"
        case "own": kind = "own"
        default: kind = a.kind
        }
        let base = kind.isEmpty ? name : "\(name) — \(kind)"
        return a.refused ? "\(base) — refused by the Grid" : base
    }

    /// Longest input or result shown in the folded detail, in characters (D-MIND-16).
    static let detailMax = 300

    static func clip(_ s: String) -> String {
        let t = s.trimmingCharacters(in: .whitespacesAndNewlines)
        return t.count > detailMax ? String(t.prefix(detailMax)) + "…" : t
    }

    /// The Grid's refusal inside a tool's result: `{"denied": true, "rule": …, "reason": …}`.
    /// nil when the result is not one. The rule is nil when the Grid named none.
    static func refusal(_ output: String) -> (rule: String?, reason: String)? {
        guard let data = output.data(using: .utf8), let json = try? JSONDecoder().decode(JSON.self, from: data),
              json["denied"] == .bool(true) else { return nil }
        // A rule is named only when the Grid wrote it as text; any other value names none.
        var rule: String? = nil
        if case .string(let r) = json["rule"], !r.isEmpty { rule = r }
        var reason = ""
        if case .string(let t) = json["reason"] { reason = t }
        return (rule, reason)
    }

    /// What the opened line says about one tool, after its name: its input, then its result, or the
    /// rule that refused it. Empty when the app saw no detail for it.
    static func detail(_ a: ChatAction) -> [String] {
        var lines: [String] = []
        if let input = a.input, !input.isEmpty, input != "{}" { lines.append("Input: " + clip(input)) }
        if let output = a.output, !output.isEmpty {
            if let r = refusal(output) {
                lines.append("Denied" + (r.rule.map { " by \($0)" } ?? "") + (r.reason.isEmpty ? "" : ": " + clip(r.reason)))
            } else {
                lines.append("Result: " + clip(output))
            }
        }
        return lines
    }

    /// The reply's actions with the input and result the stream showed for each. The stream's tool
    /// steps and the reply's actions are the same calls in the same order; when they are not (an
    /// older Brain, or a step lost), no detail is attached rather than a wrong one.
    static func withDetail(_ actions: [ChatAction], _ steps: [LiveStep]) -> [ChatAction] {
        let tools: [LiveStep] = steps.filter { if case .tool = $0.kind { return true } else { return false } }
        guard tools.count == actions.count else { return actions }
        for (a, s) in zip(actions, tools) { guard case .tool(let name, _) = s.kind, name == a.tool else { return actions } }
        return zip(actions, tools).map { a, s in
            var b = a
            b.input = s.input.isEmpty ? nil : s.input
            b.output = s.output.isEmpty ? nil : s.output
            return b
        }
    }

    static func symbol(_ a: ChatAction) -> String {
        if a.refused { return "xmark.octagon" }
        switch a.kind {
        case "read": return "eye"
        case "act": return "hand.tap"
        default: return "person.crop.circle"
        }
    }
}

/// One event of `POST /local/chat/stream` (D-MIND-16 working messages), one JSON object per line.
enum ChatEvent: Equatable {
    case say(String)
    case toolStart(String, input: JSON)
    case toolEnd(String, refused: Bool, output: String)
    case plan([PlanStep])
    case setting(String, value: String)
    case connector(ChatConnector.Change)
    case ask(question: String, choices: [String])
    case stopped
    case reply(ChatReply)
    case error(String)
    case done

    /// A line of the stream; nil for a blank line or an event this app does not know.
    static func parse(_ line: String) -> ChatEvent? {
        guard let data = line.data(using: .utf8), let json = try? JSONDecoder().decode(JSON.self, from: data) else { return nil }
        switch json["type"].text {
        case "say": return .say(json["text"].text)
        case "tool_start": return .toolStart(json["tool"].text, input: json["input"])
        case "tool_end": return .toolEnd(json["tool"].text, refused: json["error"] == .bool(true), output: json["output"].text)
        case "plan": return .plan(PlanStep.read(json["steps"]))
        case "setting": return .setting(json["setting"].text, value: json["value"].text)
        case "connector": return ChatConnector.Change.read(json).map(ChatEvent.connector)
        case "ask":
            let choices = json["choices"].items.map(\.text).filter { !$0.isEmpty }
            return .ask(question: json["question"].text, choices: choices)
        case "stopped": return .stopped
        case "reply": return .reply(ChatReply(json, textKey: "text"))
        case "error": return .error(json["text"].text)
        case "done": return .done
        default: return nil
        }
    }
}

/// A line of the live view while the Nous works: what it says it is doing, or a tool.
struct LiveStep: Identifiable, Equatable {
    enum State: Equatable { case running, done, refused }
    enum Kind: Equatable { case say(String), tool(String, State) }
    let id: Int
    var kind: Kind
    /// For a tool: what it was asked and what it answered, as the stream said (empty until known).
    var input = ""
    var output = ""
    var buildsHome = false
}

/// One line of the Nous's step list for a longer job (D-MIND-16).
struct PlanStep: Codable, Equatable {
    enum State: String, Codable { case todo, doing, done }
    let text: String
    let state: State

    /// Read defensively: a step without text is dropped; an unknown state is todo.
    static func read(_ json: JSON) -> [PlanStep] {
        json.items.compactMap { s in
            let text = s["text"].text.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !text.isEmpty else { return nil }
            return PlanStep(text: text, state: State(rawValue: s["state"].text) ?? .todo)
        }
    }

    /// The list is shown only for a job of three or more steps; a shorter one is no list.
    static func shown(_ steps: [PlanStep]) -> [PlanStep] { steps.count >= 3 ? steps : [] }
}

/// A setting change the owner confirmed in chat (`my_settings_set`, D-MIND-16). Pure: the settings,
/// the change and whether an Anthropic key is saved in; the changed settings, or why not, out. The app
/// changes only these three, and only to a value it knows how to run (P-CHATSET-02).
enum ChatSetting {
    struct Refused: Error, Equatable { let why: String }

    static func apply(_ settings: AppSettings, _ setting: String, _ value: String, hasAnthropicKey: Bool) -> Result<AppSettings, Refused> {
        var s = settings
        switch (setting, value) {
        case ("provider", "ollama"): s.brainProvider = .ollama
        case ("provider", "claude"):
            guard hasAnthropicKey else { return .failure(Refused(why: "No Anthropic API key is saved. Add it in Settings → Brain, then ask again.")) }
            s.brainProvider = .claude
        case ("join_grid", "on"):
            guard s.grid != nil else { return .failure(Refused(why: "No Grid address is set. Set it in Grid Access, then ask again.")) }
            s.joinGrid = true
        case ("join_grid", "off"): s.joinGrid = false
        case ("model", _) where s.brainProvider == .claude:
            guard !value.isEmpty, ClaudeModel.known(value) else { return .failure(Refused(why: "“\(value)” is not a Claude model this app knows.")) }
            s.claudeModel = value
        case ("model", _) where s.brainProvider == .ollama && !value.isEmpty && !value.hasPrefix("claude-"): s.model = value
        default: return .failure(Refused(why: "This app cannot change “\(setting)” to “\(value)”."))
        }
        return .success(s)
    }
}

/// A connector change the owner confirmed in chat (`my_connector_add` / `my_connector_remove`). Pure: the
/// `mcp.json` and the change in; what to write, what the owner must still type, or why not, out. The app
/// applies only a connector its own screen could save, and an add with secrets only once the owner has typed
/// every value in the app's sheet (P-CHATCONN-03).
enum ChatConnector {
    /// The change as the Brain sent it. Secrets are variable names only; their values never pass through chat.
    enum Change: Equatable {
        case add(name: String, run: Connectors.Run, secrets: [String], allow: [String])
        case remove(name: String)

        /// The `connector` stream line; nil for an action this app does not know. A package, when given,
        /// is what runs; else the command (blank when none was given, which `apply` refuses).
        static func read(_ json: JSON) -> Change? {
            let name = json["name"].text
            switch json["action"].text {
            case "add":
                let run: Connectors.Run = json["package"].isNull
                    ? .command(json["command"].text, args: json["args"].items.map(\.text))
                    : .python(package: json["package"].text)
                return .add(name: name, run: run, secrets: json["secrets"].items.map(\.text), allow: json["allow"].items.map(\.text))
            case "remove": return .remove(name: name)
            default: return nil
            }
        }
    }

    enum Outcome {
        /// Write this `mcp.json` and delete these Keychain secrets.
        case written(doc: [String: Any], deleteSecrets: [String])
        /// A valid new connector with secrets: nothing is written until the owner types their values.
        case needsSecrets(Connectors.Connector)
    }

    struct Refused: Error, Equatable { let why: String }

    static func apply(_ doc: [String: Any], _ change: Change) -> Result<Outcome, Refused> {
        let names = Connectors.list(doc).map(\.name)
        switch change {
        case .add(let name, let run, let secrets, let allow):
            let c = Connectors.Connector(
                name: name, run: run,
                secrets: secrets.map { Connectors.Secret(variable: $0, name: Connectors.secretName(server: name, variable: $0)) },
                allow: allow)
            if let why = Connectors.problem(c, existing: names) { return .failure(Refused(why: why)) }
            return .success(secrets.isEmpty ? .written(doc: Connectors.adding(c, to: doc), deleteSecrets: []) : .needsSecrets(c))
        case .remove(let name):
            guard names.contains(name) else { return .failure(Refused(why: "You have no connector named “\(name)”.")) }
            return .success(.written(doc: Connectors.removing(name, from: doc),
                                     deleteSecrets: Connectors.secretsToDelete(removing: name, from: doc)))
        }
    }
}

enum LiveTurn {
    /// The live view after one more event (pure, so it is tested on its own). A tool's end marks
    /// the latest running step of that tool; everything else that is not a step changes nothing.
    static func apply(_ steps: [LiveStep], _ event: ChatEvent) -> [LiveStep] {
        var steps = steps
        switch event {
        case .say(let text) where !text.isEmpty:
            steps.append(LiveStep(id: steps.count, kind: .say(text)))
        case .toolStart(let tool, let input):
            steps.append(LiveStep(id: steps.count, kind: .tool(tool, .running), input: input.text,
                                  buildsHome: tool == "parcel_build" && input["type"] == .string("home")))
        case .toolEnd(let tool, let refused, let output):
            if let i = steps.lastIndex(where: { $0.kind == .tool(tool, .running) }) {
                steps[i].kind = .tool(tool, refused ? .refused : .done)
                steps[i].output = output
            }
        default:
            break
        }
        return steps
    }
}
