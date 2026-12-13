import SwiftUI

/// Support, in the app: open a ticket with the Grid's support desk and read the answers, as the account
/// signed in under Grid Access. The subjects and the support email come from the Portal's help.
struct SupportPane: View {
    @EnvironmentObject private var app: AppModel
    @EnvironmentObject private var account: GridAccount
    @State private var subject = ""
    @State private var message = ""
    @State private var sending = false
    @State private var problem: String?
    @State private var opened: String?
    @State private var tickets: Result<[Ticket], SupportError>?
    @State private var reading: Ticket?

    var body: some View {
        HelpPage(pane: .support, subtitle: "Open a ticket with the Grid's support desk and read the answers here.") { c, _ in
            switch (account.state, app.settings.grid) {
            case (_, nil):
                Notice(symbol: "network.slash", title: "No Grid address",
                       message: "Set an https:// Grid address under Grid Access to contact support.").frame(maxHeight: 220)
            case (.signingIn, _):
                ProgressView("Signing in…").frame(maxWidth: .infinity, minHeight: 160)
            case (.signedIn, let grid?):
                form(c, grid: grid)
                ticketList(grid: grid)
            case (.signedOut, _), (.failed, _):
                signedOut
            }
            HStack(spacing: 4) {
                Text("Or write to").foregroundStyle(.secondary)
                if let mail = URL(string: "mailto:\(c.supportEmail)") { Link(c.supportEmail, destination: mail) }
            }
            .font(.callout)
        }
        .discussionEdit(.pane(.support)) {
            guard case .draft(let text) = $0, case .signedIn = account.state, !sending else { return false }
            message += (message.isEmpty ? "" : "\n") + text
            return true
        }
        .task(id: account.state) { await reloadTickets() }
        .sheet(item: $reading) { ticket in
            if let grid = app.settings.grid {
                TicketThreadSheet(ticket: ticket, grid: grid).environmentObject(app).environmentObject(account)
            }
        }
    }

    private var signedOut: some View {
        VStack(spacing: 14) {
            Notice(symbol: "person.crop.circle.badge.questionmark", title: "Sign in to contact support",
                   message: "Support answers the account signed in under Grid Access.").frame(maxHeight: 220)
            Button("Go to Grid Access") { app.pane = .grid }.buttonStyle(.borderedProminent)
        }
        .frame(maxWidth: .infinity)
    }

    private func form(_ c: HelpContent, grid: URL) -> some View {
        PaneSection(title: "New ticket") {
            Picker("Subject", selection: $subject) {
                Text("Choose…").tag("")
                ForEach(c.supportSubjects, id: \.self) { Text($0).tag($0) }
            }
            .fixedSize()
            TextEditor(text: $message)
                .font(.body)
                .frame(minHeight: 140)
                .scrollContentBackground(.hidden)
                .padding(6)
                .background(Color(nsColor: .textBackgroundColor), in: RoundedRectangle(cornerRadius: 8))
                .overlay(RoundedRectangle(cornerRadius: 8).stroke(Color.secondary.opacity(0.2)))
            HStack {
                let n = SupportRules.length(message)
                Text("\(n)/\(SupportRules.maxLength)").font(.caption).monospacedDigit()
                    .foregroundStyle(n > SupportRules.maxLength ? coral : .secondary)
                Spacer()
                if sending { ProgressView().controlSize(.small) }
                Button("Submit") { Task { await submit(c, grid: grid) } }
                    .buttonStyle(.borderedProminent)
                    .disabled(sending || SupportRules.check(subject: subject, subjects: c.supportSubjects, message: message) != nil)
            }
            if let problem { Text(problem).font(.callout).foregroundStyle(coral).fixedSize(horizontal: false, vertical: true) }
            if let opened {
                Label("Ticket \(opened) is open. The answer will appear under Your tickets.", systemImage: "checkmark.circle.fill")
                    .font(.callout).foregroundStyle(.green).textSelection(.enabled)
            }
        }
    }

