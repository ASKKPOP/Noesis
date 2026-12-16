import AppKit
import SwiftUI

/// A Nous's skills (D-MIND-12, D-APP-08): `NOUS_HOME/skills/<name>/SKILL.md`, the same files Claude Code uses.
/// Add them from GitHub (Anthropic's Claude skills or any open skill) or from a folder on this Mac. A new skill
/// starts off, in `skills-off/`, until its owner has read it and turned it on.
struct SkillsPane: View {
    @EnvironmentObject private var app: AppModel
    @State private var skills: [SkillEntry] = []
    @State private var selected: String?
    @State private var addingLink = false
    @State private var link = ""
    @State private var busy = false
    @State private var problem: String?
    @State private var confirmScripts: SkillEntry?

    private var home: URL { BrainEnv.home(configPath: BrainLaunch.configFile(app.settings)) }
    private var current: SkillEntry? { skills.first { $0.id == selected } ?? skills.first }

    var body: some View {
        Group {
            if app.settings.configPath.isEmpty {
                Notice(symbol: "wand.and.stars", title: "No Nous chosen", message: "Choose a Nous configuration first; skills belong to one Nous.")
            } else {
                HSplitView {
                    list.frame(minWidth: 320, idealWidth: 380, maxWidth: 480)
                    detail.frame(minWidth: 380, maxWidth: .infinity, maxHeight: .infinity)
                }
            }
        }
        .discussionEdit(.pane(.skills)) {
            guard case .skill(let name) = $0, let skill = skills.first(where: { $0.name == name }) else { return false }
            selected = skill.id
            return true
        }
        .onAppear(perform: reload)
        .onChange(of: app.settings.configPath) { _, _ in reload() }
        .sheet(isPresented: $addingLink) { linkSheet }
        .alert("This skill has scripts", isPresented: Binding(get: { confirmScripts != nil }, set: { if !$0 { confirmScripts = nil } })) {
            Button("Turn on") { if let s = confirmScripts { setOn(s, true) }; confirmScripts = nil }
            Button("Cancel", role: .cancel) { confirmScripts = nil }
        } message: {
            Text("\(confirmScripts?.scripts.joined(separator: ", ") ?? "") will not run on this Mac. \(app.nousName) reads the skill's instructions; a script can only run inside the code sandbox, with no network, if the Nous is allowed to use it.")
        }
    }

