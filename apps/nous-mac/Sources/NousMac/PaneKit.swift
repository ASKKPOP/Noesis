import SwiftUI

/// The parts the Nous screens share, in the style of the Chat details panel: a header, a strip of
/// figures, titled sections, meters, badges and a stacked bar with its legend.

enum Palette {
    static let parts: [Color] = [.blue, coral, .green, .purple, .teal, .orange, .pink, .indigo]
    static func at(_ i: Int) -> Color { parts[((i % parts.count) + parts.count) % parts.count] }

    /// A stable colour for a kind (memory type, wiki category): the same word is always the same colour.
    static func kind(_ k: String) -> Color {
        let known = ["observation", "conversation", "reflection", "event", "place", "nous", "concept", "skill", "belief", "learned", "self_model"]
        if let i = known.firstIndex(of: k) { return at(i) }
        return at(k.unicodeScalars.reduce(0) { ($0 &* 31 &+ Int($1.value)) & 0xFFFF })
    }
}

struct PaneHeader<Trailing: View>: View {
    let title: String
    let subtitle: String
    @ViewBuilder var trailing: Trailing

    var body: some View {
        // Side by side when there is room; otherwise the trailing part goes under the title, so a
        // narrow window never cuts it off (owner, 2026-12-04).
        ViewThatFits(in: .horizontal) {
            HStack(alignment: .firstTextBaseline) {
                titles
                Spacer(minLength: 16)
                trailing
            }
            VStack(alignment: .leading, spacing: 10) {
                titles
                trailing
            }
        }
    }

    private var titles: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title).font(.system(size: 26, weight: .semibold))
            if !subtitle.isEmpty { Text(subtitle).foregroundStyle(.secondary).textSelection(.enabled) }
        }
    }
}

extension PaneHeader where Trailing == EmptyView {
    init(title: String, subtitle: String) { self.init(title: title, subtitle: subtitle) { EmptyView() } }
}

struct StatTile: View {
    let label: String
    let value: String
    var caption: String = ""
    var tint: Color = .primary
    /// A light wash of colour behind the tile (the Overview's six figures, owner 2026-12-05); nil keeps it plain.
    var accent: Color? = nil

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(label).font(.caption).foregroundStyle(.secondary)
            Text(value.isEmpty ? "—" : value).font(.system(size: 22, weight: .semibold)).monospacedDigit().foregroundStyle(tint)
                .lineLimit(1).minimumScaleFactor(0.6)
            // The caption line is always there (blank when there is none), so tiles side by side are the same height.
            Text(caption.isEmpty ? " " : caption).font(.caption).foregroundStyle(.secondary).lineLimit(1)
        }
        .padding(14)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background {
            RoundedRectangle(cornerRadius: 10).fill(Color(nsColor: .controlBackgroundColor))
            if let accent { RoundedRectangle(cornerRadius: 10).fill(accent.opacity(0.12)) }
        }
        .overlay(RoundedRectangle(cornerRadius: 10).stroke((accent ?? .secondary).opacity(accent == nil ? 0.15 : 0.30)))
    }
}

/// A titled block with a rule above it.
struct PaneSection<Content: View, Trailing: View>: View {
    let title: String
    @ViewBuilder var trailing: Trailing
    @ViewBuilder var content: Content

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .firstTextBaseline) {
                Text(title).font(.headline)
                Spacer()
                trailing
            }
            content
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color(nsColor: .controlBackgroundColor), in: RoundedRectangle(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).stroke(Color.secondary.opacity(0.15)))
    }
}

extension PaneSection where Trailing == EmptyView {
    init(title: String, @ViewBuilder content: () -> Content) {
        self.init(title: title, trailing: { EmptyView() }, content: content)
    }
}

