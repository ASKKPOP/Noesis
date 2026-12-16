import SwiftUI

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
    var sharesOnArrival: Bool { config["share_avatar"] == .bool(true) }
    var visit: JSON { data["visit"] }
    var works: [JSON] { data["work"]["works"].items.filter { row in
        row["room"] == .string(Self.room) && row["kind"] == .string("verify_room_arrivals")
    }}
    var error: String { data["last_error"].text }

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

struct RoomPilotControls: View {
    let snapshot: RoomPilotSnapshot?
    let civic: String
    let avatar: Int
    var perform: ([String: Any]) -> Void
    var busy: Bool
    @State private var purpose = "inspect_reference"
    @State private var shareAvatar = false
    @State private var workRole = "disabled"
    @State private var peer = ""

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if let snapshot {
                roomControls(snapshot)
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
            shareAvatar = config["share_avatar"] == .bool(true)
            workRole = config["work_role"].text
            peer = config["peer"].text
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
                Button(snapshot.sharesOnArrival ? "Stop sharing" : "Share avatar") {
                    perform(["action": "sharing", "share_avatar": !snapshot.sharesOnArrival, "avatar": avatar])
                }
                Button("Leave B-01-d1") { perform(["action": "leave"]) }
            }
        } else {
            Picker("Purpose", selection: $purpose) {
                Text("Inspect the station reference").tag("inspect_reference")
                Text("Verify the station reference").tag("verify_reference")
            }
            Toggle("Share my avatar when Genesis confirms arrival", isOn: $shareAvatar)
            Text("The Brain can visit this room while it runs. Use the room map to observe its confirmed arrival.")
                .font(.caption).foregroundStyle(.secondary)
            Divider()
            workPermission
            Button("Allow autonomous visit to B-01-d1") {
                var command = workScope(action: "enable")
                command["purpose"] = purpose
                command["share_avatar"] = shareAvatar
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
