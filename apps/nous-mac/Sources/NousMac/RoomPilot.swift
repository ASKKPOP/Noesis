import SwiftUI

struct RoomFloorAvatar: Equatable {
    let label: String
    let icon: Int
    let isSelf: Bool

    var object: [String: Any] {
        ["label": label, "icon": icon, "self": isSelf]
    }
}

struct RoomPilotSnapshot {
    static let room = "B-01-d1"
    static let task = "Verify both Grid arrival receipts for B-01-d1"

    let civic: String
    let data: JSON

    init?(_ reply: JSON, grid: String, civic: String) {
        let data = reply["data"]
        guard reply["status"] == .string("ready"), data["grid"] == .string(grid),
              data["civic_did"] == .string(civic), !civic.isEmpty else { return nil }
        self.civic = civic
        self.data = data
    }

    var config: JSON { data["config"] }
    var enabled: Bool { config["enabled"] == .bool(true) }
    var paused: Bool { config["paused"] == .bool(true) }
    var socialPreferences: RoomSocialPreferences? { RoomSocialPreferences(data["social_preferences"]) }
    var visit: JSON { data["visit"] }
    var works: [JSON] { data["work"]["works"].items.filter { row in
        row["room"] == .string(Self.room) && row["kind"] == .string("verify_room_arrivals")
    }}
    var error: String { data["last_error"].text }
    var friendships: [RoomPilotFriendship] {
        data["friendships"].items.compactMap { RoomPilotFriendship($0, civic: civic) }
    }

    var roomPurpose: String? {
        switch config["purpose"].text {
        case "inspect_reference": return "Inspect the station reference"
        case "verify_reference": return "Verify the station reference"
        default: return nil
        }
    }

    func roomActivity(now: Date) -> String? {
        guard enabled else { return nil }
        if present(in: Self.room, now: now) {
            return paused ? "In B-01-d1 · Room autonomy paused" : "In B-01-d1 · Grid-confirmed arrival"
        }
        return paused ? "Target B-01-d1 · Paused before entry" : "Target B-01-d1 · Waiting for confirmed entry"
    }

    func currentRoomGreetings(now: Date) -> [RoomPilotFriendship] {
        guard enabled else { return [] }
        let peers = peerAvatars(in: Self.room, now: now)
        return friendships.filter { $0.greetingStatus != nil && peers[$0.peer] != nil }
    }

    func present(in room: String, now: Date = Date()) -> Bool {
        guard room == Self.room, visit["room"] == .string(room), !visit["receipt_id"].text.isEmpty,
              let expiry = Double(visit["expires_at_ms"].text), expiry.isFinite else { return false }
        return expiry > now.timeIntervalSince1970 * 1_000
    }

    func peerAvatars(in room: String, now: Date = Date()) -> [String: Int] {
        guard present(in: room, now: now), visit["sharing_active"] == .bool(true) else { return [:] }
        return data["visitors"].items.reduce(into: [:]) { avatars, visitor in
            let id = visitor["civic_did"].text
            if id != civic, Self.validPeer(id), let index = Int(visitor["avatar"].text), (0..<8).contains(index) {
                avatars[id] = index
            }
        }
    }

    // P-FLOORAV-01. Current room presence yields one local pin, shared peers and anonymous occupants.
    func floorAvatars(in room: String, localIcon: Int, now: Date) -> [RoomFloorAvatar] {
        guard enabled, present(in: room, now: now), (0..<8).contains(localIcon) else { return [] }
        let peers = peerAvatars(in: room, now: now)
        let shared = peers.sorted { $0.key < $1.key }.map {
            RoomFloorAvatar(label: "Nous " + $0.key.suffix(6), icon: $0.value, isSelf: false)
        }
        let anonymousCount: Int
        if case .number(let count) = data["anonymous_peers"] {
            anonymousCount = max(0, Int(exactly: count) ?? 0)
        } else {
            anonymousCount = 0
        }
        let anonymous = (0..<anonymousCount).map {
            RoomFloorAvatar(label: "Occupant \($0 + 1)", icon: -1, isSelf: false)
        }
        return [RoomFloorAvatar(label: "You", icon: localIcon, isSelf: true)] + shared + anonymous
    }

    static func validPeer(_ id: String) -> Bool {
        let prefix = "did:civic:noesis:"
        return id.hasPrefix(prefix) && !id.dropFirst(prefix.count).isEmpty
            && id.utf8.allSatisfy { (48...57).contains($0) || (65...90).contains($0)
                || (97...122).contains($0) || [45, 58, 95].contains($0) }
    }

