import AppKit
import SwiftUI

/// A Help screen: its header with "Open on the Portal", and the Portal's help once it is read.
/// Loading, failure and a missing Portal address look the same on all five screens.
struct HelpPage<Content: View>: View {
    @EnvironmentObject private var app: AppModel
    @ObservedObject private var help = HelpLoader.shared
    let pane: Pane
    let subtitle: String
    @ViewBuilder let content: (HelpContent, ScrollViewProxy) -> Content

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    PaneHeader(title: pane.title, subtitle: subtitle) { PortalButton(pane: pane) }
                    if pane == .helpCenter { AppleSetupGuide() }
                    if app.portal == nil {
                        Notice(symbol: "questionmark.circle", title: "No Portal address",
                               message: "Set the Portal's map address under Settings, for example \(AppSettings.defaultMapURL). The help is read from that site.")
                    } else {
                        switch help.state {
                        case .loaded(let c): content(c, proxy)
                        case .failed(let why): failed(why)
                        case .idle, .loading: ProgressView("Reading the help…").frame(maxWidth: .infinity, minHeight: 200)
                        }
                    }
                }
                .padding(24)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .task(id: app.portal) { if let portal = app.portal { await help.load(portal: portal) } }
    }

    private func failed(_ why: String) -> some View {
        VStack(spacing: 14) {
            Notice(symbol: "wifi.exclamationmark", title: "The help could not be read", message: why).frame(maxHeight: 220)
            Button("Try Again") { reload() }.buttonStyle(.borderedProminent)
        }
        .frame(maxWidth: .infinity)
    }

    private func reload() {
        guard let portal = app.portal else { return }
        Task { await help.load(portal: portal, force: true) }
    }
}

/// Opens this screen's page on the Portal in the Mac's browser.
struct PortalButton: View {
    @EnvironmentObject private var app: AppModel
    let pane: Pane

    var body: some View {
        Button {
            if let portal = app.portal, let path = pane.portalPath { NSWorkspace.shared.open(MapBrowser.page(path, on: portal)) }
        } label: { Label("Open on the Portal", systemImage: "arrow.up.right.square") }
            .controlSize(.small)
            .disabled(app.portal == nil || pane.portalPath == nil)
    }
}

/// A filter field, as the FAQ, Glossary and Help Center search use it.
struct HelpSearchField: View {
    let prompt: String
    @Binding var text: String

    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
            TextField(prompt, text: $text, prompt: Text(prompt)).textFieldStyle(.plain)
            if !text.isEmpty {
                Button { text = "" } label: { Image(systemName: "xmark.circle.fill") }
                    .buttonStyle(.plain).foregroundStyle(.secondary).accessibilityLabel("Clear")
            }
        }
        .padding(9)
        .background(Color(nsColor: .controlBackgroundColor), in: RoundedRectangle(cornerRadius: 8))
        .overlay(RoundedRectangle(cornerRadius: 8).stroke(Color.secondary.opacity(0.2)))
    }
}

// MARK: - Help Center

/// Keep the prompt checklist available even when the Portal help cannot load.
struct AppleSetupGuide: View {
    static let url = URL(string: "https://noesiis.com/reports/nous-apple-registration-2026-12-16.html#permissions")!

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Label("Apple Setup Guide", systemImage: "key.fill").font(.title3.bold())
            Text("Why does macOS ask for permission after an update?").font(.headline)
            Text("Nous uses Keychain for saved sign-ins and model credentials. The current ad hoc signature changes with each build, so macOS may ask again for each saved item.")
            Text("1. Check that you installed Nous from the official download and recognize the app and the requested item. If unsure, choose Deny.")
            Text("2. For a trusted request, Allow Once grants one read. Always Allow remembers this app for that item, but a new build may prompt again.")
            Text("3. If asked to unlock the login keychain, enter its password only in the macOS dialog. Never paste it into chat or support.")
            Link("Open the Apple Setup Guide and update checklist ↗", destination: Self.url)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(18)
        .nousSurface(.blue)
    }
}

