import XCTest
@testable import NousMac

final class ChatVisualTests: XCTestCase {
    private let seed = UInt64(ProcessInfo.processInfo.environment["CHATVISUAL_SEED"] ?? "")
        ?? UInt64(Date().timeIntervalSince1970 * 1000)
    private let runs = 2_000

    private func label(_ gen: inout ChatComposeTests.Gen) -> String {
        switch gen.int(6) {
        case 0: return "x"
        case 1: return String(repeating: "한", count: 40)
        default:
            let pieces = ["a", "한", "界", "🎨", "e\u{301}", "\\", "\"", " ", "2"]
            return "A" + (0..<gen.int(25)).map { _ in gen.pick(pieces) }.joined()
        }
    }

    private func block(_ payload: String) -> String {
        "```nous-visual\n\(payload)\n```"
    }

    private func json(_ fields: [String: Any]) throws -> String {
        let data = try JSONSerialization.data(withJSONObject: fields, options: [.sortedKeys])
        return String(decoding: data, as: UTF8.self)
    }

    private func prose(_ gen: inout ChatComposeTests.Gen) -> String {
        let lead = label(&gen)
        let tail = label(&gen)
        return gen.pick([
            "",
            "  \(lead)\n\n\(tail)  ",
            "  \(lead)\n```text\n\(tail)\n```\nStill prose. ",
            "  \(lead)\n```\nFile paths: /tmp, ~/\n```\n\(tail)  ",
        ])
    }

    private func framed(_ prose: String, _ block: String) -> String {
        prose.isEmpty ? block : prose + "\n" + block
    }

    private func pad(_ payload: String, to bytes: Int) -> String {
        "{" + String(repeating: " ", count: bytes - payload.utf8.count) + payload.dropFirst()
    }

    /// P-CHATVIZ-01: A bounded, standalone visual at the end supplies the exact diagram and leaves
    /// the preceding prose in its original UTF-8 representation.
    func testValidTerminalVisualKeepsThePrecedingProse() throws {
        print("[P-CHATVIZ-01] seed=\(seed) runs=\(runs)")
        var gen = ChatComposeTests.Gen(state: seed)
        for index in 0..<runs {
            let title = label(&gen)
            let prefix = prose(&gen)
            let trailing = gen.pick(["", "\n", " \t", "\n\n \t\n"])
            let expectedVisual: ChatVisual
            let jsonPayload: String
            if index.isMultiple(of: 2) {
                let steps = (0..<(2 + gen.int(7))).map { _ in label(&gen) }
                expectedVisual = .flow(title: title, steps: steps)
                jsonPayload = try json(["kind": "flow", "title": title, "steps": steps])
            } else {
                let ring = gen.pick([0, 99, gen.int(100)])
                let sector = gen.pick([0.0, 359.999_999, Double(gen.int(2880)) / 8])
                let level = gen.pick([0, 99, gen.int(100)])
                let details = (0..<gen.int(7)).map { _ in label(&gen) }
                expectedVisual = .parcel(title: title, ring: ring, sector: sector, level: level, details: details)
                jsonPayload = try json([
                    "kind": "parcel", "title": title, "ring": ring, "sector": sector,
                    "level": level, "details": details,
                ])
            }
            let payload = index.isMultiple(of: 13) ? pad(jsonPayload, to: 8_192) : jsonPayload
            let raw = framed(prefix, block(payload)) + trailing
            let usesCRLF = index.isMultiple(of: 7)
            let reply = usesCRLF ? raw.replacingOccurrences(of: "\n", with: "\r\n") : raw
            let expectedProse = usesCRLF ? prefix.replacingOccurrences(of: "\n", with: "\r\n") : prefix
            let result = ChatVisual.parse(reply)
            guard result.visual == expectedVisual, result.prose.utf8.elementsEqual(expectedProse.utf8) else {
                return XCTFail("case \(index) changed the diagram or preceding prose (seed \(seed))")
            }
        }
    }

    /// P-CHATVIZ-02: An invalid, oversized, nonterminal or quoted visual never replaces any reply bytes.
    func testInvalidAndQuotedBlocksLeaveTheEntireReplyIntact() throws {
        print("[P-CHATVIZ-02] seed=\(seed) runs=\(runs)")
        var gen = ChatComposeTests.Gen(state: seed)
        for index in 0..<runs {
            let title = label(&gen)
            let step = label(&gen)
            let prefix = prose(&gen)
            let flow: [String: Any] = ["kind": "flow", "title": title, "steps": [step, step]]
            let parcel: [String: Any] = [
                "kind": "parcel", "title": title, "ring": gen.int(100), "sector": gen.int(360),
                "level": gen.int(100), "details": [step],
            ]
            let goodJSON = try json(flow)
            let goodBlock = block(goodJSON)
            let invalid: String
            switch index % 21 {
            case 0: invalid = title
            case 1: invalid = String(goodBlock.dropLast())
            case 2: invalid = goodBlock + "\n" + step
            case 3: invalid = "````markdown\n" + goodBlock
            case 4: invalid = "~~~text\n" + goodBlock
            case 5: invalid = "\(step) ```nous-visual\n\(goodJSON)\n```"
            case 6: invalid = block(pad(goodJSON, to: 8_193 + gen.int(50)))
            case 7: invalid = block(String(goodJSON.dropLast()))
            case 8: invalid = block(try json(replace("kind", with: step, in: flow)))
            case 9: invalid = block(try json(replace("title", with: gen.pick(["", " \u{2003}", String(repeating: "한", count: 41)]), in: flow)))
            case 10: invalid = block(try json(replace("steps", with: Array(repeating: step, count: gen.pick([0, 1, 9, 10])), in: flow)))
            case 11: invalid = block(try json(replace("steps", with: [step, gen.pick(["", "   ", String(repeating: "x", count: 121)])], in: flow)))
            case 12: invalid = block(try json(replace("ring", with: gen.pick([-1, 100, 101]), in: parcel)))
            case 13: invalid = block(try json(replace("sector", with: gen.pick([-0.001, 360, 360.001]), in: parcel)))
            case 14: invalid = block(try json(replace("level", with: gen.pick([-1, 100, 101]), in: parcel)))
            case 15: invalid = block(try json(replace("details", with: Array(repeating: step, count: 7 + gen.int(4)), in: parcel)))
            case 16: invalid = block(try json(replace("level", with: 0.5, in: parcel)))
            case 17: invalid = block(try json(replace("sector", with: step, in: parcel)))
            case 18: invalid = block(try json(replace("details", with: [step, " "], in: parcel)))
            case 19: invalid = goodBlock + " " + step
            default: invalid = "```text\n" + goodBlock
            }
            let reply = framed(prefix, invalid)
            let result = ChatVisual.parse(reply)
            guard result.visual == nil, result.prose.utf8.elementsEqual(reply.utf8) else {
                return XCTFail("case \(index) changed the fallback (seed \(seed))")
            }
        }
    }

    private func replace(_ key: String, with value: Any, in fields: [String: Any]) -> [String: Any] {
        var result = fields
        result[key] = value
        return result
    }
}