    private var list: some View {
        VStack(alignment: .leading, spacing: 12) {
            PaneHeader(title: "Skills", subtitle: "\(skills.filter(\.enabled).count) on · \(skills.filter { !$0.enabled }.count) off")
            HStack {
                Menu {
                    Button("From GitHub (Claude skills, open skills)…") { link = ""; addingLink = true }
                    Button("From a folder on this Mac…") { addFolder() }
                } label: { Label("Add skill", systemImage: "plus") }
                .fixedSize()
                Spacer()
                Button { NSWorkspace.shared.open(URL(string: "https://github.com/anthropics/skills")!) } label: { Label("Claude skills", systemImage: "arrow.up.right.square") }
                    .help("Anthropic's skills on GitHub. Copy a skill folder's link, then Add skill → From GitHub.")
            }
            if busy { ProgressView("Fetching…").controlSize(.small) }
            if let problem { Text(problem).font(.callout).foregroundStyle(coral).fixedSize(horizontal: false, vertical: true) }
            if skills.isEmpty {
                Text("No skills yet. A skill is a folder with a SKILL.md: a name, a one-line description, and instructions. Only the name and description sit in \(app.nousName)'s context; the instructions load when it uses the skill.")
                    .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            }
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 4) {
                    ForEach(skills) { s in
                        Button { selected = s.id } label: { row(s) }.buttonStyle(.plain)
                    }
                }
            }
            Text("Skills live in \(home.lastPathComponent)/skills on this Mac and belong to \(app.nousName) only. Restart the Brain to apply skill changes.")
                .font(.caption).foregroundStyle(.secondary)
        }
        .padding(20)
    }

    private func row(_ s: SkillEntry) -> some View {
        HStack(alignment: .top, spacing: 10) {
            Circle().fill(s.problem != nil ? coral : s.enabled ? Color.green : Color.secondary.opacity(0.5)).frame(width: 8, height: 8).padding(.top, 6)
            VStack(alignment: .leading, spacing: 3) {
                HStack {
                    Text(s.name).font(.body.weight(.medium))
                    Spacer()
                    if !s.scripts.isEmpty { Badge(text: "\(s.scripts.count) script\(s.scripts.count == 1 ? "" : "s")", tint: .orange) }
                    Badge(text: s.problem != nil ? "invalid" : s.enabled ? "on" : "off", tint: s.problem != nil ? coral : s.enabled ? .green : .secondary)
                }
                Text(s.problem?.text ?? s.description).font(.callout).foregroundStyle(.secondary).lineLimit(2)
            }
        }
        .padding(10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(current?.id == s.id ? Color.accentColor.opacity(0.14) : Color.clear, in: RoundedRectangle(cornerRadius: 8))
        .contentShape(Rectangle())
    }

    @ViewBuilder private var detail: some View {
        if let s = current {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    HStack {
                        Text(s.name).font(.system(size: 26, weight: .semibold))
                        Spacer()
                        Button(s.enabled ? "Turn off" : "Turn on") {
                            if !s.enabled && !s.scripts.isEmpty { confirmScripts = s } else { setOn(s, !s.enabled) }
                        }
                        .disabled(s.problem != nil && !s.enabled)
                        .buttonStyle(.borderedProminent)
                        Button("Remove", role: .destructive) { remove(s) }
                    }
                    if let p = s.problem { Label(p.text, systemImage: "exclamationmark.triangle").foregroundStyle(coral) }
                    PaneSection(title: "About") {
                        InfoRow(label: "State", value: s.enabled ? "on — \(app.nousName) can use it" : "off — not shown to \(app.nousName)")
                        InfoRow(label: "From", value: s.source)
                        InfoRow(label: "Files", value: s.files.isEmpty ? "SKILL.md only" : s.files.joined(separator: ", "))
                        if !s.scripts.isEmpty {
                            Text("Scripts never run on this Mac directly; only inside the code sandbox, with no network.")
                                .font(.caption).foregroundStyle(.secondary)
                        }
                    }
                    PaneSection(title: "SKILL.md") {
                        Text(NousHomeFiles.skillText(home: home, entry: s))
                            .font(.system(.callout, design: .monospaced)).textSelection(.enabled)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                }
                .padding(24)
            }
        } else {
            Notice(symbol: "wand.and.stars", title: "No skill chosen", message: "Add a skill, or choose one on the left.")
        }
    }

    private var linkSheet: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Add a skill from GitHub").font(.title3.weight(.semibold))
            Text("Paste the link to a skill's folder, for example a Claude skill from github.com/anthropics/skills, or any open skill. The folder must hold a SKILL.md. It is saved at the exact version you add, and starts off until you turn it on.")
                .foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            TextField("https://github.com/owner/repo/tree/main/skills/name", text: $link).textFieldStyle(.roundedBorder)
            if !link.isEmpty && NousHome.gitHubFolder(link) == nil { Text("That is not a GitHub folder link.").font(.caption).foregroundStyle(coral) }
            HStack {
                DiscussionButton(topic: .pane(.skills))
                Spacer()
                Button("Cancel") { addingLink = false }
                Button("Add") { addingLink = false; addGitHub(link) }.buttonStyle(.borderedProminent).disabled(NousHome.gitHubFolder(link) == nil)
            }
        }
        .padding(24)
        // A fixed width: the wrapping text inside would otherwise be measured unbounded and the sheet grows
        // taller than the screen, its fields drawn off it.
        .frame(width: 540)
        .fixedSize(horizontal: false, vertical: true)
    }

    // MARK: Actions

    private func reload() {
        guard !app.settings.configPath.isEmpty else { skills = []; selected = nil; return }
        do { try BaseSkills.install(home: home) }
        catch { problem = "Could not install base skills: \(error.localizedDescription)" }
        skills = NousHomeFiles.skills(home: home)
        if let sel = selected, !skills.contains(where: { $0.id == sel }) { selected = nil }
    }

    private func setOn(_ s: SkillEntry, _ on: Bool) {
        do { try NousHomeFiles.setEnabled(home: home, folder: s.folder, on: on); problem = nil; reload(); selected = (on ? "on/" : "off/") + s.folder }
        catch { problem = error.localizedDescription }
    }

    private func remove(_ s: SkillEntry) {
        do { try NousHomeFiles.remove(home: home, entry: s); problem = nil; reload() } catch { problem = error.localizedDescription }
    }

    private func addFolder() {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.message = "Choose a skill folder (it holds a SKILL.md)."
        guard panel.runModal() == .OK, let url = panel.url else { return }
        do { let name = try NousHomeFiles.add(home: home, folder: url, source: url.path); problem = nil; reload(); selected = "off/" + name }
        catch { problem = error.localizedDescription }
    }

    private func addGitHub(_ link: String) {
        guard let f = NousHome.gitHubFolder(link) else { return }
        busy = true; problem = nil
        let home = home
        Task.detached {
            let result = SkillFetch.fetch(f, home: home)
            await MainActor.run {
                busy = false
                switch result {
                case .success(let name): reload(); selected = "off/" + name
                case .failure(let e): problem = e.localizedDescription
                }
            }
        }
    }
}

