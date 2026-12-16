import SwiftUI

struct MyNousHero: View {
    let name: String
    let subtitle: String
    let gridName: String
    @Binding var selectedGrid: DesktopGrid
    let brainStatus: String
    let gridStatus: String
    var brainColor: Color = .secondary
    var gridColor: Color = .secondary

    // build.sh copies the JPEG directly into Resources, outside an asset catalog.
    private static let orbit = Bundle.main.url(forResource: "GenesisOrbit", withExtension: "jpg")
        .flatMap { NSImage(contentsOf: $0) } ?? NSImage()

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 10) {
                Text("MY NOUS   /")
                Menu {
                    GridPicker(selection: $selectedGrid)
                } label: {
                    HStack(spacing: 6) {
                        Text(selectedGrid.rawValue.uppercased())
                        Image(systemName: "chevron.down").font(.system(size: 8, weight: .semibold))
                    }
                    .contentShape(Rectangle())
                }
                .menuStyle(.borderlessButton)
                .menuIndicator(.hidden)
                .fixedSize()
                .accessibilityLabel("Select Grid")
                .accessibilityValue(selectedGrid.rawValue)
                .help("Select Grid")
                if !selectedGrid.hasCivicSections {
                    Text("Awaiting charter").tracking(0)
                }
            }
            .font(.system(size: 11, weight: .semibold)).tracking(1.75)
            .foregroundStyle(Color(red: 1, green: 0.72, blue: 0.64))
            .lineLimit(1)
            Text(name)
                .font(.system(size: 38, weight: .semibold)).tracking(-1.4)
                .lineLimit(1).minimumScaleFactor(0.72)
                .padding(.top, 6)
                .accessibilityAddTraits(.isHeader)
            Text(subtitle)
                .font(.system(size: 14))
                .foregroundStyle(Color(red: 0.90, green: 0.91, blue: 0.95))
                .lineLimit(2)
                .padding(.top, 8)
            HStack(spacing: 8) {
                badge(brainStatus, color: brainColor)
                badge("\(gridStatus) · \(gridName)", color: gridColor)
            }
            .padding(.top, 17)
        }
        .foregroundStyle(.white)
        .frame(maxWidth: 515, alignment: .leading)
        .padding(.horizontal, 34)
        .padding(.vertical, 30)
        .frame(maxWidth: .infinity, minHeight: 202, alignment: .leading)
        .background {
            GeometryReader { proxy in
                let size = proxy.size
                Image(nsImage: Self.orbit)
                    .resizable()
                    .scaledToFit()
                    .frame(width: size.height * 720 / 220, height: size.height)
                    .position(x: size.width * 0.74, y: size.height / 2)
                    .accessibilityHidden(true)
            }
            .background(.black)
            .overlay {
                LinearGradient(stops: [
                    .init(color: Color(red: 0.07, green: 0.12, blue: 0.22), location: 0),
                    .init(color: Color(red: 0.08, green: 0.14, blue: 0.24).opacity(0.94), location: 0.38),
                    .init(color: .clear, location: 0.66)
                ], startPoint: .leading, endPoint: .trailing)
            }
        }
        .clipShape(RoundedRectangle(cornerRadius: 16))
    }

    private func badge(_ title: String, color: Color) -> some View {
        HStack(spacing: 7) {
            Circle().fill(color).frame(width: 7, height: 7)
            Text(title).font(.system(size: 12, weight: .semibold)).lineLimit(1)
        }
        .padding(.horizontal, 11)
        .padding(.vertical, 6)
        .background(Color(red: 0.08, green: 0.15, blue: 0.22).opacity(0.60), in: Capsule())
    }
}
