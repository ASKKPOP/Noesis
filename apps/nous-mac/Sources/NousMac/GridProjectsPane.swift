import SwiftUI

/// Projects is a private account surface. The Grid owns access checks, revisions and scheduling.
struct GridProjectsPane: View {
    @EnvironmentObject private var app: AppModel
    @EnvironmentObject private var account: GridAccount

    var body: some View {
        if let grid = app.settings.grid {
            Group {
                if let session = account.activeSession(for: grid) {
                    GridProjectsSessionPane(session: session).id(session)
                } else {
                    ContentUnavailableView("Sign in to see your projects", systemImage: "lock",
                                           description: Text("Use Grid Access to sign in to this Grid."))
                }
            }
            .task(id: grid) { await account.restore(email: app.settings.accountEmail, grid: grid) }
        } else {
            ContentUnavailableView("Grid address unavailable", systemImage: "globe",
                                   description: Text("Set your Grid address in Grid Access."))
        }
    }
}

enum GridProjectsAPI {
    struct Summary: Decodable, Identifiable {
        let id: UUID
        let owner: Bool
        let nousDid: String
        let savedAt: String
        let revisionId: UUID
    }

    struct Index: Decodable {
        let boards: [Summary]
        let nous: [String]
    }

    struct Revision: Decodable, Identifiable {
        let revisionId: UUID
        let savedAt: String
        let authorDid: String
        let sourceUrl: String
        let series: String
        let startUtc: String
        let values: [Double?]
        let isSimulation: Bool
        let nextQuestion: String
        let hash: String
        var id: UUID { revisionId }
    }

    struct Schedule: Decodable {
        enum Mode: String { case saved, nousEIA = "nous_eia" }
        struct Result: Decodable {
            let revisionId: UUID
            let isSimulation: Bool
            let peaks: [Int?]
            let counts: [Int]

            func peak(in week: Int, for revision: Revision) -> Int? {
                guard revisionId == revision.id, (0..<2).contains(week),
                      peaks.indices.contains(week), let peak = peaks[week],
                      (week * 168..<(week + 1) * 168).contains(peak),
                      revision.values.indices.contains(peak), revision.values[peak] != nil else { return nil }
                return peak
            }
        }
        let enabled: Bool
        let mode: String?
        let nextRun: String?
        let lastRun: String?
        let result: Result?
        let endDate: String?
        let scheduleRevision: String?
        let supportsEndDate: Bool

        static let utcCalendar: Calendar = {
            var calendar = Calendar(identifier: .gregorian)
            calendar.timeZone = .gmt
            return calendar
        }()
        static var suggestedEndDate: Date { .now.addingTimeInterval(28 * 86_400) }
    }

    struct Detail: Decodable {
        let board: Summary
        let revisions: [Revision]
        let schedule: Schedule
        let readers: [String]

        var ownerHead: Revision? {
            guard board.owner, let head = revisions.first, head.id == board.revisionId else { return nil }
            return head
        }
    }

    struct Draft: Decodable {
        let sourceUrl: String
        let series: String
        let startUtc: String
        let values: [Double?]
        let isSimulation: Bool

        var isOfficialEIA: Bool {
            guard let url = URLComponents(string: sourceUrl), url.scheme == "https", url.host == "www.eia.gov",
                  url.port == nil, url.user == nil, url.password == nil, url.query == nil, url.fragment == nil,
                  url.path.hasPrefix("/electricity/gridmonitor/sixMonthFiles/EIA930_BALANCE_"),
                  url.path.hasSuffix(".csv"), !series.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
                  series.count <= 120, !isSimulation, values.count == 336,
                  values.contains(where: { $0 != nil }),
                  startUtc.hasSuffix("T00:00:00Z") else { return false }
            let iso = ISO8601DateFormatter()
            guard let start = iso.date(from: startUtc), iso.string(from: start) == startUtc else { return false }
            return values.allSatisfy { $0.map { (0...1e9).contains($0) } ?? true }
        }

        func saveBody(nousDid: String, question: String, revisionOf detail: Detail? = nil) -> [String: Any]? {
            guard isOfficialEIA, question.utf16.count <= 500 else { return nil }
            var body: [String: Any] = [
                "parentId": NSNull(), "nousDid": nousDid, "nextQuestion": question,
                "sourceUrl": sourceUrl, "series": series, "startUtc": startUtc, "isSimulation": isSimulation,
                "values": values.map { $0.map { $0 as Any } ?? NSNull() },
            ]
            if let detail {
                guard let head = detail.ownerHead else { return nil }
                body["id"] = detail.board.id.uuidString.lowercased()
                body["parentId"] = head.id.uuidString.lowercased()
                body["nousDid"] = detail.board.nousDid
            }
            return body
        }
    }