struct HelpCenterPane: View {
    @EnvironmentObject private var app: AppModel
    @State private var query = ""

    var body: some View {
        HelpPage(pane: .helpCenter, subtitle: "Guides, FAQ, glossary and support for the Noēsis Portal and this app.") { c, _ in
            HelpSearchField(prompt: "Search help…", text: $query)
            if !query.trimmingCharacters(in: .whitespaces).isEmpty { results(c.search(query)) }
            LazyVGrid(columns: [GridItem(.adaptive(minimum: 220), spacing: 12)], spacing: 12) {
                tile(.guide, "\(c.steps.count) steps to explore the Grid")
                tile(.faq, "\(c.faq.reduce(0) { $0 + $1.items.count }) questions")
                tile(.glossary, "\(c.glossary.count) terms")
                tile(.support, "Open a ticket and read the answers")
            }
            HStack(spacing: 4) {
                Text("Write to support at").foregroundStyle(.secondary)
                if let mail = URL(string: "mailto:\(c.supportEmail)") { Link(c.supportEmail, destination: mail) }
            }
            .font(.callout)
        }
        .discussionSearch(.pane(.helpCenter), $query)
    }

    private func results(_ hits: [HelpContent.Hit]) -> some View {
        PaneSection(title: hits.isEmpty ? "No results for “\(query)”." : "\(hits.count) results") {
            ForEach(hits) { hit in
                Button { app.pane = hit.pane } label: { HitRow(hit: hit) }.buttonStyle(.plain)
            }
        }
    }

    private func tile(_ pane: Pane, _ caption: String) -> some View {
        Button { app.pane = pane } label: {
            HStack(spacing: 12) {
                Image(systemName: pane.symbol).font(.title2).foregroundStyle(coral).frame(width: 32)
                VStack(alignment: .leading, spacing: 3) {
                    Text(pane.title).font(.headline)
                    Text(caption).font(.callout).foregroundStyle(.secondary)
                }
                Spacer(minLength: 0)
            }
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Color(nsColor: .controlBackgroundColor), in: RoundedRectangle(cornerRadius: 10))
            .overlay(RoundedRectangle(cornerRadius: 10).stroke(Color.secondary.opacity(0.15)))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }
}

private struct HitRow: View {
    let hit: HelpContent.Hit

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Badge(text: kind, tint: coral)
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.callout.weight(.medium))
                Text(detail).font(.caption).foregroundStyle(.secondary).lineLimit(2)
            }
            Spacer(minLength: 0)
        }
        .contentShape(Rectangle())
    }

    private var kind: String { hit.pane.title }
    private var title: String {
        switch hit {
        case .step(let s): return s.title
        case .question(let q, _): return q.q
        case .term(let t): return t.term
        }
    }
    private var detail: String {
        switch hit {
        case .step(let s): return s.desc
        case .question(let q, let category): return "\(category) · \(q.a)"
        case .term(let t): return t.def
        }
    }
}

// MARK: - Getting Started

struct GuidePane: View {
    @EnvironmentObject private var app: AppModel
    @EnvironmentObject private var account: GridAccount
    @ObservedObject private var help = HelpLoader.shared
    @State private var progress: HelpContent.Progress?

    private var signedIn: Bool { if case .signedIn = account.state { return true } else { return false } }

    var body: some View {
        HelpPage(pane: .guide, subtitle: help.content?.guideSummary(signedIn: signedIn, progress: progress) ?? "") { c, _ in
            ForEach(c.steps) { step in StepRow(step: step, done: step.done(signedIn: signedIn, progress: progress)) }
        }
        .task(id: account.state) {
            guard signedIn, let grid = app.settings.grid else { progress = nil; return }
            progress = await HelpContent.Progress.fetch(account: account, email: app.settings.accountEmail, grid: grid)
        }
    }
}

private struct StepRow: View {
    @EnvironmentObject private var app: AppModel
    let step: HelpContent.Step
    let done: Bool