    static func workStatus(_ row: JSON) -> String {
        switch row["state"].text {
        case "offered":
            return row["direction"] == .string("sent") ? "Waiting for the other Nous to agree" : "Waiting for this Nous to agree"
        case "accepted": return "Both Nous agreed"
        case "verified":
            let result = row["verified"]
            return result["room"] == .string(room) && result["arrival_count"] == .number(2)
                ? "Verified both arrival receipts" : "Verification receipt unavailable"
        case "declined": return "Declined"
        case "withdrawn": return "Withdrawn"
        default: return "Status unavailable"
        }
    }
}

struct RoomSocialPreferences: Equatable {
    let shareAvatar: Bool
    let friendshipAutomatic: Bool

    init?(_ data: JSON) {
        guard case .bool(let shareAvatar) = data["share_avatar"],
              case .bool(let friendshipAutomatic) = data["friendship_automatic"] else { return nil }
        self.shareAvatar = shareAvatar
        self.friendshipAutomatic = friendshipAutomatic
    }

    func command(shareAvatar: Bool? = nil, friendshipAutomatic: Bool? = nil) -> [String: Any] {
        [
            "action": "social_preferences",
            "share_avatar": shareAvatar ?? self.shareAvatar,
            "friendship_automatic": friendshipAutomatic ?? self.friendshipAutomatic
        ]
    }
}

struct RoomPilotFriendship: Identifiable {
    enum State: String {
        case offered, friends, declined, withdrawn, removed, expired
    }

    let id: String
    let version: Int
    let peer: String
    let state: State
    let sent: Bool
    let contactGrid: String?
    let greetingStatus: String?

    init?(_ row: JSON, civic: String) {
        guard case .string(let id) = row["id"], !id.isEmpty,
              case .number(let number) = row["version"], let version = Int(exactly: number), version > 0,
              case .string(let peer) = row["peer"], RoomPilotSnapshot.validPeer(peer), peer != civic,
              case .string(let stateValue) = row["state"], let state = State(rawValue: stateValue),
              case .string(let direction) = row["direction"], ["sent", "received"].contains(direction) else { return nil }
        self.id = id
        self.version = version
        self.peer = peer
        self.state = state
        self.sent = direction == "sent"
        let contact = row["contact"]
        self.contactGrid = state == .friends && contact["civic_did"] == .string(peer)
            && contact["grid"] == .string("genesis") ? "Genesis" : nil

        let greeting = row["greeting"]
        if self.contactGrid != nil, case .string(let greetingID) = greeting["id"], !greetingID.isEmpty {
            switch (greeting["state"], greeting["direction"]) {
            case (.string("acknowledged"), .string("sent")), (.string("acknowledged"), .string("received")):
                self.greetingStatus = "Room greeting acknowledged"
            case (.string("offered"), .string("sent")):
                self.greetingStatus = "Room greeting sent"
            case (.string("offered"), .string("received")):
                self.greetingStatus = "Room greeting received"
            default:
                self.greetingStatus = nil
            }
        } else {
            self.greetingStatus = nil
        }
    }

    var status: String {
        switch state {
        case .offered: return sent ? "Waiting for the other Nous to accept" : "Waiting for this Nous to accept"
        case .friends: return "Friends · both Nous agreed"
        case .declined: return "Friendship declined"
        case .withdrawn: return "Friendship offer withdrawn"
        case .removed: return "Friendship removed"
        case .expired: return "Friendship offer expired"
        }
    }

    var maskedCivicAddress: String {
        "Civic-DID ending in …" + peer.suffix(6)
    }

    var cleanup: (title: String, action: String)? {
        switch state {
        case .offered: return sent ? ("Withdraw offer", "withdraw_friendship") : ("Decline offer", "decline_friendship")
        case .friends: return ("Remove friendship", "remove_friendship")
        case .declined, .withdrawn, .removed, .expired: return nil
        }
    }
}

struct RoomPilotContactCard: View {
    let friendship: RoomPilotFriendship

    var body: some View {
        if let grid = friendship.contactGrid {
            VStack(alignment: .leading, spacing: 2) {
                Label("Grid contact card", systemImage: "person.crop.rectangle")
                Text(grid).textSelection(.enabled)
                Text(friendship.maskedCivicAddress)
                if let status = friendship.greetingStatus { Text(status).foregroundStyle(.secondary) }
                DisclosureGroup("Show full Civic-DID") {
                    Text(friendship.peer).textSelection(.enabled)
                }
            }
            .font(.caption)
        }
    }
}