    struct Created: Decodable { let id: UUID }
    struct Changed: Decodable { let ok: Bool }

    static let boards = "/api/v1/portal/project-boards"

    static func board(_ id: UUID) -> String { boards + "/" + id.uuidString.lowercased() }

    /// Schedule writes carry the board and schedule revisions the owner reviewed.
    static func schedule(_ detail: Detail, enabled: Bool, mode: Schedule.Mode?, endDate: Date?) -> (path: String, body: [String: Any])? {
        guard let head = detail.ownerHead, enabled != detail.schedule.enabled else { return nil }
        var body: [String: Any] = ["enabled": enabled, "revisionId": head.id.uuidString.lowercased()]
        if enabled {
            guard detail.schedule.supportsEndDate, let mode, let endDate else { return nil }
            body["mode"] = mode.rawValue
            let format = Date.ISO8601FormatStyle(timeZone: .gmt).year().month().day().dateSeparator(.dash)
            body["endDate"] = endDate.formatted(format)
        }
        if detail.schedule.supportsEndDate {
            body["scheduleRevision"] = detail.schedule.scheduleRevision.map { $0 as Any } ?? NSNull()
        }
        return (board(detail.board.id) + "/schedule", body)
    }

    static func reader(_ detail: Detail, did: String, grant: Bool) -> (path: String, body: [String: Any])? {
        let actor = did.trimmingCharacters(in: .whitespacesAndNewlines)
        guard detail.board.owner, actor.utf16.count <= 255,
              actor.range(of: "^did:noesis:human:[a-z0-9_:-]+$", options: [.regularExpression, .caseInsensitive]) != nil
        else { return nil }
        return (board(detail.board.id) + "/readers", ["did": actor, "grant": grant])
    }

    static func evidenceURL(_ grid: URL) -> URL? {
        guard let parts = URLComponents(url: grid, resolvingAgainstBaseURL: false),
              parts.scheme == "https", let host = parts.host else { return nil }
        var origin = URLComponents()
        origin.scheme = "https"
        origin.host = host
        origin.port = parts.port
        origin.path = "/api/v1/research/eia"
        return origin.url
    }

    static func fetchDraft(grid: URL) async throws -> Draft {
        guard let url = evidenceURL(grid) else { throw Failure.unavailable }
        let config = URLSessionConfiguration.ephemeral
        config.httpCookieStorage = nil
        config.urlCredentialStorage = nil
        let transport = URLSession(configuration: config)
        defer { transport.finishTasksAndInvalidate() }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 30)
        request.httpShouldHandleCookies = false
        let (data, response) = try await transport.data(for: request, delegate: NoRedirect())
        guard let http = response as? HTTPURLResponse, http.statusCode == 200, data.count <= 32 * 1024,
              let draft = try? JSONDecoder().decode(Draft.self, from: data), draft.isOfficialEIA else {
            throw Failure.unavailable
        }
        return draft
    }

    enum Failure: LocalizedError {
        case unavailable
        case stale
        case denied
        case invalidReader
        case invalidSchedule

        var errorDescription: String? {
            switch self {
            case .unavailable: return "The Grid could not complete the request."
            case .stale: return "The project or schedule changed. Refresh the project before making changes."
            case .denied: return "Project access is unavailable. Refresh after signing in to the Grid."
            case .invalidReader: return "The Grid did not accept this reader. Check the human DID."
            case .invalidSchedule: return "Choose a final date on or after today in UTC."
            }
        }
    }

    private final class NoRedirect: NSObject, URLSessionTaskDelegate {
        func urlSession(_ session: URLSession, task: URLSessionTask,
                        willPerformHTTPRedirection response: HTTPURLResponse,
                        newRequest request: URLRequest) async -> URLRequest? { nil }
    }
}

extension GridProjectsAPI.Schedule {
    private enum CodingKeys: String, CodingKey {
        case enabled, mode, nextRun, lastRun, result, endDate, scheduleRevision
    }

    init(from decoder: Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
        enabled = try values.decode(Bool.self, forKey: .enabled)
        mode = try values.decodeIfPresent(String.self, forKey: .mode)
        nextRun = try values.decodeIfPresent(String.self, forKey: .nextRun)
        lastRun = try values.decodeIfPresent(String.self, forKey: .lastRun)
        result = try values.decodeIfPresent(Result.self, forKey: .result)
        endDate = try values.decodeIfPresent(String.self, forKey: .endDate)
        scheduleRevision = try values.decodeIfPresent(String.self, forKey: .scheduleRevision)
        supportsEndDate = values.contains(.endDate) && values.contains(.scheduleRevision)
    }
}

