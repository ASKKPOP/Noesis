import SwiftUI

enum ChatReplyMarkdown {
    enum Kind: Equatable {
        case prose
        case heading(Int)
        case list(marker: String?, depth: Int)
        case quote
        case code
    }

    struct Block {
        let kind: Kind
        var text: AttributedString
    }

    /// P-CHATDISCUSS-03: Use Foundation's Markdown structure, keeping code and web links as text.
    static func blocks(_ text: String) -> [Block] {
        guard let markdown = try? AttributedString(markdown: text, options: .init(interpretedSyntax: .full)),
              !markdown.characters.isEmpty else {
            return [Block(kind: .prose, text: ChatCompose.linked(text))]
        }

        var parsed: [Block] = []
        var previousIntent: PresentationIntent?
        var previousItem: Int?
        for run in markdown.runs {
            let intent = run.presentationIntent
            if parsed.isEmpty || intent != previousIntent {
                let kind = kind(of: intent, previousItem: &previousItem)
                parsed.append(Block(kind: kind, text: AttributedString()))
                previousIntent = intent
            }

            let index = parsed.count - 1
            if parsed[index].kind == .code {
                parsed[index].text += AttributedString(String(markdown[run.range].characters))
                continue
            }
            if run.inlinePresentationIntent?.contains(.softBreak) == true {
                parsed[index].text += AttributedString("\n")
                continue
            }
            var span = AttributedString(markdown[run.range])
            span.presentationIntent = nil
            span.imageURL = nil
            let isCode = run.inlinePresentationIntent?.contains(.code) == true
            if let link = run.link {
                if !ChatCompose.isWebAddress(link.absoluteString) || link.host == nil { span.link = nil }
            } else if !isCode {
                var linked = ChatCompose.linked(String(span.characters))
                if let attributes = span.runs.first?.attributes {
                    linked.mergeAttributes(attributes, mergePolicy: .keepCurrent)
                }
                span = linked
            }
            if isCode {
                span.swiftUI.backgroundColor = .secondary.opacity(0.24)
            }
            parsed[index].text += span
        }
        return parsed
    }

    private static func kind(of intent: PresentationIntent?, previousItem: inout Int?) -> Kind {
        let parts = intent?.components ?? []
        if case .header(let level)? = parts.first?.kind { return .heading(level) }
        if case .codeBlock? = parts.first?.kind { return .code }
        let lists = parts.filter { $0.kind == .orderedList || $0.kind == .unorderedList }
        let item = parts.first {
            if case .listItem = $0.kind { return true }
            return false
        }
        if let list = lists.first, let item,
           case .listItem(let ordinal) = item.kind {
            let marker = list.kind == .orderedList ? "\(ordinal)." : "•"
            let startsItem = item.identity != previousItem
            previousItem = item.identity
            return .list(marker: startsItem ? marker : nil, depth: lists.count - 1)
        }
        previousItem = nil
        if parts.contains(where: { $0.kind == .blockQuote }) { return .quote }
        return .prose
    }
}

struct ChatReplyProse: View {
    let text: String

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            ForEach(Array(ChatReplyMarkdown.blocks(text).enumerated()), id: \.offset) { index, block in
                switch block.kind {
                case .prose:
                    Text(block.text)
                        .padding(.vertical, 5)
                case .heading(let level):
                    Text(block.text)
                        .font(level == 1 ? .title2 : level == 2 ? .title3 : .headline)
                        .fontWeight(.semibold)
                        .padding(.top, index == 0 ? 0 : 10)
                        .accessibilityAddTraits(.isHeader)
                case .list(let marker, let depth):
                    HStack(alignment: .firstTextBaseline, spacing: 5) {
                        Text(verbatim: marker == "•" && depth > 0 ? "⚬" : marker ?? "")
                            .foregroundStyle(.secondary)
                            .accessibilityHidden(true)
                            .frame(minWidth: 18, alignment: .trailing)
                        Text(block.text)
                    }
                    .padding(.leading, CGFloat(depth) * 18)
                case .quote:
                    Text(block.text)
                        .foregroundStyle(.secondary)
                        .padding(.leading, 9)
                        .padding(.vertical, 4)
                        .overlay(alignment: .leading) { Rectangle().fill(.secondary.opacity(0.35)).frame(width: 2) }
                case .code:
                    Text(block.text)
                        .font(.system(.callout, design: .monospaced))
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(9)
                        .background(.secondary.opacity(0.09), in: RoundedRectangle(cornerRadius: 6))
                        .padding(.vertical, 4)
                }
            }
        }
        .font(.body)
        .lineSpacing(7)
        .frame(maxWidth: 640, alignment: .leading)
        .textSelection(.enabled)
    }
}
