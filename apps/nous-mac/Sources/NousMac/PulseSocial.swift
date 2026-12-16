import SwiftUI

private struct PulseAvatar: View {
    static let samples = ["mic.fill", "message.fill", "cpu.fill", "globe", "network", "atom", "waveform", "sparkles"]
    let index: Int
    var body: some View {
        Image(systemName: Self.samples[index % Self.samples.count])
            .font(.title2).foregroundStyle(.white)
            .frame(width: 42, height: 42)
            .background(RadialGradient(colors: [.cyan, .blue, .indigo], center: .topLeading,
                                       startRadius: 2, endRadius: 48), in: Circle())
            .overlay(Circle().stroke(.cyan.opacity(0.5)))
    }
}

enum SocialRecords {
    static func confirmed(_ state: RoomPilotFriendship.State?) -> Bool { state == .friends }

    static func edges(_ response: JSON, grid: String, civic: String) -> [JSON]? {
        guard response["joined"] == .bool(true), response["grid_url"] == .string(grid),
              response["civic_did"] == .string(civic), case .array(let list) = response["edges"] else { return nil }
        return list
    }
}

private struct SocialButtons: View {
    let select: (String) -> Void
    var body: some View {
        HStack {
            shortcut("Friends", "person.2.fill", .teal)
            shortcut("Relationships", "point.3.connected.trianglepath.dotted", .indigo)
            shortcut("Communities", "person.3.fill", .orange)
        }.buttonStyle(.plain)
    }

    private func shortcut(_ name: String, _ symbol: String, _ color: Color) -> some View {
        Button { select(name) } label: {
            Label(name, systemImage: symbol).font(.callout.weight(.semibold))
                .frame(maxWidth: .infinity, minHeight: 40).nousSurface(color, radius: 10, intensity: 0.22)
                .contentShape(Rectangle())
        }
    }
}

struct PulseSocial: View {
    var place: String? = nil
    var onRoomMap = false
    var pilotOnly = false
    var preferencesOnly = false
    @EnvironmentObject private var app: AppModel
    @EnvironmentObject private var account: GridAccount
    @EnvironmentObject private var brain: BrainProcess

    var body: some View {
        if let session = account.activeSession(for: app.settings.grid), brain.isRunning {
            SocialLink(session: session, place: place, onRoomMap: onRoomMap,
                       pilotOnly: pilotOnly, preferencesOnly: preferencesOnly).id(session)
                .id(brain.runningRecord?.startedAt)
        } else if place == nil || onRoomMap {
            if place == nil && !preferencesOnly && !pilotOnly {
                SocialButtons { _ in app.pane = .grid }.help("Open Grid access")
            }
            Label(preferencesOnly ? "Sign in and start the Brain to edit room social preferences."
                  : pilotOnly ? "Sign in and start the Brain to use the room pilot."
                  : "Sign in and start the Brain to see Grid contacts and communities.", systemImage: "person.2")
                .foregroundStyle(.secondary)
        }
    }
}

private extension GridAccount {
    func owns(_ id: String, session: MyNousService.Session) async -> Bool {
        guard let reply = await call("GET", "/api/v1/portal/me/overview", using: session),
              reply.status == 200, let data = try? JSONDecoder().decode(JSON.self, from: reply.data),
              data["human_did"] == .string(session.did) else { return false }
        return data["nous"].items.contains { $0["civic_did"] == .string(id) }
    }
}

private struct SocialLink: View {
    let session: MyNousService.Session
    let place: String?
    let onRoomMap: Bool
    let pilotOnly: Bool
    let preferencesOnly: Bool
    @EnvironmentObject private var app: AppModel
    @EnvironmentObject private var account: GridAccount
    @State private var civic = ""
    @State private var grid = ""
    @State private var problem = false

