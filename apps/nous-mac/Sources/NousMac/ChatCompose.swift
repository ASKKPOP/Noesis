import Foundation

/// The chat's opening line, and links in the chat (D-APP-16, 2026-12-08).
///
/// The pure part lives here (P-CHATHOME-01, P-CHATLINK-01, -02): the greeting word for the hour, the
/// address the "Add a link" box accepts, the draft with it added, and a message's text with its web
/// addresses made clickable. A link is plain text in the message: the Nous opens it with its own
/// `web_fetch` tool when it chooses to.
enum ChatCompose {
    /// The greeting word for an hour of the day: Morning 5-11, Afternoon 12-17, Evening otherwise.
    static func greeting(hour: Int) -> String {
        if (5..<12).contains(hour) { return "Morning" }
        if (12..<18).contains(hour) { return "Afternoon" }
        return "Evening"
    }

    /// The longest address the box accepts, in characters.
    static let linkMax = 2000

    /// The web address in `raw`, or nil when it is not one. Spaces around it are dropped and
    /// `https://` is put in front of an address written without `http://` or `https://`. What is
    /// accepted starts with one of the two, then a host with at least one character, and holds no
    /// space, line break or control character.
    static func link(_ raw: String) -> String? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }
        let lower = trimmed.lowercased()
        let address = lower.hasPrefix("http://") || lower.hasPrefix("https://") ? trimmed : "https://" + trimmed
        guard address.count <= linkMax, isWebAddress(address) else { return nil }
        return address
    }

    /// `http://` or `https://` (any case), then a host character that is not `/`, `?` or `#`, and
    /// no whitespace or control character anywhere.
    static func isWebAddress(_ s: String) -> Bool {
        let lower = s.lowercased()
        let scheme = lower.hasPrefix("https://") ? 8 : (lower.hasPrefix("http://") ? 7 : 0)
        guard scheme > 0, s.count > scheme else { return false }
        let first = s[s.index(s.startIndex, offsetBy: scheme)]
        guard first != "/", first != "?", first != "#" else { return false }
        return !s.unicodeScalars.contains { $0.properties.isWhitespace || $0.value < 0x20 || $0.value == 0x7F }
    }

    /// The draft with a link added: after a space when the draft has words that do not end in one.
    static func appended(_ draft: String, link: String) -> String {
        ChatVoice.appended(draft, link)
    }

    /// One stretch of a message a detector says is a link: where it is (UTF-16 offsets) and where it goes.
    struct Found: Equatable {
        let start: Int
        let length: Int
        let address: String
    }

    /// `text` as the chat shows it: the same characters, with each found stretch that lies inside the
    /// text and goes to a web address (`isWebAddress`) made a link. Anything else found is left plain.
    static func linked(_ text: String, found: [Found]) -> AttributedString {
        var shown = AttributedString(text)
        let utf16 = text.utf16
        for f in found {
            guard f.start >= 0, f.length > 0, f.start <= utf16.count - f.length, isWebAddress(f.address),
                  let url = URL(string: f.address),
                  let from = utf16.index(utf16.startIndex, offsetBy: f.start, limitedBy: utf16.endIndex),
                  let to = utf16.index(from, offsetBy: f.length, limitedBy: utf16.endIndex),
                  let lower = AttributedString.Index(from, within: shown),
                  let upper = AttributedString.Index(to, within: shown) else { continue }
            shown[lower..<upper].link = url
        }
        return shown
    }

    private static let detector = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.link.rawValue)

    /// `text` with the web addresses macOS finds in it made clickable.
    static func linked(_ text: String) -> AttributedString {
        let ns = text as NSString
        let found = (detector?.matches(in: text, range: NSRange(location: 0, length: ns.length)) ?? []).compactMap { m -> Found? in
            guard let url = m.url else { return nil }
            return Found(start: m.range.location, length: m.range.length, address: url.absoluteString)
        }
        return linked(text, found: found)
    }
}
