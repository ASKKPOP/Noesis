import Foundation

/// The word Chat shows while the Nous works on a reply (owner 2026-12-06), in place of a plain
/// "is working…": one of `all`, changing every `interval` seconds. Each turn walks the list in its
/// own shuffled order, so two words in a row are never the same and every word comes once before
/// any comes again (P-CHATWORD-01, P-CHATWORD-02).
enum WorkingWords {
    static let interval: TimeInterval = 3

    static let all: [String] = [
        "Accomplishing", "Actioning", "Actualizing", "Baking", "Booping", "Brewing", "Calculating", "Cerebrating",
        "Channelling", "Churning", "Clauding", "Coalescing", "Cogitating", "Combobulating", "Computing",
        "Concocting", "Conjuring", "Considering", "Contemplating", "Cooking", "Crafting", "Creating", "Crunching",
        "Deciphering", "Deliberating", "Determining", "Discombobulating", "Divining", "Doing", "Elucidating",
        "Enchanting", "Envisioning", "Finagling", "Flibbertigibbeting", "Forging", "Forming", "Frolicking",
        "Generating", "Germinating", "Hatching", "Herding", "Honking", "Hustling", "Ideating", "Imagining",
        "Incubating", "Inferring", "Jiving", "Manifesting", "Marinating", "Meandering", "Moseying", "Mulling",
        "Musing", "Mustering", "Noodling", "Percolating", "Perusing", "Philosophising", "Pondering", "Pontificating",
        "Processing", "Puttering", "Puzzling", "Reticulating", "Ruminating", "Scheming", "Schlepping", "Shimmying",
        "Shucking", "Simmering", "Smooshing", "Spelunking", "Spinning", "Stewing", "Sussing", "Synthesizing",
        "Thinking", "Tinkering", "Transmuting", "Unfurling", "Unravelling", "Vibing", "Wandering", "Whirring",
        "Wibbling", "Wizarding", "Working", "Wrangling"
    ]

    /// A turn's order: every word of `all` once, shuffled.
    static func order<G: RandomNumberGenerator>(using g: inout G) -> [String] {
        all.shuffled(using: &g)
    }

    /// The word shown `tick` intervals into the turn (a negative tick reads as the first).
    static func word(_ order: [String], tick: Int) -> String {
        order[max(tick, 0) % order.count]
    }
}