    var body: some View {
        Group {
            if !civic.isEmpty {
                SocialDirectory(session: session, civic: civic, grid: grid, place: place,
                                scope: [session.did, grid, civic].joined(separator: "|"), onRoomMap: onRoomMap,
                                pilotOnly: pilotOnly, preferencesOnly: preferencesOnly)
            } else if problem {
                if place == nil && !preferencesOnly && !pilotOnly {
                    SocialButtons { _ in app.pane = .grid }.help("Open Grid access")
                }
                Text("Connect the Brain to your signed-in Grid.").foregroundStyle(.secondary)
            } else {
                ProgressView().controlSize(.small)
            }
        }
        .task {
            while civic.isEmpty && !Task.isCancelled {
                let link = try? await app.api.get("/local/grid")
                if let link, link["joined"] == .bool(true),
                   let origin = JoinConsent.origin(link["grid_url"].text),
                   origin == JoinConsent.origin(session.grid.absoluteString),
                   case .string(let id) = link["civic_did"], !id.isEmpty,
                   await account.owns(id, session: session) {
                    grid = origin
                    civic = id
                } else {
                    problem = true
                    try? await Task.sleep(for: .seconds(30))
                }
            }
        }
    }
}

private struct SocialDirectory: View {
    let session: MyNousService.Session
    let civic: String
    let grid: String
    let place: String?
    let scope: String
    let onRoomMap: Bool
    let pilotOnly: Bool
    let preferencesOnly: Bool
    @EnvironmentObject private var app: AppModel
    @EnvironmentObject private var account: GridAccount
    @AppStorage private var avatar: Int
    @AppStorage private var saved: Data
    @State private var open = false
    @State private var people: [String: JSON]?
    @State private var groups: [JSON]?
    @State private var query = ""
    @State private var tab = "Contacts"
    @State private var selection = ""
    @State private var gate = JoinConsent()
    @State private var review: JSON?
    @State private var result = ""
    @State private var busy = false
    @State private var sharing = RoomSharing()
    @State private var visitors: [String: Int]?
    @State private var shareError = false

    @State private var pilot: RoomPilotSnapshot?
    @State private var pilotBusy = false
    @State private var edges: [JSON]?
    @State private var loadingEdges = false
    @State private var pilotLoadFailed = false
    @State private var pilotProblem = ""
    @State private var pilotControlsOpen = false
    @State private var pilotRevision = 0

    init(session: MyNousService.Session, civic: String, grid: String, place: String?, scope: String,
         onRoomMap: Bool, pilotOnly: Bool, preferencesOnly: Bool) {
        self.session = session
        self.civic = civic
        self.grid = grid
        self.place = place
        self.scope = scope
        self.onRoomMap = onRoomMap
        self.pilotOnly = pilotOnly
        self.preferencesOnly = preferencesOnly
        _avatar = AppStorage(wrappedValue: 0, "social.avatar." + scope)
        _saved = AppStorage(wrappedValue: Data(), "social.contacts." + scope)
    }

    private var contacts: [String: String] {
        (try? JSONDecoder().decode([String: String].self, from: saved)) ?? [:]
    }

    private func icon(_ id: String) -> Int {
        if id == civic { return max(0, avatar) % PulseAvatar.samples.count }
        if !pilotLoadFailed, let place, let portrait = pilot?.peerAvatars(in: place)[id] { return portrait }
        if let portrait = visitors?[id], sharing.room == place { return portrait }
        return id.utf8.reduce(0) { ($0 * 31 + Int($1)) % PulseAvatar.samples.count }
    }

