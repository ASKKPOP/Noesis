// P-PULSE-05. Permission is ephemeral and belongs to one room in one sign-in.
struct RoomSharing {
    private(set) var room: String?
    private var owner: MyNousService.Session?

    static func valid(_ room: String) -> Bool {
        (1...64).contains(room.utf8.count) && room.utf8.allSatisfy {
            (65...90).contains($0) || (97...122).contains($0) || (48...57).contains($0) || $0 == 45 || $0 == 95
        }
    }

    mutating func start(room: String, session: MyNousService.Session) {
        guard Self.valid(room) else { stop(); return }
        self.room = room
        owner = session
    }

    mutating func reconcile(room: String?, session: MyNousService.Session?) {
        if self.room != room || owner != session { stop() }
    }

    mutating func stop() {
        room = nil
        owner = nil
    }
}
