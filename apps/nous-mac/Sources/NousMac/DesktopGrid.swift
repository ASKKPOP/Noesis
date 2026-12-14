import SwiftUI

/// The three worlds shown by the Portal map. Genesis is the only chartered Grid today.
enum DesktopGrid: String, CaseIterable, Identifiable {
    case genesis = "Genesis"
    case moon = "Moon"
    case mars = "Mars"

    var id: Self { self }

    // P-MACGRID-01
    var hasCivicSections: Bool { self == .genesis }
}

struct GridPicker: View {
    @Binding var selection: DesktopGrid

    var body: some View {
        Picker("Grid", selection: $selection) {
            ForEach(DesktopGrid.allCases) { grid in
                Text(grid.rawValue).tag(grid)
            }
        }
    }
}
