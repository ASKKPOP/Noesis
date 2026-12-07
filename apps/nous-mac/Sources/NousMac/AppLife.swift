/// What the app does for its whole life, whatever its window does (P-BGRUN-02). Opening the app starts the work that
/// keeps the Nous running (the Brain, the watch on the local model server, the Grid account); quitting stops the Brain
/// or leaves it running, as the settings say. Neither waits for the window: the app may open with no window (a launch
/// without the "open application" event, such as AppleScript's `launch`, makes none), and the owner may close it at
/// any time.
enum AppLife {
    enum Event: Equatable, CaseIterable { case launched, windowOpened, windowClosed, terminating }
    enum Step: Equatable { case startWork, quit }
    struct State: Equatable {
        var working = false
        var ended = false
    }

    /// The state after `event`, and what to do now.
    static func next(_ state: State, _ event: Event) -> (state: State, steps: [Step]) {
        var s = state
        switch event {
        case .launched where !s.working && !s.ended:
            s.working = true
            return (s, [.startWork])
        case .terminating where !s.ended:
            s.ended = true
            return (s, [.quit])
        default:
            return (s, [])
        }
    }
}
