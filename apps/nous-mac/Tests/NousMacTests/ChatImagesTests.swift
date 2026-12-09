import AppKit
import XCTest
@testable import NousMac

/// P-CHATIMG-04, P-CHATIMG-05 (D-APP-17, 2026-12-09): the size an image is made, how many images a
/// message takes, the request the app sends, and when a paste is an image. Generated input: CHATIMG_SEED / CHATIMG_RUNS (default 2000); the
/// seed is printed.
final class ChatImagesTests: XCTestCase {
    struct Gen: RandomNumberGenerator { // SplitMix64
        var state: UInt64
        mutating func next() -> UInt64 { state &+= 0x9E3779B97F4A7C15; var z = state; z = (z ^ (z >> 30)) &* 0xBF58476D1CE4E5B9; z = (z ^ (z >> 27)) &* 0x94D049BB133111EB; return z ^ (z >> 31) }
        mutating func int(_ n: Int) -> Int { Int(next() % UInt64(max(n, 1))) }
        mutating func side() -> Int {
            switch int(10) {
            case 0: return int(5) - 2                 // 0 and negatives
            case 1: return 1 + int(3)
            case 2: return 1566 + int(5)              // around the limit
            case 3: return 1 + int(1 << 40)           // huge
            default: return 1 + int(9000)
            }
        }
    }
    let seed = UInt64(ProcessInfo.processInfo.environment["CHATIMG_SEED"] ?? "") ?? UInt64(Date().timeIntervalSince1970 * 1000)
    let runs = Int(ProcessInfo.processInfo.environment["CHATIMG_RUNS"] ?? "") ?? 2000

    /// P-CHATIMG-04: neither edge is longer than the limit or than the image's own; an image that fits
    /// is unchanged; one that does not has its long edge at the limit and its short edge the same
    /// share of it, rounded down (at least 1).
    func testP04SizeFitsAndKeepsShape() {
        print("[P-CHATIMG-04 size] seed=\(seed) runs=\(runs)")
        var g = Gen(state: seed)
        for _ in 0..<runs {
            let w = g.side(), h = g.side()
            let limit = g.int(6) == 0 ? g.int(4) - 1 : [ChatImages.longEdge, ChatImages.thumbEdge, 1 + g.int(4000)][g.int(3)]
            let got = ChatImages.fit(width: w, height: h, limit: limit)
            let (cw, ch, cap) = (max(w, 1), max(h, 1), max(limit, 1))
            XCTAssertTrue(got.width >= 1 && got.height >= 1, "\(w)x\(h)")
            XCTAssertTrue(got.width <= cap && got.height <= cap, "\(w)x\(h) → \(got)")
            XCTAssertTrue(got.width <= cw && got.height <= ch, "made larger: \(w)x\(h) → \(got)")
            if cw <= cap && ch <= cap {
                XCTAssertTrue(got == (cw, ch), "changed an image that fits: \(w)x\(h) → \(got)")
                continue
            }
            XCTAssertEqual(max(got.width, got.height), cap)
            let (long, short, gotShort) = cw >= ch ? (cw, ch, got.height) : (ch, cw, got.width)
            // gotShort = floor(short × cap ÷ long), at least 1 — checked without overflow, in 128 bits
            let exact = short.multipliedFullWidth(by: cap)
            let floor = long.dividingFullWidth(exact).quotient
            XCTAssertEqual(gotShort, max(1, floor), "\(w)x\(h) limit \(limit) → \(got)")
        }
    }

    /// P-CHATIMG-04: a message never holds more than four images, and takes as many of the new ones as fit.
    func testP04RoomForImages() {
        print("[P-CHATIMG-04 room] seed=\(seed) runs=\(runs)")
        var g = Gen(state: seed)
        for _ in 0..<runs {
            let have = g.int(8) - 1, adding = g.int(12) - 2
            let take = ChatImages.room(have: have, adding: adding)
            XCTAssertGreaterThanOrEqual(take, 0)
            XCTAssertLessThanOrEqual(take, max(adding, 0))
            XCTAssertLessThanOrEqual(max(have, 0) + take, max(ChatImages.max, max(have, 0)))
            if max(have, 0) + max(adding, 0) <= ChatImages.max { XCTAssertEqual(take, max(adding, 0)) }
            else if have < ChatImages.max { XCTAssertEqual(max(have, 0) + take, ChatImages.max) }
            else { XCTAssertEqual(take, 0) }
        }
    }

