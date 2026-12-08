import SwiftUI

/// The sidebar's foot: connect a wallet through the Portal in the browser, wait for the sign-in
/// to come back, or show the connected wallet. The work is GridAccount's; this only shows it.
struct WalletFooter: View {
    @EnvironmentObject private var app: AppModel
    @EnvironmentObject private var account: GridAccount

    var body: some View {
        Group {
            if let wallet = account.wallet {
                connected(wallet)
            } else if case .waiting = account.handoff {
                waiting
            } else {
                connect
            }
        }
        .padding(.horizontal, 16)
    }

    /// `0x1234…abcd`: the start and end people compare a wallet address by.
    static func short(_ address: String) -> String {
        address.count > 10 ? "\(address.prefix(6))…\(address.suffix(4))" : address
    }

    private func connected(_ wallet: String) -> some View {
        HStack(spacing: 8) {
            Circle().fill(.green).frame(width: 8, height: 8)
            Text(Self.short(wallet))
                .font(.system(.body, design: .monospaced))
                .textSelection(.enabled)
                .help(wallet)
            Spacer(minLength: 4)
            Button("Disconnect") {
                Task {
                    if let grid = app.settings.grid { await account.signOut(email: app.settings.accountEmail, grid: grid) }
                    app.settings.accountEmail = ""
                }
            }
            .controlSize(.small)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .background(Capsule().fill(.quaternary))
    }

    private var waiting: some View {
        HStack(spacing: 8) {
            ProgressView().controlSize(.small)
            Text("Waiting for the browser…").font(.callout)
            Spacer(minLength: 4)
            Button("Cancel") { account.cancelConnectWallet() }.controlSize(.small)
        }
        .padding(.vertical, 8)
    }

    private var connect: some View {
        VStack(alignment: .leading, spacing: 6) {
            Button {
                guard let grid = app.settings.grid, let portal = app.portal else { return }
                Task { await account.connectWallet(grid: grid, portal: portal) }
            } label: {
                Text("Connect Wallet").fontWeight(.semibold).frame(maxWidth: .infinity)
            }
            .buttonStyle(.borderedProminent)
            .tint(coral)
            .controlSize(.large)
            .disabled(app.settings.grid == nil || app.portal == nil || account.handoff == .starting)
            .help("Sign in with a wallet on the Portal, in your browser; the sign-in comes back to this app.")
            if case .failed(let why) = account.handoff {
                Text(why).font(.caption).foregroundStyle(coral).fixedSize(horizontal: false, vertical: true)
            } else if account.signedInWithoutWallet {
                Text("Signed in from the browser, no wallet linked. Sign in there with a wallet to link one.")
                    .font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
            }
        }
    }
}