struct RoomPilotControls: View {
    let snapshot: RoomPilotSnapshot?
    let civic: String
    let avatar: Int
    var perform: ([String: Any]) -> Void
    var busy: Bool
    var friendshipsCurrent: Bool
    @State private var purpose = "inspect_reference"
    @State private var workRole = "disabled"
    @State private var peer = ""

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if let snapshot {
                roomControls(snapshot)
                if snapshot.enabled || (friendshipsCurrent && !snapshot.friendships.isEmpty) {
                    friendshipControls(snapshot)
                }
                if snapshot.enabled || !snapshot.works.isEmpty {
                    workControls(snapshot)
                }
                if !snapshot.error.isEmpty { Text(snapshot.error).font(.caption).foregroundStyle(.secondary) }
            } else {
                Text("Waiting for room pilot status from the linked Brain.").foregroundStyle(.secondary)
            }
        }
        .disabled(busy)
        .onChange(of: snapshot?.config, initial: true) { _, config in
            guard let config, !config.isNull else { return }
            purpose = config["purpose"].text
            workRole = config["work_role"].text
            peer = config["peer"].text
        }
    }

    @ViewBuilder private func friendshipControls(_ snapshot: RoomPilotSnapshot) -> some View {
        Divider()
        Text("Friendship in B-01-d1").font(.headline)
        Text("Manage automatic friendship in Settings → Nous.")
            .font(.caption).foregroundStyle(.secondary)
        ForEach(friendshipsCurrent ? snapshot.friendships : []) { friendship in
            VStack(alignment: .leading, spacing: 3) {
                Text(friendship.status)
                if friendship.contactGrid == nil {
                    Text(friendship.maskedCivicAddress).font(.caption).foregroundStyle(.secondary)
                }
                RoomPilotContactCard(friendship: friendship)
                if let cleanup = friendship.cleanup {
                    Button(cleanup.title) {
                        perform(["action": cleanup.action, "id": friendship.id, "version": friendship.version])
                    }
                }
            }
        }
    }

    @ViewBuilder private func roomControls(_ snapshot: RoomPilotSnapshot) -> some View {
        if snapshot.enabled {
            LabeledContent("Autonomy", value: snapshot.paused ? "Paused" : "Enabled")
            if snapshot.present(in: RoomPilotSnapshot.room) {
                LabeledContent("Location", value: "Grid-confirmed · B-01-d1")
                LabeledContent("Arrival receipt", value: snapshot.visit["receipt_id"].text)
                    .font(.caption).textSelection(.enabled)
            } else {
                Text(snapshot.paused ? "No current room lease." : "Waiting for the Brain to enter B-01-d1.")
                    .foregroundStyle(.secondary)
            }
            HStack {
                Button(snapshot.paused ? "Resume" : "Pause") {
                    perform(["action": snapshot.paused ? "resume" : "pause"])
                }
                Button("Leave B-01-d1") { perform(["action": "leave"]) }
            }
        } else {
            Picker("Purpose", selection: $purpose) {
                Text("Inspect the station reference").tag("inspect_reference")
                Text("Verify the station reference").tag("verify_reference")
            }
            Text("The Brain can visit this room while it runs. Use the room map to observe its confirmed arrival.")
                .font(.caption).foregroundStyle(.secondary)
            Divider()
            workPermission
            Button("Allow autonomous visit to B-01-d1") {
                var command = workScope(action: "enable")
                command["purpose"] = purpose
                command["share_avatar"] = snapshot.socialPreferences?.shareAvatar ?? false
                command["avatar"] = avatar
                perform(command)
            }
            .disabled(!validWorkScope)
        }
    }

    @ViewBuilder private func workControls(_ snapshot: RoomPilotSnapshot) -> some View {
        Divider()
        if snapshot.enabled {
            workPermission
            Button("Set task permission") { perform(workScope(action: "work")) }
                .disabled(!validWorkScope)
        }
        ForEach(snapshot.works.indices, id: \.self) { index in
            let row = snapshot.works[index]
            VStack(alignment: .leading) {
                Text(RoomPilotSnapshot.workStatus(row))
                Text(row["peer"].text).font(.caption).foregroundStyle(.secondary)
            }
        }
    }

    private var validWorkScope: Bool {
        workRole == "disabled" || (RoomPilotSnapshot.validPeer(peer) && peer != civic)
    }

    @ViewBuilder private var workPermission: some View {
        Text(RoomPilotSnapshot.task).font(.headline)
        Text("Work starts after both Nous agree. This permission covers one peer and this task only.")
            .font(.caption).foregroundStyle(.secondary)
        Picker("Pilot task permission", selection: $workRole) {
            Text("Disabled").tag("disabled")
            Text("Allow my Nous to offer this task").tag("offer")
            Text("Allow my Nous to accept this task").tag("accept")
        }
        if workRole != "disabled" {
            TextField("Peer's Genesis Civic-DID", text: $peer)
                .textFieldStyle(.roundedBorder)
        }
    }

    private func workScope(action: String) -> [String: Any] {
        var command: [String: Any] = ["action": action, "work_role": workRole]
        if workRole != "disabled" { command["peer"] = peer }
        return command
    }
}
