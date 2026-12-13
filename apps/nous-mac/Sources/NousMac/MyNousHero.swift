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
                let width = max(size.width, size.height * 1280 / 220)
                Image(nsImage: Self.landscape)
                    .resizable()
                    .scaledToFill()
                    .frame(width: width, height: size.height)
                    .offset(x: (size.width - width) * (size.width < 912 ? 0.64 : 1))
                    .accessibilityHidden(true)
            }
        }
        .background(Color(red: 0.10, green: 0.15, blue: 0.23))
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

    // The background from docs/reports/my-nous-desktop-2026-12-12.html.
    private static let landscape = NSImage(data: Data(#"""
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 220" preserveAspectRatio="xMaxYMid slice">
    <defs>
    <linearGradient id="sky" x2="1" y2=".15">
    <stop stop-color="#151f35"/>
    <stop offset=".4" stop-color="#233250"/>
    <stop offset=".73" stop-color="#65628c"/>
    <stop offset="1" stop-color="#d18a8c"/>
    </linearGradient>
    <radialGradient id="sun">
    <stop stop-color="#ffd4a3"/>
    <stop offset="1" stop-color="#ff976f"/>
    </radialGradient>
    </defs>
    <path fill="url(#sky)" d="M0 0h1280v220H0z"/>
    <circle cx="1005" cy="118" r="73" fill="url(#sun)"/>
    <g fill="#ffe5d7" opacity=".67">
    <circle cx="1137" cy="65" r="1.4"/>
    <circle cx="867" cy="135" r="0.6"/>
    <circle cx="976" cy="63" r="1.4"/>
    <circle cx="553" cy="40" r="0.6"/>
    <circle cx="880" cy="120" r="0.6"/>
    <circle cx="889" cy="139" r="0.6"/>
    <circle cx="1087" cy="63" r="0.6"/>
    <circle cx="1248" cy="55" r="1"/>
    <circle cx="786" cy="46" r="1"/>
    <circle cx="663" cy="18" r="0.6"/>
    <circle cx="1132" cy="113" r="0.6"/>
    <circle cx="635" cy="0" r="0.6"/>
    <circle cx="714" cy="55" r="0.6"/>
    <circle cx="670" cy="74" r="1"/>
    <circle cx="703" cy="138" r="1.4"/>
    <circle cx="1140" cy="52" r="0.6"/>
    <circle cx="1207" cy="50" r="1"/>
    <circle cx="805" cy="5" r="1"/>
    <circle cx="924" cy="42" r="0.6"/>
    <circle cx="770" cy="16" r="1"/>
    <circle cx="808" cy="0" r="1.4"/>
    <circle cx="1194" cy="86" r="0.6"/>
    <circle cx="817" cy="90" r="1"/>
    <circle cx="992" cy="80" r="0.6"/>
    <circle cx="992" cy="120" r="1.4"/>
    <circle cx="680" cy="14" r="1"/>
    <circle cx="523" cy="91" r="1"/>
    <circle cx="518" cy="107" r="1"/>
    <circle cx="885" cy="2" r="1"/>
    <circle cx="547" cy="46" r="1.4"/>
    <circle cx="701" cy="30" r="0.6"/>
    <circle cx="973" cy="88" r="1.4"/>
    <circle cx="863" cy="134" r="1"/>
    <circle cx="973" cy="27" r="1.4"/>
    <circle cx="1266" cy="94" r="1"/>
    <circle cx="537" cy="110" r="0.6"/>
    <circle cx="713" cy="87" r="1.4"/>
    <circle cx="1125" cy="92" r="0.6"/>
    <circle cx="848" cy="70" r="1.4"/>
    <circle cx="1058" cy="23" r="1"/>
    <circle cx="1202" cy="81" r="1"/>
    <circle cx="681" cy="20" r="1.4"/>
    <circle cx="652" cy="79" r="1"/>
    <circle cx="665" cy="12" r="0.6"/>
    <circle cx="1115" cy="136" r="1"/>
    <circle cx="532" cy="60" r="1.4"/>
    <circle cx="1108" cy="88" r="1"/>
    <circle cx="966" cy="107" r="0.6"/>
    <circle cx="557" cy="8" r="1"/>
    <circle cx="842" cy="53" r="0.6"/>
    <circle cx="1249" cy="33" r="1.4"/>
    <circle cx="923" cy="27" r="0.6"/>
    <circle cx="944" cy="95" r="0.6"/>
    <circle cx="560" cy="107" r="1"/>
    <circle cx="644" cy="116" r="1.4"/>
    <circle cx="673" cy="133" r="1"/>
    <circle cx="999" cy="81" r="1"/>
    <circle cx="780" cy="74" r="1"/>
    <circle cx="913" cy="37" r="0.6"/>
    <circle cx="886" cy="136" r="0.6"/>
    <circle cx="1142" cy="127" r="1"/>
    <circle cx="684" cy="22" r="1"/>
    <circle cx="778" cy="131" r="1.4"/>
    <circle cx="1014" cy="92" r="0.6"/>
    <circle cx="864" cy="8" r="1"/>
    <circle cx="872" cy="71" r="1"/>
    <circle cx="771" cy="75" r="1"/>
    <circle cx="1165" cy="45" r="1.4"/>
    <circle cx="511" cy="121" r="1.4"/>
    <circle cx="756" cy="83" r="1.4"/>
    <circle cx="780" cy="118" r="1"/>
    <circle cx="1012" cy="91" r="1"/>
    <circle cx="780" cy="88" r="1.4"/>
    <circle cx="918" cy="89" r="0.6"/>
    <circle cx="1204" cy="115" r="1"/>
    <circle cx="842" cy="132" r="0.6"/>
    <circle cx="1042" cy="42" r="0.6"/>
    <circle cx="870" cy="122" r="1"/>
    <circle cx="1208" cy="20" r="1.4"/>
    <circle cx="1186" cy="106" r="0.6"/>
    <circle cx="1131" cy="132" r="1.4"/>
    <circle cx="930" cy="77" r="1.4"/>
    </g>
    <ellipse cx="1005" cy="118" rx="130" ry="35" transform="rotate(-18 1005 118)" fill="none" stroke="#ffe5d7" opacity=".42"/>
    <ellipse cx="1005" cy="118" rx="200" ry="65" transform="rotate(-18 1005 118)" fill="none" stroke="#ffe5d7" opacity=".42"/>
    <ellipse cx="1005" cy="118" rx="270" ry="95" transform="rotate(-18 1005 118)" fill="none" stroke="#ffe5d7" opacity=".42"/>
    <polygon points="0,450 0,451 12,445 24,446 36,443 48,445 60,436 72,433 84,427 96,419 108,419 120,407 132,398 144,387 156,379 168,369 180,362 192,349 204,344 216,330 228,317 240,314 252,306 264,296 276,290 288,279 300,275 312,270 324,268 336,260 348,262 360,261 372,257 384,257 396,251 408,253 420,246 432,248 444,242 456,242 468,240 480,234 492,230 504,222 516,220 528,213 540,206 552,201 564,188 576,181 588,178 600,172 612,162 624,155 636,148 648,148 660,138 672,141 684,133 696,134 708,129 720,131 732,130 744,129 756,128 768,123 780,126 792,121 804,128 816,129 828,131 840,128 852,130 864,129 876,131 888,125 900,124 912,115 924,116 936,111 948,110 960,102 972,96 984,98 996,87 1008,85 1020,87 1032,80 1044,79 1056,74 1068,75 1080,80 1092,75 1104,83 1116,82 1128,83 1140,90 1152,85 1164,90 1176,97 1188,95 1200,95 1212,98 1224,98 1236,101 1248,100 1260,92 1272,90 1284,89 1296,89 1308,86 1320,450" fill="#a4798b"/>
    <polygon points="0,450 0,486 12,478 24,466 36,464 48,453 60,443 72,430 84,417 96,407 108,401 120,394 132,379 144,372 156,361 168,359 180,353 192,348 204,342 216,339 228,334 240,329 252,327 264,329 276,321 288,323 300,317 312,322 324,318 336,319 348,313 360,308 372,304 384,305 396,300 408,292 420,283 432,281 444,268 456,262 468,256 480,250 492,240 504,234 516,226 528,225 540,221 552,211 564,212 576,210 588,200 600,198 612,196 624,197 636,193 648,193 660,193 672,194 684,187 696,184 708,181 720,181 732,172 744,165 756,161 768,150 780,143 792,140 804,132 816,131 828,123 840,120 852,121 864,112 876,107 888,109 900,101 912,103 924,104 936,103 948,101 960,102 972,99 984,104 996,109 1008,109 1020,114 1032,115 1044,119 1056,119 1068,123 1080,126 1092,128 1104,128 1116,129 1128,132 1140,133 1152,131 1164,126 1176,124 1188,120 1200,122 1212,115 1224,111 1236,109 1248,107 1260,111 1272,105 1284,106 1296,107 1308,107 1320,450" fill="#735f80"/>
    <polygon points="0,450 0,472 12,458 24,448 36,445 48,430 60,425 72,422 84,413 96,406 108,402 120,404 132,397 144,394 156,397 168,394 180,391 192,391 204,391 216,389 228,389 240,386 252,380 264,379 276,374 288,372 300,366 312,355 324,351 336,344 348,341 360,329 372,321 384,313 396,306 408,302 420,296 432,291 444,282 456,285 468,281 480,275 492,267 504,271 516,270 528,265 540,265 552,262 564,262 576,260 588,251 600,250 612,245 624,240 636,234 648,232 660,226 672,219 684,205 696,198 708,185 720,178 732,166 744,158 756,147 768,134 780,131 792,116 804,119 816,117 828,116 840,111 852,112 864,121 876,123 888,121 900,124 912,132 924,135 936,143 948,144 960,147 972,150 984,157 996,157 1008,162 1020,161 1032,166 1044,164 1056,162 1068,159 1080,162 1092,157 1104,153 1116,147 1128,151 1140,143 1152,141 1164,138 1176,138 1188,133 1200,139 1212,137 1224,133 1236,142 1248,136 1260,145 1272,147 1284,146 1296,146 1308,149 1320,450" fill="#4a4c70"/>
    <polygon points="0,450 0,475 12,467 24,465 36,464 48,467 60,459 72,464 84,457 96,459 108,455 120,460 132,458 144,449 156,446 168,447 180,445 192,441 204,432 216,422 228,416 240,412 252,404 264,400 276,390 288,383 300,374 312,371 324,361 336,355 348,351 360,346 372,344 384,337 396,341 408,337 420,337 432,334 444,332 456,325 468,321 480,322 492,322 504,314 516,308 528,303 540,299 552,296 564,282 576,277 588,270 600,259 612,247 624,236 636,225 648,221 660,207 672,195 684,191 696,180 708,173 720,162 732,163 744,153 756,146 768,145 780,143 792,143 804,143 816,147 828,157 840,161 852,167 864,166 876,174 888,176 900,178 912,187 924,185 936,184 948,185 960,192 972,190 984,186 996,190 1008,184 1020,184 1032,177 1044,177 1056,173 1068,171 1080,171 1092,173 1104,171 1116,170 1128,166 1140,169 1152,169 1164,171 1176,175 1188,176 1200,181 1212,186 1224,189 1236,189 1248,186 1260,190 1272,192 1284,188 1296,189 1308,184 1320,450" fill="#303c5c"/>
    <polygon points="0,450 0,530 12,529 24,523 36,523 48,520 60,516 72,515 84,509 96,504 108,503 120,496 132,489 144,477 156,473 168,466 180,460 192,449 204,446 216,439 228,428 240,428 252,416 264,413 276,414 288,411 300,401 312,399 324,398 336,399 348,391 360,392 372,386 384,383 396,382 408,382 420,375 432,370 444,364 456,353 468,345 480,338 492,327 504,319 516,310 528,298 540,289 552,279 564,268 576,256 588,254 600,245 612,237 624,227 636,222 648,218 660,218 672,214 684,206 696,205 708,204 720,207 732,202 744,204 756,202 768,203 780,203 792,202 804,199 816,204 828,209 840,204 852,206 864,207 876,211 888,204 900,208 912,202 924,204 936,205 948,205 960,203 972,204 984,197 996,200 1008,204 1020,203 1032,199 1044,203 1056,206 1068,207 1080,207 1092,208 1104,211 1116,217 1128,220 1140,219 1152,216 1164,220 1176,218 1188,215 1200,211 1212,209 1224,209 1236,205 1248,198 1260,197 1272,185 1284,179 1296,175 1308,172 1320,450" fill="#1e2c47"/>
    </svg>
    """#.utf8)) ?? NSImage()
}