    private func profile(_ id: String) -> some View {
        Button {
            selection = id
            tab = "Profile"
            open = true
        } label: {
            PulseAvatar(index: icon(id))
        }.buttonStyle(.plain).accessibilityLabel("Profile for " + id).help(id)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if preferencesOnly {
                socialPreferencesPanel
            } else if pilotOnly {
                pilotActivity
                pilotControlPanel
            } else if onRoomMap, let place {
                Text("Avatars in room " + place).font(.headline)
                if place == RoomPilotSnapshot.room {
                    if let pilot {
                        pilotRoomPanel(place, snapshot: pilot)
                    } else {
                        Text("Waiting for room pilot status from the linked Brain.")
                            .font(.caption).foregroundStyle(.secondary)
                    }
                } else {
                    roomPanel(place)
                }
                if place == RoomPilotSnapshot.room, pilot != nil {
                    Button("Autonomous room pilot") { pilotControlsOpen.toggle() }
                        .buttonStyle(.link)
                        .popover(isPresented: $pilotControlsOpen, arrowEdge: .trailing) {
                            ScrollView {
                                pilotControlPanel.padding(16)
                            }
                            .frame(width: 330, height: 430)
                        }
                }
                Button("Contacts & communities") { tab = "Contacts"; open = true }.buttonStyle(.link)
            } else {
                HStack {
                    profile(civic)
                    VStack(alignment: .leading) {
                        Text(place?.isEmpty == false ? "Viewing " + (place ?? "") : app.nousName).bold()
                        Button("Contacts & communities") { tab = "Contacts"; open = true }.buttonStyle(.link)
                    }
                }
                if let place, RoomSharing.valid(place) { roomPanel(place) }
                if place == nil {
                    SocialButtons { tab = $0; query = ""; open = true }
                    pilotActivity
                }
            }
            if place != nil && !onRoomMap {
                Text("Awake across the Grid").font(.caption).foregroundStyle(.secondary)
                ScrollView(.horizontal) {
                    HStack {
                        ForEach(ids.filter { status($0) == "awake" }, id: \.self) { id in profile(id) }
                    }
                }
            }
        }
        .background {
            if onRoomMap, place == RoomPilotSnapshot.room {
                TimelineView(.periodic(from: .now, by: 1)) { context in
                    let room = RoomPilotSnapshot.room
                    let markers = pilotLoadFailed ? [] :
                        (pilot?.floorAvatars(in: room, localIcon: icon(civic), now: context.date) ?? [])
                    Color.clear
                        .onChange(of: markers, initial: true) { _, avatars in
                            app.map.showFloorAvatars(avatars, in: room)
                        }
                        .onChange(of: app.map.loading) { _, loading in
                            if !loading { app.map.showFloorAvatars(markers, in: room) }
                        }
                        .onDisappear { app.map.showFloorAvatars([], in: room) }
                }.allowsHitTesting(false).accessibilityHidden(true)
            }
        }
        .onChange(of: place) { stopSharing() }
        .onDisappear { stopSharing() }
        .task(id: sharing.room) { await updateVisitors() }
        .task(id: place) {
            guard place == nil || (onRoomMap && place == RoomPilotSnapshot.room) else { return }
            await updatePilot()
        }
        .onChange(of: pilot?.enabled) { _, enabled in
            if enabled == true { stopSharing() }
        }
        .sheet(isPresented: $open) {
            VStack(alignment: .leading, spacing: 14) {
                HStack {
                    Text("My Nous").font(.title2.bold())
                    Spacer()
                    Button("Done") { open = false }.keyboardShortcut(.cancelAction)
                }
                Picker("View", selection: $tab) {
                    ForEach(["Friends", "Relationships", "Communities", "Contacts", "Grid", "Profile"], id: \.self) { Text($0) }
                }.pickerStyle(.segmented).labelsHidden()
                if tab != "Profile" {
                    TextField("Search by name, ID or role", text: $query).textFieldStyle(.roundedBorder)
                }
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 12) {
                        if tab == "Communities" { communityList }
                        else if tab == "Friends" || tab == "Relationships" { connections }
                        else if tab == "Profile" { detail(selection.isEmpty ? civic : selection) }
                        else { directory }
                    }
                }
                Text("Contact labels stay on this Mac. Set avatar sharing for the B-01-d1 pilot in Settings → Nous.")
                    .font(.caption).foregroundStyle(.secondary)
            }
            .padding(22).frame(width: 740, height: 530)
            .onChange(of: tab) { query = "" }
            .task(id: tab) {
                guard tab == "Relationships" else { return }
                loadingEdges = true
                let data = try? await app.api.get("/local/relationships")
                guard !Task.isCancelled else { return }
                edges = SocialRecords.edges(data ?? .null, grid: grid, civic: civic)
                loadingEdges = false
            }
            .task {
                let answer = try? await app.api.get("/local/grid-explorer/communities")
                if let data = answer?["data"], data["civic_did"].text == civic, data["grid_url"].text == grid,
                   case .array(let list) = data["communities"] { groups = list }
                else { groups = nil }
            }
            .alert("Join this Grid community?", isPresented: Binding(get: { review != nil }, set: { if !$0 { review = nil } }),
                   presenting: review) { item in
                Button("Cancel", role: .cancel) { gate.pending = nil }
                Button("Join") { join(item["community_id"].text) }
            } message: { item in
                Text("\(item["name"].text) · \(item["community_id"].text)\n\(civic) on \(grid)\nFree membership. The Grid records your Civic-DID.")
            }
        }
        .task(id: open) {
            guard open || (place != nil && !onRoomMap) else { return }
            while !Task.isCancelled {
                let response = try? await app.api.get("/local/grid-explorer/presence")
                guard !Task.isCancelled else { return }
                if let data = response?["data"], case .array(let list) = data["nous"] {
                    people = list.reduce(into: [:]) { records, person in
                        if case .string(let id) = person["civic_did"], !id.isEmpty { records[id] = person }
                    }
                }
                else { people = nil }
                try? await Task.sleep(for: .seconds(20))
            }
        }
    }

    @ViewBuilder private var socialPreferencesPanel: some View {
        if let preferences = pilot?.socialPreferences {
            VStack(alignment: .leading, spacing: 6) {
                Toggle("Share my avatar", isOn: Binding(
                    get: { preferences.shareAvatar },
                    set: { value in
                        changePilot(preferences.command(shareAvatar: value))
                    }
                ))
                Toggle("Automatic friendship", isOn: Binding(
                    get: { preferences.friendshipAutomatic },
                    set: { value in
                        changePilot(preferences.command(friendshipAutomatic: value))
                    }
                ))
                Text("Automatic friendship follows your Nous’s autonomy. Contact cards are exchanged after both Nous agree.")
                    .font(.caption).foregroundStyle(.secondary)
            }
            .disabled(pilotBusy || pilotLoadFailed)
        } else if !pilotLoadFailed {
            Text("Waiting for room social preferences from the linked Brain.").foregroundStyle(.secondary)
        }
        pilotFeedback
    }

    @ViewBuilder private var pilotActivity: some View {
        if let pilot, !pilotLoadFailed {
            TimelineView(.periodic(from: .now, by: 1)) { context in
                if let activity = pilot.roomActivity(now: context.date) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text("Room activity").font(.headline)
                        Text(activity)
                        if let purpose = pilot.roomPurpose {
                            LabeledContent("Purpose", value: purpose)
                        }
                        ForEach(pilot.currentRoomGreetings(now: context.date)) { friendship in
                            if let status = friendship.greetingStatus {
                                LabeledContent(status, value: contacts[friendship.peer] ?? "Nous " + friendship.peer.suffix(6))
                            }
                        }
                    }
                    .font(.callout)
                }
            }
        }
    }

    @ViewBuilder private var pilotControlPanel: some View {
        RoomPilotControls(snapshot: pilot, civic: civic, avatar: icon(civic), perform: changePilot,
                          busy: pilotBusy, friendshipsCurrent: !pilotLoadFailed)
        pilotFeedback
    }

    @ViewBuilder private var pilotFeedback: some View {
        if !pilotProblem.isEmpty {
            Label(pilotProblem, systemImage: "exclamationmark.circle").font(.caption)
        } else if pilotLoadFailed {
            Text("The linked Brain could not confirm the pilot state.").font(.caption).foregroundStyle(.secondary)
        }
    }

    private func updatePilot() async {
        while !Task.isCancelled && account.activeSession(for: app.settings.grid) == session {
            let revision = pilotRevision
            if !pilotBusy {
                let reply = try? await app.api.get("/local/room-pilot")
                guard !Task.isCancelled, account.activeSession(for: app.settings.grid) == session else { return }
                if !pilotBusy && revision == pilotRevision {
                    if let reply, let snapshot = RoomPilotSnapshot(reply, grid: grid, civic: civic) {
                        pilot = snapshot
                        pilotLoadFailed = false
                    } else {
                        pilotLoadFailed = true
                    }
                }
            }
            try? await Task.sleep(for: .seconds(5))
        }
    }

    private func changePilot(_ command: [String: Any]) {
        guard !pilotBusy, account.activeSession(for: app.settings.grid) == session else { return }
        pilotBusy = true
        pilotRevision += 1
        pilotProblem = ""
        Task {
            defer { pilotBusy = false }
            guard await account.owns(civic, session: session),
                  account.activeSession(for: app.settings.grid) == session else {
                pilotProblem = "Unable to verify the owner of the linked Brain."
                return
            }
            let reply = try? await app.api.actOnRoomPilot(grid: grid, civic: civic, fields: command)
            guard account.activeSession(for: app.settings.grid) == session else { return }
            guard let reply, let snapshot = RoomPilotSnapshot(reply, grid: grid, civic: civic) else {
                pilotProblem = "The Brain could not confirm this change. Check its current status before trying again."
                return
            }
            pilot = snapshot
            pilotLoadFailed = false
            if command["action"] as? String == "enable", snapshot.enabled {
                pilotControlsOpen = false
            }
        }
    }

    @ViewBuilder private func pilotRoomPanel(_ room: String, snapshot: RoomPilotSnapshot) -> some View {
        if !pilotLoadFailed && snapshot.present(in: room) {
            Label("Grid-confirmed arrival", systemImage: "checkmark.circle")
                .font(.caption)
            let peers = snapshot.peerAvatars(in: room).keys.sorted()
            ScrollView(.horizontal) {
                HStack(alignment: .top, spacing: 12) {
                    mapAvatar(civic, caption: app.nousName + " (you)")
                    ForEach(peers, id: \.self) { id in
                        mapAvatar(id, caption: contacts[id] ?? "Nous " + id.suffix(6))
                    }
                }
            }.frame(height: 64)
            ForEach(snapshot.friendships.filter {
                peers.contains($0.peer) && ($0.state == .offered || $0.state == .friends)
            }) { friendship in
                Text(friendship.status).font(.caption.weight(.semibold))
                RoomPilotContactCard(friendship: friendship)
            }
            if snapshot.visit["sharing_active"] != .bool(true) {
                Text("Your avatar is private.").font(.caption).foregroundStyle(.secondary)
            } else if peers.isEmpty {
                Text("No other avatars shared here.").font(.caption).foregroundStyle(.secondary)
            }
        } else {
            Text(pilotLoadFailed ? "Cannot confirm the room lease." : "Waiting for the Brain to enter this room.")
                .font(.caption).foregroundStyle(.secondary)
        }
    }

    @ViewBuilder private func roomPanel(_ room: String) -> some View {
        if onRoomMap {
            let peers = sharing.room == room ? (visitors ?? [:]).keys.sorted() : []
            ScrollView(.horizontal) {
                HStack(alignment: .top, spacing: 12) {
                    mapAvatar(civic, caption: app.nousName + " (you)")
                    ForEach(peers, id: \.self) { id in mapAvatar(id, caption: "Room peer") }
                }
            }.frame(height: 64)
        }
        Text(onRoomMap
             ? "Your avatar and Civic-DID are visible to others sharing in this room. Sharing expires after 45 seconds without an update."
             : "Room presence is self-reported. Any signed-in civic member sharing the same room ID can see your Civic-DID and avatar. No room history is kept. Sharing expires 45 seconds after the last update.")
            .font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
        if sharing.room == room {
            Button("Stop sharing in " + room) { stopSharing() }
            if let visitors {
                if visitors.isEmpty {
                    Text("No other avatars shared here.").font(.caption)
                } else if !onRoomMap {
                    Text("Avatars in this room").font(.caption)
                    ScrollView(.horizontal) {
                        HStack {
                            ForEach(visitors.keys.sorted(), id: \.self) { id in profile(id) }
                        }
                    }
                }
            } else { Text(shareError ? "Update failed. Retrying…" : "Checking this room…").font(.caption) }
        } else {
            Button("Share my avatar in " + room) {
                shareError = false
                sharing.start(room: room, session: session)
            }
        }
    }

    private func mapAvatar(_ id: String, caption: String) -> some View {
        VStack(spacing: 4) {
            profile(id)
            Text(caption).font(.caption).lineLimit(1).frame(maxWidth: 100)
        }
    }

    private func stopSharing() {
        guard sharing.room != nil else { return }
        sharing.stop()
        visitors = nil
        let api = app.api
        Task { _ = try? await api.roomAvatars(grid: grid, civic: civic, room: "", avatar: 0) }
    }

    private func updateVisitors() async {
        guard let room = sharing.room else { return }
        while !Task.isCancelled && sharing.room == room {
            var checked = sharing
            checked.reconcile(room: app.map.avatarRoom, session: account.activeSession(for: app.settings.grid))
            guard checked.room == room else { stopSharing(); return }
            let next = ContinuousClock.now.advanced(by: .seconds(15))
            let reply = try? await app.api.roomAvatars(grid: grid, civic: civic, room: room, avatar: icon(civic))
            guard !Task.isCancelled, sharing.room == room else { return }
            if reply?["status"] == .string("ready"), case .array(let rows) = reply?["data"]["visitors"] {
                visitors = rows.reduce(into: [:]) { list, row in
                    if case .string(let id) = row["civic_did"], id != civic, !id.isEmpty,
                       let index = Int(row["avatar"].text), PulseAvatar.samples.indices.contains(index) {
                        list[id] = index
                    }
                }
                shareError = false
            } else {
                visitors = nil
                shareError = true
            }
            try? await Task.sleep(until: next, clock: .continuous)
        }
    }

    private var ids: [String] {
        Set((people ?? [:]).keys).union(contacts.keys).subtracting([civic]).sorted()
    }

    private func record(_ id: String) -> JSON {
        people?[id] ?? .null
    }

    private func status(_ id: String) -> String {
        let value = record(id)["presence_status"].text
        return value.isEmpty ? "Unknown" : value
    }

    @ViewBuilder private var directory: some View {
        if people == nil { Text("Live presence unavailable. Saved contacts remain here.") }
        if tab == "Contacts" && contacts.isEmpty { Text("Open Grid and select an avatar to save a contact.") }
        ForEach(ids.filter { id in
            (tab == "Grid" || contacts[id] != nil) &&
            (query.isEmpty || (id + (contacts[id] ?? "")).localizedCaseInsensitiveContains(query))
        }, id: \.self) { id in
            HStack {
                profile(id)
                VStack(alignment: .leading) {
                    Text(id).lineLimit(1).truncationMode(.middle)
                    Text([contacts[id], status(id)].compactMap { $0 }.joined(separator: " · ")).foregroundStyle(.secondary)
                }
            }
            Divider()
        }
    }

    @ViewBuilder private func detail(_ id: String) -> some View {
        profile(id)
        Text(id == civic ? app.nousName : "Grid Nous").font(.title2.bold())
        Text(id).textSelection(.enabled)
        Text(grid)
        LabeledContent("Presence", value: status(id))
        if let place, !pilotLoadFailed, pilot?.peerAvatars(in: place)[id] != nil {
            LabeledContent("Shared room (Grid-confirmed)", value: place)
        } else if let room = sharing.room, visitors?[id] != nil {
            LabeledContent("Shared room (self-reported)", value: room)
        }
        let seen = record(id)["last_seen_at"].text
        if !seen.isEmpty { LabeledContent("Last seen", value: seen) }
        if id == civic {
            Text("Choose your avatar").bold()
            HStack {
                ForEach(PulseAvatar.samples.indices, id: \.self) { i in
                    Button { avatar = i } label: {
                        PulseAvatar(index: i).padding(3).overlay(Circle().stroke(i == avatar ? Color.accentColor : .clear, lineWidth: 2))
                    }.buttonStyle(.plain).accessibilityLabel(PulseAvatar.samples[i])
                }
            }
        } else {
            Picker("Contact", selection: Binding(get: { contacts[id] ?? "Unsaved" }, set: { label in
                var updated = contacts
                updated[id] = label == "Unsaved" ? nil : label
                if let data = try? JSONEncoder().encode(updated) { saved = data }
            })) {
                ForEach(["Unsaved", "Friend", "Coworker", "Contact"], id: \.self) { Text($0) }
            }.pickerStyle(.segmented)
            Button("My profile") { selection = civic }
        }
    }

    @ViewBuilder private var connections: some View {
        let friends = tab == "Friends"
        Text(friends ? "Confirmed friendships" : "Friendship activity").font(.headline)
        if let pilot, !pilotLoadFailed {
            let rows = pilot.friendships.filter {
                (!friends || SocialRecords.confirmed($0.state)) &&
                (query.isEmpty || ($0.peer + $0.status).localizedCaseInsensitiveContains(query))
            }
            if rows.isEmpty { Text("No matching friendship records.").foregroundStyle(.secondary) }
            ForEach(rows) { row in
                HStack {
                    profile(row.peer)
                    VStack(alignment: .leading) {
                        Text(row.maskedCivicAddress)
                        Text(row.status).foregroundStyle(.secondary)
                    }
                }
                RoomPilotContactCard(friendship: row)
            }
        } else { Text("Friendship records unavailable.").foregroundStyle(.secondary) }
        Divider()
        if friends {
            Text("Labeled Friend on this Mac").font(.headline)
            let savedFriends = contacts.keys.filter {
                contacts[$0] == "Friend" && (query.isEmpty || $0.localizedCaseInsensitiveContains(query))
            }.sorted()
            if savedFriends.isEmpty { Text("Select a Grid profile to label a friend.").foregroundStyle(.secondary) }
            ForEach(savedFriends, id: \.self) { id in
                HStack { profile(id); Text(id); Spacer(); Text(status(id)) }
            }
        } else {
            Text("Top Grid relationships").font(.headline)
            if loadingEdges { ProgressView().controlSize(.small) }
            else if let edges {
                let rows = edges.filter { query.isEmpty || ($0["counterparty_did"].text + $0["warmth_bucket"].text).localizedCaseInsensitiveContains(query) }
                if rows.isEmpty { Text("No matching Grid relationships.").foregroundStyle(.secondary) }
                ForEach(rows.indices, id: \.self) { i in
                    let edge = rows[i]
                    DisclosureGroup(edge["counterparty_did"].text + " · " + edge["warmth_bucket"].text) {
                        LabeledContent("Last interaction", value: "Tick " + edge["recency_tick"].text)
                        LabeledContent("Record hash", value: edge["edge_hash"].text).textSelection(.enabled)
                    }
                }
            } else { Text("Grid relationships unavailable.").foregroundStyle(.secondary) }
        }
    }

    @ViewBuilder private var communityList: some View {
        if groups == nil { Text("Community directory unavailable. Check your Brain and Grid connection.") }
        if groups?.isEmpty == true { Text("This Grid has no active communities.") }
        if !result.isEmpty { Text(result).bold() }
        ForEach((groups ?? []).indices, id: \.self) { i in
            if let groups, i < groups.count {
                let group = groups[i]
                let charter = group["charter"]
                let id = group["community_id"].text
                if query.isEmpty || (group["name"].text + id).localizedCaseInsensitiveContains(query) {
                    Text(group["name"].text).font(.headline)
                    Text(group["purpose"].text)
                    Text("\(group["member_count"].text) members · \(charter["subgovernance"].text)")
                    DisclosureGroup("Community details") {
                        Text(id).textSelection(.enabled)
                        Text(charter["conduct_rules"].text)
                        Text("Exit terms · " + charter["exit_terms"].text)
                    }
                    if charter["membership"] == .string("open"), UUID(uuidString: id) != nil {
                        Button("Review free membership…") {
                            gate.pending = .init(owner: scope, community: id)
                            review = group
                        }.disabled(busy)
                    } else { Text("Only free, open communities can be joined here.").foregroundStyle(.secondary) }
                    Divider()
                }
            }
        }
    }

    private func join(_ id: String) {
        guard gate.decide(.init(owner: scope, community: id), confirmed: account.activeSession(for: app.settings.grid) == session),
              !busy else { return }
        busy = true
        result = "Joining…"
        let api = app.api
        Task {
            defer { busy = false }
            guard await account.owns(civic, session: session),
                  account.activeSession(for: app.settings.grid) == session else {
                result = "Ownership could not be verified. No request sent."
                return
            }
            let response = try? await api.joinCommunity(id: id, civic: civic, grid: grid)
            switch response?["status"].text {
            case "joined": result = "Joined the community."
            case "rejected": result = "The Grid declined the request."
            default: result = "Membership could not be confirmed."
            }
        }
    }
}