    private func ticketList(grid: URL) -> some View {
        PaneSection(title: "Your tickets") {
            Button { Task { await reloadTickets() } } label: { Image(systemName: "arrow.clockwise") }
                .buttonStyle(.borderless).accessibilityLabel("Reload tickets")
        } content: {
            switch tickets {
            case nil: ProgressView().controlSize(.small)
            case .failure(let e)?: Text(e.reason).font(.callout).foregroundStyle(coral)
            case .success(let list)? where list.isEmpty: Text("No tickets yet.").font(.callout).foregroundStyle(.secondary)
            case .success(let list)?:
                ForEach(list) { t in
                    Button { reading = t } label: { TicketRow(ticket: t) }.buttonStyle(.plain)
                    if t.id != list.last?.id { Divider() }
                }
            }
        }
    }

    private func submit(_ c: HelpContent, grid: URL) async {
        sending = true
        problem = nil
        opened = nil
        let result = await Support.open(subject: subject, message: message, subjects: c.supportSubjects,
                                        account: account, email: app.settings.accountEmail, grid: grid)
        sending = false
        switch result {
        case .success(let id):
            opened = id
            message = ""
            subject = ""
            await reloadTickets()
        case .failure(let e):
            problem = e.reason
        }
    }

    private func reloadTickets() async {
        guard case .signedIn = account.state, let grid = app.settings.grid else { tickets = nil; return }
        tickets = await Support.tickets(account: account, email: app.settings.accountEmail, grid: grid)
    }
}

private struct TicketRow: View {
    let ticket: Ticket

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Badge(text: ticket.status, tint: ticket.isOpen ? coral : .secondary)
            Text(ticket.subject).font(.callout.weight(.medium))
            Spacer()
            Text(ticket.created.formatted(date: .abbreviated, time: .shortened)).font(.caption).foregroundStyle(.secondary)
            Text(ticket.replyCount == 1 ? "1 reply" : "\(ticket.replyCount) replies").font(.caption).foregroundStyle(.secondary)
            Image(systemName: "chevron.right").font(.caption).foregroundStyle(.tertiary)
        }
        .padding(.vertical, 4)
        .contentShape(Rectangle())
    }
}

/// One ticket: what was written, and every answer, oldest first.
private struct TicketThreadSheet: View {
    @EnvironmentObject private var app: AppModel
    @EnvironmentObject private var account: GridAccount
    @Environment(\.dismiss) private var dismiss
    let ticket: Ticket
    let grid: URL
    @State private var thread: Result<TicketThread, SupportError>?

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(alignment: .firstTextBaseline) {
                Text(ticket.subject).font(.title3.weight(.semibold))
                Badge(text: ticket.status, tint: ticket.isOpen ? coral : .secondary)
                Spacer()
                Button("Close") { dismiss() }.keyboardShortcut(.cancelAction)
            }
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    switch thread {
                    case nil: ProgressView().frame(maxWidth: .infinity)
                    case .failure(let e)?: Text(e.reason).foregroundStyle(coral)
                    case .success(let t)?:
                        bubble("You", t.ticket.message, ticket.created, tint: .secondary)
                        if t.replies.isEmpty { Text("No answer yet.").font(.callout).foregroundStyle(.secondary) }
                        ForEach(t.replies) { r in
                            bubble(r.fromSupport ? "Support" : "You", r.body, r.created, tint: r.fromSupport ? coral : .secondary)
                        }
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .padding(20)
        .frame(minWidth: 480, idealWidth: 560, minHeight: 360, idealHeight: 480)
        .task {
            thread = await Support.thread(id: ticket.id, account: account, email: app.settings.accountEmail, grid: grid)
        }
    }

    private func bubble(_ who: String, _ text: String, _ when: Date, tint: Color) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack {
                Text(who).font(.caption.weight(.semibold)).foregroundStyle(tint)
                Text(when.formatted(date: .abbreviated, time: .shortened)).font(.caption).foregroundStyle(.secondary)
            }
            Text(text).textSelection(.enabled).fixedSize(horizontal: false, vertical: true)
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(tint.opacity(0.08), in: RoundedRectangle(cornerRadius: 10))
    }
}
