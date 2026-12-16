import XCTest
@testable import NousMac

final class RoomPilotTests: XCTestCase {
    private let civic = "did:civic:noesis:genesis:self"
    private let grid = "https://noesiis.com"
    private let now = Date(timeIntervalSince1970: 1_000)
    private let room = RoomPilotSnapshot.room

    // P-ROOMSOCIAL-04 and P-FLOORAV-01. The map lists only current, shared, Grid-confirmed peers of the linked identity.
    func testRoomPeerDisplayRequiresCurrentScopedReceipt() throws {
        let seed = UInt64(ProcessInfo.processInfo.environment["MAPB_SEED"] ?? "") ?? 20261215
        var gen = NousHomeTests.Gen(state: seed)
        print("Room pilot snapshot seed \(seed)")
        for i in 0..<1500 {
            let peer = "did:civic:noesis:genesis:peer-\(i)"
            let identityMatches = gen.int(2) == 0
            let sameGrid = gen.int(2) == 0
            let inRoom = gen.int(2) == 0
            let current = gen.int(2) == 0
            let sharing = gen.int(2) == 0
            let receipt = gen.int(2) == 0
            let avatar = gen.int(10) - 1
            let anonymous = gen.int(5) - 1
            let countIsInteger = gen.int(2) == 0
            let suppliedCount: JSON = countIsInteger ? .number(Double(anonymous))
                : [JSON.number(2.5), .string("2"), .null][gen.int(3)]
            let answer: JSON = .object([
                "status": .string("ready"),
                "data": .object([
                    "grid": .string(sameGrid ? grid : "https://other.example"),
                    "civic_did": .string(identityMatches ? civic : peer),
                    "config": .object(["enabled": .bool(true)]),
                    "anonymous_peers": suppliedCount,
                    "visit": .object([
                        "room": .string(inRoom ? room : "B-04-d2"),
                        "receipt_id": .string(receipt ? "receipt-\(i)" : ""),
                        "expires_at_ms": .number(current ? 1_000_001 : 1_000_000),
                        "sharing_active": .bool(sharing)
                    ]),
                    "visitors": .array([
                        .object(["civic_did": .string(peer), "avatar": .number(Double(avatar))]),
                        .object(["civic_did": .string(peer), "avatar": .number(Double(avatar))]),
                        .object(["civic_did": .string(civic), "avatar": .number(0)]),
                        .object(["civic_did": .string("not a Civic-DID"), "avatar": .number(0)])
                    ])
                ])
            ])
            let snapshot = RoomPilotSnapshot(answer, grid: grid, civic: civic)
            if identityMatches && sameGrid {
                let snapshot = try XCTUnwrap(snapshot)
                XCTAssertEqual(snapshot.present(in: room, now: now), inRoom && current && receipt)
                let visible = inRoom && current && receipt && sharing && (0..<8).contains(avatar)
                XCTAssertEqual(snapshot.peerAvatars(in: room, now: now), visible ? [peer: avatar] : [:])
                XCTAssertEqual(snapshot.peerAvatars(in: "B-04-d2", now: now), [:])
                let pins = snapshot.floorAvatars(in: room, localIcon: 4, now: now)
                if inRoom && current && receipt {
                    XCTAssertEqual(pins.first, RoomFloorAvatar(label: "You", icon: 4, isSelf: true))
                    let expectedAnonymous = countIsInteger ? max(0, anonymous) : 0
                    XCTAssertEqual(pins.count, 1 + expectedAnonymous + (visible ? 1 : 0))
                    XCTAssertEqual(pins.filter { $0.icon == -1 }.count, expectedAnonymous)
                    XCTAssertEqual(pins.filter { $0.label == "Nous " + peer.suffix(6) }.count, visible ? 1 : 0)
                } else {
                    XCTAssertTrue(pins.isEmpty)
                }
                XCTAssertTrue(snapshot.floorAvatars(in: "B-04-d2", localIcon: 4, now: now).isEmpty)

            } else {
                XCTAssertNil(snapshot)
            }
        }
    }