/// Fetching a skill folder from GitHub with git, at one exact commit.
enum SkillFetch {
    static func fetch(_ f: NousHome.GitHubFolder, home: URL) -> Result<String, Error> {
        let tmp = FileManager.default.temporaryDirectory.appendingPathComponent("skill-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: tmp) }
        func git(_ args: [String], in dir: URL? = nil) -> (Int32, String) {
            let p = Process()
            p.executableURL = URL(fileURLWithPath: "/usr/bin/git")
            p.arguments = args
            if let dir { p.currentDirectoryURL = dir }
            p.environment = ["GIT_TERMINAL_PROMPT": "0", "PATH": "/usr/bin:/bin"]
            let out = Pipe(); p.standardOutput = out; p.standardError = out
            do { try p.run() } catch { return (-1, error.localizedDescription) }
            let data = out.fileHandleForReading.readDataToEndOfFile()
            p.waitUntilExit()
            return (p.terminationStatus, String(decoding: data, as: UTF8.self))
        }
        var (code, out) = git(["clone", "--quiet", "--depth", "1"] + (f.ref.map { ["--branch", $0] } ?? []) + [f.repo, tmp.path])
        if code != 0, let ref = f.ref {
            // A commit, not a branch or tag: clone, then check it out.
            (code, out) = git(["clone", "--quiet", f.repo, tmp.path])
            if code == 0 { (code, out) = git(["checkout", "--quiet", ref], in: tmp) }
        }
        guard code == 0 else { return .failure(err("Could not fetch \(f.repo): \(out.prefix(300))")) }
        let commit = git(["rev-parse", "HEAD"], in: tmp).1.trimmingCharacters(in: .whitespacesAndNewlines)
        let folder = f.path.isEmpty ? tmp : tmp.appendingPathComponent(f.path)
        guard FileManager.default.fileExists(atPath: folder.appendingPathComponent("SKILL.md").path) else {
            return .failure(err("There is no SKILL.md in \(f.path.isEmpty ? "that repository's top folder" : f.path)."))
        }
        let src = "\(f.repo.replacingOccurrences(of: ".git", with: ""))/tree/\(commit)/\(f.path)"
        return Result { try NousHomeFiles.add(home: home, folder: folder, source: src) }
    }

    private static func err(_ s: String) -> NSError { NSError(domain: "Skills", code: 3, userInfo: [NSLocalizedDescriptionKey: s]) }
}