private struct GridProjectsSessionPane: View {
    @EnvironmentObject private var account: GridAccount
    let session: MyNousService.Session
    @State private var index: GridProjectsAPI.Index?
    @State private var detail: GridProjectsAPI.Detail?
    @State private var selectedRevision: UUID?
    @State private var busy = false
    @State private var problem: String?
    @State private var drafting = false
    @State private var draft: GridProjectsAPI.Draft?
    @State private var revisionForDraft: GridProjectsAPI.Detail?
    @State private var nous = ""
    @State private var question = ""
    @State private var reader = ""
    @State private var reviewEndDate = GridProjectsAPI.Schedule.suggestedEndDate

    var body: some View {
        HStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 8) {
                Button("New EIA project", systemImage: "plus") { drafting = true }
                    .disabled(busy || index == nil)
                if let index {
                    List(index.boards) { board in
                        Button {
                            Task { await refresh(board.id) }
                        } label: {
                            VStack(alignment: .leading, spacing: 3) {
                                Text(board.owner ? "My energy project" : "Shared energy project")
                                Text("\(board.savedAt.prefix(10)) · \(board.id.uuidString.suffix(8).lowercased())")
                                    .foregroundStyle(.secondary).font(.caption)
                            }
                            .padding(.vertical, 3)
                        }
                        .buttonStyle(.plain)
                        .disabled(busy)
                    }
                    .listStyle(.inset)
                }
            }
            .padding(.vertical, 12).padding(.horizontal, 8)
            .frame(width: 235)