    var body: some View {
        HStack(alignment: .top, spacing: 14) {
            ZStack {
                Circle().fill(done ? Color.green.opacity(0.18) : coral.opacity(0.14))
                if done { Image(systemName: "checkmark").font(.callout.weight(.bold)).foregroundStyle(.green) }
                else { Text("\(step.n)").font(.callout.weight(.semibold)).foregroundStyle(coral) }
            }
            .frame(width: 32, height: 32)
            VStack(alignment: .leading, spacing: 6) {
                HStack(spacing: 8) {
                    Text(step.title).font(.headline)
                    if done { Badge(text: "DONE", tint: .green) }
                }
                Text(step.desc).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true).textSelection(.enabled)
                Button(step.destination == .pane(.myNous) ? "Open My Nous" : step.cta) { go() }.controlSize(.small)
            }
            Spacer(minLength: 0)
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color(nsColor: .controlBackgroundColor), in: RoundedRectangle(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).stroke(Color.secondary.opacity(0.15)))
    }

    private func go() {
        switch step.destination {
        case .pane(.myNous): app.openRegistration()
        case .pane(let pane): app.pane = pane
        case .portal(let path): if let portal = app.portal { NSWorkspace.shared.open(MapBrowser.page(path, on: portal)) }
        }
    }
}

// MARK: - FAQ

struct FAQPane: View {
    @EnvironmentObject private var app: AppModel
    @State private var query = ""

    var body: some View {
        HelpPage(pane: .faq, subtitle: "Answers to the questions people ask most.") { c, _ in
            HelpSearchField(prompt: "Filter questions…", text: $query)
            let shown = c.filtered(query).faq
            if shown.isEmpty {
                VStack(alignment: .leading, spacing: 10) {
                    Text("No results for “\(query)”.").foregroundStyle(.secondary)
                    Button("Ask Support") { app.pane = .support }
                }
            }
            ForEach(shown) { category in
                PaneSection(title: category.category) {
                    ForEach(category.items) { item in
                        DisclosureGroup {
                            Text(item.a).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                                .textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading).padding(.top, 4)
                        } label: {
                            Text(item.q).font(.callout.weight(.medium))
                        }
                    }
                }
            }
        }
        .discussionSearch(.pane(.faq), $query)
    }
}

// MARK: - Glossary

struct GlossaryPane: View {
    @State private var query = ""

    var body: some View {
        HelpPage(pane: .glossary, subtitle: "The words of the Grid, explained.") { c, proxy in
            let shown = c.filtered(query)
            HelpSearchField(prompt: "Filter terms…", text: $query)
            HStack(spacing: 4) {
                ForEach(shown.letters, id: \.self) { letter in
                    Button(letter) { withAnimation { proxy.scrollTo(letter, anchor: .top) } }
                        .buttonStyle(.borderless).font(.callout.weight(.semibold)).foregroundStyle(coral)
                }
            }
            if shown.glossary.isEmpty { Text("No terms match “\(query)”.").foregroundStyle(.secondary) }
            ForEach(shown.letters, id: \.self) { letter in
                Text(letter).font(.title2.weight(.semibold)).foregroundStyle(coral).padding(.top, 6).id(letter)
                ForEach(shown.terms(startingWith: letter)) { term in
                    TermCard(term: term, related: term.related.compactMap(c.term(slug:))) { slug in
                        query = ""
                        DispatchQueue.main.async { withAnimation { proxy.scrollTo(slug, anchor: .top) } }
                    }
                    .id(term.slug)
                }
            }
        }
        .discussionSearch(.pane(.glossary), $query)
    }
}

private struct TermCard: View {
    let term: HelpContent.Term
    let related: [HelpContent.Term]
    let open: (String) -> Void

    var body: some View {
        Card(title: term.term) {
            Text(term.def).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true).textSelection(.enabled)
            if !related.isEmpty {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    Text("SEE ALSO").font(.caption2.weight(.semibold)).foregroundStyle(.secondary)
                    FlowLayout(spacing: 6) {
                        ForEach(related) { r in
                            Button { open(r.slug) } label: { Badge(text: r.term, tint: coral) }.buttonStyle(.plain)
                        }
                    }
                }
            }
        }
    }
}
