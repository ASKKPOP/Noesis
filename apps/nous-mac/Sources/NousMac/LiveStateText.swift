import Foundation

/// What the Dashboard's live cards say about feelings and goals, read the way the Brain reads them
/// (owner, 2026-12-04: "numbers that disagree"). Pure, so it is tested on its own.
///
/// The Brain's mood (`EmotionalState.current_mood`) is the strongest emotion when one is at 0.20 or
/// more, otherwise the Nous's resting mood from its configuration — so "Mood: curious" with every
/// emotion at 0.00 means "nothing is stirred; curious is its nature", not a felt curiosity. A goal's
/// priority fades towards 0.10 while it is not advanced (`TelosManager.evolve`), so 0.10 means
/// "resting", not "unimportant".
enum LiveStateText {
    /// `current_mood`'s threshold: below it the Nous is in its resting mood.
    static let feltThreshold = 0.2
    /// `DEFAULT_PRIORITY_FLOOR`: a goal not advanced for a while rests here.
    static let priorityFloor = 0.1

    struct Feeling: Equatable {
        /// "calm — nothing stirs it" or "joy (0.45)".
        let rightNow: String
        /// The resting mood, from its configuration.
        let byNature: String
        /// Emotions worth a meter (above 0), strongest first.
        let stirred: [(name: String, level: Double)]

        static func == (a: Feeling, b: Feeling) -> Bool {
            a.rightNow == b.rightNow && a.byNature == b.byNature && a.stirred.map(\.name) == b.stirred.map(\.name) && a.stirred.map(\.level) == b.stirred.map(\.level)
        }
    }

    /// `emotions`: the state's `thymos.emotions` (name → level); `mood`: its `mood`; `baseline`:
    /// its `thymos.baseline_mood` when present.
    static func feeling(emotions: [String: Double], mood: String, baseline: String?) -> Feeling {
        let stirred = emotions.filter { $0.value > 0 }.sorted { $0.value != $1.value ? $0.value > $1.value : $0.key < $1.key }.map { (name: $0.key, level: $0.value) }
        if let top = stirred.first, top.level >= feltThreshold {
            // The Brain's mood is then the felt emotion; the resting mood is known only when given.
            return Feeling(rightNow: "\(top.name) (\(String(format: "%.2f", top.level)))", byNature: baseline ?? "", stirred: stirred)
        }
        // Nothing at 0.20 or more: the Brain's mood is the resting mood itself.
        return Feeling(rightNow: "calm — nothing stirs it", byNature: (baseline?.isEmpty == false ? baseline! : mood), stirred: stirred)
    }

    /// What a goal's priority means: "focus" for the highest goal that is not resting, "resting"
    /// at the floor, else nothing.
    static func goalNote(priority: Double, isTop: Bool) -> String? {
        if priority <= priorityFloor + 1e-9 { return "resting — not advanced lately" }
        return isTop ? "focus" : nil
    }

    /// The index of the goal to call the focus: the highest priority above the floor (the first of
    /// equals), or none when every goal rests.
    static func focus(_ priorities: [Double]) -> Int? {
        var best: Int?
        for (i, p) in priorities.enumerated() where p > priorityFloor + 1e-9 {
            if best == nil || p > priorities[best!] { best = i }
        }
        return best
    }
}
