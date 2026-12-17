import Foundation

extension AssetRight {
    // Explicit allowlist. Reference URLs and notes belong to this Mac.
    var registration: [String: String]? {
        let scalars = title.unicodeScalars
        guard let start = scalars.firstIndex(where: { !$0.properties.isWhitespace }),
              let end = scalars.lastIndex(where: { !$0.properties.isWhitespace }) else { return nil }
        let name = String(scalars[start...end])
        guard valid, (1...200).contains(name.unicodeScalars.count),
              !name.unicodeScalars.contains(where: { $0.properties.generalCategory == .control }) else { return nil }
        return ["grid_url": scope.grid, "civic_did": scope.civic, "id": id.uuidString.lowercased(),
                "kind": kind.rawValue, "title": name]
    }
}

// P-GRIDIP-03. A local draft with a reused ID must never hide a different Grid record.
enum GridRights {
    struct Row: Identifiable {
        let record: AssetRight
        let registered: Bool
        let local: Bool
        var id: String { (registered ? "grid-" : "draft-") + record.id.uuidString }
    }

    static func records(_ reply: JSON, scope: RightsScope) -> [AssetRight]? {
        guard scope.valid, reply["grid_url"] == .string(scope.grid),
              reply["civic_did"] == .string(scope.civic),
              case .array(let items) = reply["rights"] else { return nil }
        var result = [AssetRight]()
        var seen = Set<UUID>()
        for item in items {
            guard let id = UUID(uuidString: item["id"].text), seen.insert(id).inserted,
                  case .string(let title) = item["title"],
                  let kind = AssetRight.Kind(rawValue: item["kind"].text) else { return nil }
            let right = AssetRight(scope: scope, id: id, kind: kind, title: title)
            guard right.registration?["title"] == title else { return nil }
            result.append(right)
        }
        return result
    }

    static func rows(scope: RightsScope, local: [AssetRight], remote: [AssetRight]) -> [Row] {
        let drafts = local.filter { $0.scope == scope }
        var byID = Dictionary(uniqueKeysWithValues: drafts.map { ($0.id, $0) })
        var rows = remote.filter { $0.scope == scope }.map { right in
            if let draft = byID[right.id], draft.kind == right.kind,
               draft.registration?["title"]?.utf8.elementsEqual(right.title.utf8) == true {
                byID[right.id] = nil
                return Row(record: draft, registered: true, local: true)
            }
            return Row(record: right, registered: true, local: false)
        }
        rows += drafts.filter { byID[$0.id] != nil }.map { Row(record: $0, registered: false, local: true) }
        return rows
    }
}