/// A row: label on the left, value on the right, optional status dot.
struct InfoRow: View {
    let label: String
    let value: String
    var dot: Color?

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text(label).foregroundStyle(.secondary).fixedSize()
            Spacer(minLength: 12)
            // A long value wraps inside the card instead of pushing it wider.
            Text(value.isEmpty ? "—" : value).multilineTextAlignment(.trailing).textSelection(.enabled)
                .fixedSize(horizontal: false, vertical: true).layoutPriority(1)
            if let dot { Circle().fill(dot).frame(width: 7, height: 7) }
        }
        .font(.callout)
    }
}

/// How full something is, 0…1.
struct Meter: View {
    let value: Double
    var tint: Color = coral
    var height: CGFloat = 6

    var body: some View {
        GeometryReader { geo in
            ZStack(alignment: .leading) {
                Capsule().fill(Color.secondary.opacity(0.18))
                Capsule().fill(tint).frame(width: geo.size.width * CGFloat(min(max(value.isFinite ? value : 0, 0), 1)))
            }
        }
        .frame(height: height)
        .accessibilityValue("\(Int((min(max(value, 0), 1) * 100).rounded())) percent")
    }
}

struct Badge: View {
    let text: String
    var tint: Color = .secondary

    var body: some View {
        Text(text.replacingOccurrences(of: "_", with: " "))
            .font(.caption.weight(.medium))
            .padding(.horizontal, 7).padding(.vertical, 2)
            .foregroundStyle(tint)
            .background(tint.opacity(0.14), in: Capsule())
    }
}

/// A stacked bar of named parts, with a legend row per part.
struct StackedBar: View {
    let parts: [(name: String, value: Double, tint: Color)]
    var legend = true

    var body: some View {
        let s = PaneLogic.shares(parts.map(\.value))
        VStack(alignment: .leading, spacing: 8) {
            GeometryReader { geo in
                HStack(spacing: 2) {
                    ForEach(Array(parts.enumerated()), id: \.offset) { i, p in
                        if s[i] > 0 { p.tint.frame(width: max(3, (geo.size.width - CGFloat(parts.count) * 2) * CGFloat(s[i]))) }
                    }
                }
                .clipShape(RoundedRectangle(cornerRadius: 3))
            }
            .frame(height: 8)
            if legend {
                ForEach(Array(parts.enumerated()), id: \.offset) { i, p in
                    HStack(spacing: 8) {
                        RoundedRectangle(cornerRadius: 2).fill(p.tint).frame(width: 10, height: 10)
                        Text(p.name.replacingOccurrences(of: "_", with: " ").capitalized)
                        Spacer()
                        Text(p.value == p.value.rounded() ? String(Int(p.value)) : String(format: "%.1f", p.value)).monospacedDigit().foregroundStyle(.secondary)
                        Text(String(format: "%.0f%%", s[i] * 100)).monospacedDigit().foregroundStyle(.secondary).frame(width: 40, alignment: .trailing)
                    }
                    .font(.callout)
                }
            }
        }
    }
}

/// "3 h ago" / "2 d ago" for an ISO-8601 time; empty when it cannot be read.
func ago(_ iso: String, now: Date = Date()) -> String {
    let f = ISO8601DateFormatter()
    f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    guard let d = f.date(from: iso) ?? ISO8601DateFormatter().date(from: iso) else { return "" }
    return RelativeDateTimeFormatter().localizedString(for: d, relativeTo: now)
}

/// The calendar day of an ISO-8601 time, as a heading ("Today", "Yesterday", "1 Dec 2026").
func dayHeading(_ iso: String, now: Date = Date()) -> String {
    let f = ISO8601DateFormatter()
    f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    guard let d = f.date(from: iso) ?? ISO8601DateFormatter().date(from: iso) else { return "Earlier" }
    let cal = Calendar.current
    if cal.isDate(d, inSameDayAs: now) { return "Today" }
    if let y = cal.date(byAdding: .day, value: -1, to: now), cal.isDate(d, inSameDayAs: y) { return "Yesterday" }
    return d.formatted(date: .abbreviated, time: .omitted)
}
