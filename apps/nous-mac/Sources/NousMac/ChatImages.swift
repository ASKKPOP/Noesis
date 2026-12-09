import AppKit
import Foundation

/// Images in the chat (D-APP-17, 2026-12-09): the owner attaches up to four images to a message; the
/// app makes each a JPEG no longer than 1,568 points on its long edge and sends them with the message
/// to the Brain on this Mac, which hands them to the model that answers.
///
/// The pure part lives here (P-CHATIMG-04, P-CHATIMG-05): the size an image is made, how many more
/// images a message takes, the request the app sends, and when a paste is an image. Reading and drawing the picture is AppKit's.
enum ChatImages {
    /// The most images one message carries (the Brain's `IMAGES_MAX`).
    static let max = 4
    /// The longest edge sent, in pixels: larger images are made smaller, keeping their shape.
    static let longEdge = 1568
    /// The longest edge of the small copy kept with the conversation.
    static let thumbEdge = 320
    /// The largest image the Brain takes, in bytes (the Brain's `IMAGE_MAX_BYTES`).
    static let maxBytes = 5 * 1024 * 1024
    /// What is sent when images go with no words.
    static func wordless(_ count: Int) -> String { count == 1 ? "Here is an image." : "Here are \(count) images." }

    /// The size a `width` × `height` image is made so neither edge is longer than `limit`: unchanged
    /// when it already fits, else the long edge is `limit` and the short edge keeps the shape
    /// (rounded down, at least 1). Never larger than the image. A side below 1 counts as 1.
    static func fit(width: Int, height: Int, limit: Int) -> (width: Int, height: Int) {
        let w = Swift.max(width, 1), h = Swift.max(height, 1), cap = Swift.max(limit, 1)
        if w <= cap && h <= cap { return (w, h) }
        if w >= h {
            let (scaled, over) = h.multipliedReportingOverflow(by: cap)
            return (cap, Swift.max(1, over ? Int(Double(h) * Double(cap) / Double(w)) : scaled / w))
        }
        let (scaled, over) = w.multipliedReportingOverflow(by: cap)
        return (Swift.max(1, over ? Int(Double(w) * Double(cap) / Double(h)) : scaled / h), cap)
    }

    /// How many of `adding` more images a message that holds `have` takes: up to `max` in all.
    static func room(have: Int, adding: Int) -> Int {
        Swift.max(0, Swift.min(adding, max - Swift.max(have, 0)))
    }

    /// Whether Paste (Edit ▸ Paste or ⌘V) attaches images rather than pasting text (P-CHATIMG-05): yes when the clipboard holds
    /// picture files, or picture data with no words beside it (none, blank, or only the picture's web
    /// address, as a browser's "Copy Image" leaves). Words with a picture of them (a spreadsheet's
    /// cells) and a copied file that is not a picture (its icon is a picture) are pasted as text.
    static func pasteIsImages(files: Int, picture: Bool, text: String?) -> Bool {
        if files > 0 { return true }
        guard picture else { return false }
        let words = (text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        return words.isEmpty || ChatCompose.isWebAddress(words)
    }

    /// The Brain's route for a chat message: with images it is asked to read a larger body.
    static func path(stream: Bool, images: Int) -> String {
        (stream ? "/local/chat/stream" : "/local/chat") + (images > 0 ? "?images=1" : "")
    }

    /// The request body: `text` and `history` as before, and `images` (JPEGs as base64) only when
    /// there are any, so a message without images is sent exactly as it always was.
    static func body(text: String, history: [(human: Bool, text: String)], images: [Data]) throws -> Data {
        struct Turn: Encodable { let role: String; let text: String }
        struct Picture: Encodable { let media_type: String; let data: String }
        struct Body: Encodable { let text: String; let history: [Turn]; let images: [Picture]? }
        let pictures = images.prefix(max).map { Picture(media_type: "image/jpeg", data: $0.base64EncodedString()) }
        return try JSONEncoder().encode(Body(text: text, history: history.map { Turn(role: $0.human ? "human" : "nous", text: $0.text) },
                                             images: pictures.isEmpty ? nil : Array(pictures)))
    }

    /// One image ready to send: the JPEG for the model and a small copy to show.
    struct Attached: Identifiable, Equatable {
        let id = UUID()
        let jpeg: Data
        let thumb: Data
    }

    /// `data` (any picture macOS reads) as a JPEG that fits `edge`; nil when it is not a picture.
    static func jpeg(_ data: Data, edge: Int, quality: Double) -> Data? {
        guard let source = NSBitmapImageRep(data: data), source.pixelsWide > 0, source.pixelsHigh > 0 else { return nil }
        let size = fit(width: source.pixelsWide, height: source.pixelsHigh, limit: edge)
        guard let canvas = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: size.width, pixelsHigh: size.height, bitsPerSample: 8,
                                            samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0),
              let context = NSGraphicsContext(bitmapImageRep: canvas) else { return nil }
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = context
        context.imageInterpolation = .high
        // JPEG has no see-through parts: they are drawn on white.
        NSColor.white.setFill()
        NSRect(x: 0, y: 0, width: size.width, height: size.height).fill()
        source.draw(in: NSRect(x: 0, y: 0, width: size.width, height: size.height))
        NSGraphicsContext.restoreGraphicsState()
        return canvas.representation(using: .jpeg, properties: [.compressionFactor: quality])
    }

    /// A picture file's bytes made ready to send; nil when it is not a picture or cannot be made small enough.
    static func attach(_ data: Data) -> Attached? {
        for quality in [0.85, 0.6, 0.4] {
            guard let full = jpeg(data, edge: longEdge, quality: quality) else { return nil }
            if full.count <= maxBytes, let thumb = jpeg(data, edge: thumbEdge, quality: 0.7) {
                return Attached(jpeg: full, thumb: thumb)
            }
        }
        return nil
    }
}
