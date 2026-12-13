import SwiftUI

extension View {
    @ViewBuilder
    func discussionWindowSize() -> some View {
        let content = frame(
            minWidth: 560, idealWidth: 760, maxWidth: .infinity,
            minHeight: 500, idealHeight: 640, maxHeight: .infinity
        )
        if #available(macOS 15, *) {
            content.presentationSizing(.fitted)
        } else {
            content
        }
    }
}