            Divider()
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    HStack {
                        Label("Private projects", systemImage: "lock").font(.title2)
                        Spacer()
                        Button("Refresh", systemImage: "arrow.clockwise") {
                            Task { await refresh(detail?.board.id) }
                        }
                        .disabled(busy)
                        if busy { ProgressView().controlSize(.small) }
                    }
                    if let problem { Label(problem, systemImage: "exclamationmark.triangle").foregroundStyle(.orange) }
                    if drafting {
                        draftForm
                    } else if let detail {
                        project(detail)
                    } else if index != nil {
                        Text("Create an energy project from official EIA readings.").foregroundStyle(.secondary)
                    }
                }
                .frame(maxWidth: 800, alignment: .leading)
                .padding(24)
            }
        }
        .task { await refresh() }
    }

    @ViewBuilder private func project(_ detail: GridProjectsAPI.Detail) -> some View {
        Text(detail.board.nousDid.isEmpty ? "Human only" : "Assigned Nous · \(detail.board.nousDid)")
            .foregroundStyle(.secondary).textSelection(.enabled)
        Picker("Revision", selection: $selectedRevision) {
            ForEach(detail.revisions) { entry in
                Text(entry.savedAt).tag(Optional(entry.id))
            }
        }
        if let entry = detail.revisions.first(where: { $0.id == selectedRevision }) {
            comparison(series: entry.series, source: entry.sourceUrl, start: entry.startUtc, values: entry.values)
            if entry.isSimulation { Label("Simulated readings", systemImage: "flask") }
            if !entry.nextQuestion.isEmpty { LabeledContent("Next question", value: entry.nextQuestion) }
            DisclosureGroup("Revision record") {
                LabeledContent("Saved by", value: entry.authorDid)
                LabeledContent("Revision", value: entry.id.uuidString.lowercased())
                LabeledContent("Hash", value: entry.hash)
            }
            .textSelection(.enabled)
        }
        if selectedRevision == detail.board.revisionId {
            if let head = detail.ownerHead {
                Button("New EIA revision", systemImage: "plus") {
                    revisionForDraft = detail
                    question = head.nextQuestion
                    drafting = true
                }
                .disabled(busy || problem != nil)
            }
            GroupBox("Weekly review") {
                VStack(alignment: .leading, spacing: 8) {
                    Text(detail.schedule.enabled ? "Active" : "Off")
                    if let next = detail.schedule.nextRun { LabeledContent("Next run", value: next) }
                    if let last = detail.schedule.lastRun { LabeledContent("Last run", value: last) }
                    if let endDate = detail.schedule.endDate { LabeledContent("Scheduled final date (UTC)", value: endDate) }
                    if let result = detail.schedule.result, let head = detail.revisions.first {
                        review(result, revision: head)
                    }
                    if detail.schedule.mode == "nous_eia" && detail.schedule.enabled {
                        Text("Scheduled EIA research runs with the assigned Brain online, in Automatic mode, with public research enabled.")
                            .foregroundStyle(.secondary)
                    }
                    if detail.board.owner {
                        if detail.schedule.enabled {
                            Button("Stop weekly review") { Task { await changeSchedule(detail, enabled: false) } }
                        } else if detail.schedule.supportsEndDate {
                            let calendar = GridProjectsAPI.Schedule.utcCalendar
                            DatePicker("Final date (UTC)", selection: $reviewEndDate,
                                       in: calendar.startOfDay(for: .now)..., displayedComponents: .date)
                                .environment(\.calendar, calendar)
                                .environment(\.timeZone, calendar.timeZone)
                            Button("Review saved readings weekly") { Task { await changeSchedule(detail, enabled: true, mode: .saved) } }
                            if index?.nous.contains(detail.board.nousDid) == true {
                                Button("Start weekly Nous EIA research") { Task { await changeSchedule(detail, enabled: true, mode: .nousEIA) } }
                                Text("This lets the assigned Nous save a private revision when the readings change.")
                                    .foregroundStyle(.secondary)
                            }
                        } else {
                            Text("This Grid needs an update before you can start a weekly review.")
                                .foregroundStyle(.secondary)
                        }
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .disabled(busy || problem != nil)
            }
            if detail.board.owner {
                GroupBox("Readers") {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("Granted readers can see this project and all its revisions.")
                            .foregroundStyle(.secondary)
                        ForEach(detail.readers, id: \.self) { did in
                            HStack {
                                Text(did).textSelection(.enabled)
                                Spacer()
                                Button("Revoke") { Task { await changeReader(detail, did: did, grant: false) } }
                            }
                        }
                        HStack {
                            TextField("Human DID", text: $reader)
                            Button("Grant read access") { Task { await changeReader(detail, did: reader, grant: true) } }
                                .disabled(GridProjectsAPI.reader(detail, did: reader, grant: true) == nil)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .disabled(busy)
                }
            }
        }
    }

    @ViewBuilder private func review(_ result: GridProjectsAPI.Schedule.Result, revision: GridProjectsAPI.Revision) -> some View {
        if result.revisionId != revision.id {
            Text("The last review used an earlier revision. The current revision has no review yet.")
                .foregroundStyle(.secondary)
        } else {
            let first = result.peak(in: 0, for: revision)
            let second = result.peak(in: 1, for: revision)
            if let first, let second {
                let shift = second % 24 - first % 24
                Text(shift == 0 ? "Same weekday peak hour"
                     : "Weekday peak moved \(abs(shift)) h \(shift > 0 ? "later" : "earlier")")
                    .fontWeight(.semibold)
            } else {
                Text("Weekday peak comparison pending").fontWeight(.semibold)
            }
            if result.isSimulation { Label("Simulated readings", systemImage: "flask") }
            ForEach(Array(result.counts.prefix(2).enumerated()), id: \.offset) { week, count in
                LabeledContent("Week \(week + 1)", value: "\(count)/120 weekday hours")
                if let peak = result.peak(in: week, for: revision), let mw = revision.values[peak] {
                    let peakHour = (peak % 24).formatted(.number.precision(.integerLength(2)))
                    Text("\(mw.formatted()) MW at \(peakHour):00 UTC").foregroundStyle(.secondary)
                }
            }
        }
    }

    @ViewBuilder private var draftForm: some View {
        Text(revisionForDraft == nil ? "New EIA project" : "New EIA revision").font(.headline)
        if let draft {
            comparison(series: draft.series, source: draft.sourceUrl, start: draft.startUtc, values: draft.values)
            if revisionForDraft == nil {
                Picker("Share with a sponsored Nous", selection: $nous) {
                    Text("Human only").tag("")
                    ForEach(index?.nous ?? [], id: \.self) { Text($0).tag($0) }
                }
            }
            TextField("Next question", text: $question)
            if revisionForDraft == nil {
                Text("Saving creates a private board. Scheduling is configured separately.")
                    .foregroundStyle(.secondary)
            }
            Button(revisionForDraft == nil ? "Create private board" : "Save private revision") {
                Task { await save(draft) }
            }
                .buttonStyle(.borderedProminent)
                .disabled(busy || problem != nil || question.utf16.count > 500)
        } else {
            Button("Fetch official EIA readings") { Task { await fetchDraft() } }.disabled(busy)
        }
        Button("Cancel") { resetDraft() }.disabled(busy)
    }

    private func comparison(series: String, source: String, start: String, values: [Double?]) -> some View {
        GroupBox(series) {
            VStack(alignment: .leading, spacing: 6) {
                LabeledContent("Starts (UTC)", value: start)
                ForEach(0..<2) { week in
                    let readings = values.dropFirst(week * 168).prefix(168).compactMap { $0 }
                    let peak = readings.count == 168 ? readings.max() : nil
                    LabeledContent("Week \(week + 1)", value: peak.map { "\($0.formatted()) MW peak" } ?? "\(readings.count)/168 hourly readings")
                }
                Text(source).font(.caption).textSelection(.enabled)
                DisclosureGroup("Hourly readings") {
                    LazyVStack(alignment: .leading) {
                        ForEach(values.indices, id: \.self) { hour in
                            LabeledContent("Hour \(hour + 1)", value: values[hour].map { "\($0.formatted()) MW" } ?? "Missing")
                        }
                    }
                    .font(.caption)
                }
            }
        }
    }

    private func resetDraft() {
        drafting = false
        draft = nil
        revisionForDraft = nil
        nous = ""
        question = ""
    }

    private func request<T: Decodable>(_ method: String, _ path: String, body: [String: Any]? = nil) async throws -> T {
        guard let response = await account.call(method, path, body: body, using: session) else {
            throw GridProjectsAPI.Failure.unavailable
        }
        switch response.status {
        case 200...299: return try JSONDecoder().decode(T.self, from: response.data)
        case 409: throw GridProjectsAPI.Failure.stale
        case 401, 403, 404: throw GridProjectsAPI.Failure.denied
        case 400 where path.hasSuffix("/readers"): throw GridProjectsAPI.Failure.invalidReader
        case 400 where path.hasSuffix("/schedule"): throw GridProjectsAPI.Failure.invalidSchedule
        default: throw GridProjectsAPI.Failure.unavailable
        }
    }

    private func load(_ id: UUID?) async throws {
        let list: GridProjectsAPI.Index = try await request("GET", GridProjectsAPI.boards)
        if let target = list.boards.first(where: { $0.id == id }) ?? list.boards.first {
            let data: GridProjectsAPI.Detail = try await request("GET", GridProjectsAPI.board(target.id))
            if detail?.board.id != data.board.id || reviewEndDate < GridProjectsAPI.Schedule.utcCalendar.startOfDay(for: .now) {
                reviewEndDate = GridProjectsAPI.Schedule.suggestedEndDate
            }
            detail = data
            selectedRevision = data.revisions.first?.id
        } else {
            detail = nil
            selectedRevision = nil
        }
        index = list
        resetDraft()
        reader = ""
    }

    private func refresh(_ id: UUID? = nil) async { await run { try await load(id) } }

    private func fetchDraft() async {
        await run { draft = try await GridProjectsAPI.fetchDraft(grid: session.grid) }
    }

    private func save(_ draft: GridProjectsAPI.Draft) async {
        guard let body = draft.saveBody(nousDid: nous, question: question, revisionOf: revisionForDraft) else { return }
        await run {
            let created: GridProjectsAPI.Created
            do {
                created = try await request("POST", GridProjectsAPI.boards, body: body)
            } catch GridProjectsAPI.Failure.unavailable {
                problem = "Save unconfirmed. Refresh the project list before trying again."
                return
            }
            resetDraft()
            try await load(created.id)
        }
    }

    private func changeSchedule(_ detail: GridProjectsAPI.Detail, enabled: Bool, mode: GridProjectsAPI.Schedule.Mode? = nil) async {
        guard let update = GridProjectsAPI.schedule(detail, enabled: enabled, mode: mode, endDate: reviewEndDate) else { return }
        await run {
            let change: GridProjectsAPI.Changed = try await request("POST", update.path, body: update.body)
            guard change.ok else { throw GridProjectsAPI.Failure.unavailable }
            try await load(detail.board.id)
        }
    }

    private func changeReader(_ detail: GridProjectsAPI.Detail, did: String, grant: Bool) async {
        guard let update = GridProjectsAPI.reader(detail, did: did, grant: grant) else { return }
        await run {
            let change: GridProjectsAPI.Changed = try await request("POST", update.path, body: update.body)
            guard change.ok else { throw GridProjectsAPI.Failure.unavailable }
            try await load(detail.board.id)
        }
    }

    private func run(_ operation: () async throws -> Void) async {
        guard !busy else { return }
        busy = true
        problem = nil
        defer { busy = false }
        do { try await operation() } catch {
            if let failure = error as? GridProjectsAPI.Failure, failure == .denied {
                detail = nil
                index = nil
                resetDraft()
            }
            problem = (error as? GridProjectsAPI.Failure)?.localizedDescription ?? GridProjectsAPI.Failure.unavailable.localizedDescription
        }
    }
}