    /// P-CHATIMG-04: the request holds the text and history as given; with no image it has no `images`
    /// field and goes to the plain route; with images it holds at most four, in order, each `image/jpeg`
    /// with base64 that reads back to the same bytes, and goes to the route with `?images=1`.
    func testP04RequestCarriesTheImages() throws {
        print("[P-CHATIMG-04 request] seed=\(seed) runs=\(runs)")
        var g = Gen(state: seed)
        let words = ["hi", "", "look at this", "한글", "a \"quoted\" line\n", "é"]
        for _ in 0..<runs {
            let text = words[g.int(words.count)]
            let history = (0..<g.int(4)).map { _ in (human: g.int(2) == 0, text: words[g.int(words.count)]) }
            let images = (0..<g.int(7)).map { _ in Data((0..<g.int(40)).map { _ in UInt8(g.int(256)) }) }
            let stream = g.int(2) == 0
            let path = ChatImages.path(stream: stream, images: images.count)
            XCTAssertEqual(path, (stream ? "/local/chat/stream" : "/local/chat") + (images.isEmpty ? "" : "?images=1"))
            let body = try JSONSerialization.jsonObject(with: ChatImages.body(text: text, history: history, images: images)) as! [String: Any]
            XCTAssertEqual(body["text"] as? String, text)
            let turns = body["history"] as! [[String: String]]
            XCTAssertEqual(turns.map { $0["role"]! }, history.map { $0.human ? "human" : "nous" })
            XCTAssertEqual(turns.map { $0["text"]! }, history.map(\.text))
            guard !images.isEmpty else {
                XCTAssertEqual(Set(body.keys), ["text", "history"])
                continue
            }
            XCTAssertEqual(Set(body.keys), ["text", "history", "images"])
            let sent = body["images"] as! [[String: String]]
            XCTAssertEqual(sent.count, min(images.count, ChatImages.max))
            for (s, image) in zip(sent, images) {
                XCTAssertEqual(s["media_type"], "image/jpeg")
                XCTAssertEqual(Data(base64Encoded: s["data"]!), image)
                XCTAssertEqual(Set(s.keys), ["media_type", "data"])
            }
        }
    }

    /// P-CHATIMG-05: a paste attaches images exactly when the clipboard holds picture files, or picture
    /// data with no words beside it other than one web address; otherwise it is a text paste.
    func testP05PasteIsImagesOnlyForPictures() {
        print("[P-CHATIMG-05] seed=\(seed) runs=\(runs)")
        var g = Gen(state: seed)
        let texts: [[String]] = [["", " ", "\n", " \t\n "], ["https://e.com/a.png", " http://x.kr/사진.jpg\n", "HTTPS://A.B"],
                                 ["cat.png", "a b", "12\t34\n56\t78", "see https://e.com", "https://", "file:///a.png", "한글"]]
        var (images, pasted) = (0, 0)
        for _ in 0..<runs {
            let files = g.int(3) == 0 ? 1 + g.int(5) : 0, picture = g.int(2) == 0
            let kind = g.int(4)   // 0: no text; 1: blank; 2: one web address; 3: other words
            let text: String? = kind == 0 ? nil : texts[kind - 1][g.int(texts[kind - 1].count)]
            let got = ChatImages.pasteIsImages(files: files, picture: picture, text: text)
            XCTAssertEqual(got, files > 0 || (picture && kind != 3), "files \(files) picture \(picture) text \(String(describing: text))")
            if got { images += 1 } else { pasted += 1 }
        }
        XCTAssertTrue(images > runs / 10 && pasted > runs / 10, "images \(images), text \(pasted)")
    }

    /// A real picture: a 3000 × 1000 PNG with a see-through corner becomes a 1568 × 522 JPEG and a 320 × 106 small copy.
    func testARealPictureIsMadeASmallJPEG() throws {
        let rep = try XCTUnwrap(NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: 3000, pixelsHigh: 1000, bitsPerSample: 8, samplesPerPixel: 4,
                                                 hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0))
        let png = try XCTUnwrap(rep.representation(using: .png, properties: [:]))
        let image = try XCTUnwrap(ChatImages.attach(png))
        XCTAssertEqual(Array(image.jpeg.prefix(3)), [0xFF, 0xD8, 0xFF])
        let full = try XCTUnwrap(NSBitmapImageRep(data: image.jpeg)), thumb = try XCTUnwrap(NSBitmapImageRep(data: image.thumb))
        XCTAssertEqual([full.pixelsWide, full.pixelsHigh], [1568, 522])
        XCTAssertEqual([thumb.pixelsWide, thumb.pixelsHigh], [320, 106])
        XCTAssertLessThanOrEqual(image.jpeg.count, ChatImages.maxBytes)
        XCTAssertNil(ChatImages.attach(Data("not a picture".utf8)))
        XCTAssertNil(ChatImages.attach(Data()))
    }

    func testSavedChatsStillLoad() throws {
        let old = #"[{"id":"7E0C6E0B-0F0B-4F0B-8B0B-0B0B0B0B0B0B","role":"human","text":"hi","date":0}]"#
        XCTAssertNil(try JSONDecoder().decode([ChatMessage].self, from: Data(old.utf8))[0].images)
        let m = ChatMessage(role: .human, text: "look", images: [Data([1, 2, 3])])
        XCTAssertEqual(try JSONDecoder().decode(ChatMessage.self, from: JSONEncoder().encode(m)).images, [Data([1, 2, 3])])
    }
}
