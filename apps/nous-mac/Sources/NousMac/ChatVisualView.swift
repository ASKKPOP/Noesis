import SwiftUI

struct ChatVisualView: View {
    let visual: ChatVisual
    var answer: ((String) -> Void)? = nil

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            switch visual {
            case let .flow(title, steps):
                heading(title, caption: "Flowchart", symbol: "arrow.triangle.branch")
                flow(steps)
            case let .parcel(title, ring, sector, level, details):
                heading(title, caption: "Location schematic", symbol: "mappin.circle")
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 18) {
                        ParcelSchematic(ring: ring, sector: sector)
                        parcelDetails(ring: ring, sector: sector, level: level, details: details)
                    }
                    VStack(alignment: .leading, spacing: 12) {
                        ParcelSchematic(ring: ring, sector: sector)
                        parcelDetails(ring: ring, sector: sector, level: level, details: details)
                    }
                }
            case let .discussion(title, question, choices):
                discussion(title: title, question: question, choices: choices)
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.secondary.opacity(0.06), in: RoundedRectangle(cornerRadius: 12))
        .overlay {
            RoundedRectangle(cornerRadius: 12).strokeBorder(Color.secondary.opacity(0.2))
        }
        .accessibilityElement(children: .contain)
    }

    private func discussion(title: String, question: String, choices: [String]) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            VStack(alignment: .leading, spacing: 5) {
                Text(verbatim: title)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(.secondary)
                Text(verbatim: question)
                    .font(.headline)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityAddTraits(.isHeader)
            }
            VStack(spacing: 6) {
                ForEach(Array(choices.enumerated()), id: \.offset) { index, choice in
                    if let answer {
                        Button { answer(choice) } label: {
                            choiceRow(index: index, choice: choice, actionable: true)
                        }
                        .buttonStyle(DiscussionChoiceStyle())
                    } else {
                        choiceRow(index: index, choice: choice, actionable: false)
                    }
                }
            }
        }
    }

    private func choiceRow(index: Int, choice: String, actionable: Bool) -> some View {
        HStack(spacing: 10) {
            Text("\(index + 1)")
                .font(.caption.monospacedDigit().weight(.semibold))
                .foregroundStyle(actionable ? coral : .secondary)
                .frame(width: 24, height: 24)
                .background((actionable ? coral : Color.secondary).opacity(0.13),
                            in: RoundedRectangle(cornerRadius: 6))
                .accessibilityHidden(true)
            Text(verbatim: choice)
                .font(.callout.weight(.medium))
                .foregroundStyle(.primary)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 6)
            if actionable {
                Image(systemName: "arrow.up.right")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(coral)
                    .accessibilityHidden(true)
            }
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 7)
        .background(Color(nsColor: .controlBackgroundColor), in: RoundedRectangle(cornerRadius: 8))
        .overlay {
            RoundedRectangle(cornerRadius: 8)
                .strokeBorder((actionable ? coral : Color.secondary).opacity(0.28))
        }
        .contentShape(Rectangle())
    }

    private func heading(_ title: String, caption: String, symbol: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Label(caption, systemImage: symbol)
                .font(.caption.weight(.medium))
                .foregroundStyle(.secondary)
            Text(verbatim: title)
                .font(.headline)
                .accessibilityAddTraits(.isHeader)
        }
    }

    @ViewBuilder
    private func flow(_ steps: [String]) -> some View {
        if steps.count <= 4 {
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 8) {
                    ForEach(steps.indices, id: \.self) { index in
                        if index > 0 { arrow("arrow.right") }
                        node(steps[index], alignment: .center)
                            .frame(minWidth: 106)
                    }
                }
                verticalFlow(steps)
            }
        } else {
            verticalFlow(steps)
        }
    }

    private func verticalFlow(_ steps: [String]) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            ForEach(steps.indices, id: \.self) { index in
                if index > 0 {
                    arrow("arrow.down")
                        .padding(.leading, 14)
                }
                node(steps[index], alignment: .leading)
            }
        }
    }

    private func node(_ label: String, alignment: Alignment) -> some View {
        Text(verbatim: label)
            .font(.callout.weight(.medium))
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, minHeight: 30, alignment: alignment)
            .padding(.horizontal, 10)
            .padding(.vertical, 6)
            .background(.blue.opacity(0.08), in: RoundedRectangle(cornerRadius: 8))
            .overlay {
                RoundedRectangle(cornerRadius: 8).strokeBorder(.blue.opacity(0.45))
            }
    }

    private func arrow(_ symbol: String) -> some View {
        Image(systemName: symbol)
            .font(.caption.weight(.semibold))
            .foregroundStyle(.secondary)
            .accessibilityHidden(true)
    }

    private func parcelDetails(ring: Int, sector: Double, level: Int, details: [String]) -> some View {
        let angle = Int(exactly: sector).map { String($0) } ?? String(sector)
        return VStack(alignment: .leading, spacing: 8) {
            Text("Ring \(ring) · Sector \(angle)° · Level \(level)")
                .font(.callout.monospacedDigit().weight(.semibold))
                .fixedSize(horizontal: false, vertical: true)
            ForEach(details.indices, id: \.self) { index in
                Text(verbatim: details[index])
                    .font(.callout)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .textSelection(.enabled)
    }
}

private struct DiscussionChoiceStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.opacity(configuration.isPressed ? 0.72 : 1)
    }
}

private struct ParcelSchematic: View {
    let ring: Int
    let sector: Double

    var body: some View {
        Canvas { context, size in
            let center = CGPoint(x: size.width / 2, y: size.height / 2)
            let outer = center.x - 12
            let firstRing = max(1, ring - 1)
            let increment = outer / 3
            var axes = Path()
            axes.move(to: CGPoint(x: center.x - outer, y: center.y))
            axes.addLine(to: CGPoint(x: center.x + outer, y: center.y))
            axes.move(to: CGPoint(x: center.x, y: center.y - outer))
            axes.addLine(to: CGPoint(x: center.x, y: center.y + outer))
            context.stroke(axes, with: .color(.secondary.opacity(0.22)))
            context.fill(circle(at: center, radius: 3), with: .color(.secondary))

            for index in 0..<3 {
                let selected = firstRing + index == ring
                let outline = circle(at: center, radius: CGFloat(index + 1) * increment)
                context.stroke(outline, with: .color(selected ? coral : .secondary.opacity(0.45)),
                               lineWidth: selected ? 2 : 1)
            }

            let radius = ring == 0 ? 0 : CGFloat(ring - firstRing + 1) * increment
            let radians = sector * .pi / 180
            let location = CGPoint(x: center.x + radius * cos(radians), y: center.y + radius * sin(radians))
            context.fill(circle(at: location, radius: 8), with: .color(Color(nsColor: .windowBackgroundColor)))
            context.stroke(circle(at: location, radius: 8), with: .color(coral), lineWidth: 2)
            context.fill(circle(at: location, radius: 3.5), with: .color(coral))
        }
        .frame(width: 148, height: 148)
        .accessibilityHidden(true)
    }

    private func circle(at point: CGPoint, radius: CGFloat) -> Path {
        Path(ellipseIn: CGRect(x: point.x - radius, y: point.y - radius, width: 2 * radius, height: 2 * radius))
    }
}