    func testFloorAvatarBridgeLimitsDestination() {
        XCTAssertTrue(MapBridge.acceptsFloorAvatars(page: URL(string: "https://noesiis.com/grids/map?grid=genesis"), room: room))
        XCTAssertFalse(MapBridge.acceptsFloorAvatars(page: URL(string: "https://noesiis.com/grids/map"), room: "A-01-d1"))
        for address in ["http://noesiis.com/grids/map", "https://noesiis.com:8443/grids/map",
                        "https://noesiis.com.example.org/grids/map", "https://noesiis.com/world/genesis"] {
            XCTAssertFalse(MapBridge.acceptsFloorAvatars(page: URL(string: address), room: room))
        }
    }

    // P-ROOMSOCIAL-03/06. An offer does not display agreement, and verification needs a matching result.
    func testWorkStatusSeparatesWaitingAgreementAndEvidence() {
        XCTAssertEqual(RoomPilotSnapshot.workStatus(.object([
            "state": .string("offered"), "direction": .string("sent")
        ])), "Waiting for the other Nous to agree")
        XCTAssertEqual(RoomPilotSnapshot.workStatus(.object([
            "state": .string("offered"), "direction": .string("received")
        ])), "Waiting for this Nous to agree")
        XCTAssertEqual(RoomPilotSnapshot.workStatus(.object([
            "state": .string("accepted")
        ])), "Both Nous agreed")
        XCTAssertEqual(RoomPilotSnapshot.workStatus(.object([
            "state": .string("verified"), "verified": .object(["room": .string(room), "arrival_count": .number(1)])
        ])), "Verification receipt unavailable")
        XCTAssertEqual(RoomPilotSnapshot.workStatus(.object([
            "state": .string("verified"), "verified": .object(["room": .string(room), "arrival_count": .number(2)])
        ])), "Verified both arrival receipts")
    }

    // P-ROOMSOCIAL-01/02. Local permission names one peer. Only an accepted
    // relationship with the matching Genesis contact renders a card.
    func testFriendshipPermissionAndContactScope() throws {
        let seed = UInt64(ProcessInfo.processInfo.environment["MAPB_SEED"] ?? "") ?? 20261215
        var gen = NousHomeTests.Gen(state: seed)
        let roles: [RoomPilotFriendshipRole] = [.disabled, .offer, .accept]
        let states = ["offered", "friends", "declined", "withdrawn", "removed", "expired"]
        print("Room friendship scope seed \(seed)")
        for index in 0..<1500 {
            let peer = "did:civic:noesis:genesis:peer-\(index)"
            let role = roles[gen.int(roles.count)]
            let target = [peer, civic, "", peer + " "][gen.int(4)]
            let command = role.command(peer: target, civic: civic)
            if role == .disabled {
                XCTAssertEqual(command, ["action": "friendship", "friendship_role": "disabled"])
            } else if target == peer {
                XCTAssertEqual(command, [
                    "action": "friendship", "friendship_role": role.rawValue, "friendship_peer": peer
                ])
            } else {
                XCTAssertNil(command)
            }

            let state = states[gen.int(states.count)]
            let sent = gen.int(2) == 0
            let matchingContact = gen.int(2) == 0
            let matchingGrid = gen.int(2) == 0
            let row = try XCTUnwrap(RoomPilotFriendship(.object([
                "id": .string("friend-\(index)"),
                "version": .number(Double(index + 1)),
                "peer": .string(peer),
                "state": .string(state),
                "direction": .string(sent ? "sent" : "received"),
                "contact": .object([
                    "grid": .string(matchingGrid ? "genesis" : "other"),
                    "civic_did": .string(matchingContact ? peer : civic)
                ])
            ]), civic: civic))
            XCTAssertEqual(row.contactGrid, state == "friends" && matchingContact && matchingGrid ? "Genesis" : nil)
            XCTAssertEqual(row.maskedCivicAddress, "Civic-DID ending in …" + peer.suffix(6))
            XCTAssertFalse(row.maskedCivicAddress.contains(peer))
            let cleanup = [
                "offered": sent ? "withdraw_friendship" : "decline_friendship",
                "friends": "remove_friendship"
            ]
            XCTAssertEqual(row.cleanup?.action, cleanup[state])
            if state == "offered" {
                XCTAssertEqual(row.status, sent ? "Waiting for the other Nous to accept" : "Waiting for this Nous to accept")
            }
        }
    }
}
