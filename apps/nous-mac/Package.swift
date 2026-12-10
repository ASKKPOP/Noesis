// swift-tools-version:5.9
// The native Local Nous Manager (D-V3-42): a SwiftUI shell over the Rust Brain core.
import PackageDescription

let package = Package(
    name: "NousMac",
    platforms: [.macOS(.v14)],
    dependencies: [
        // WalletConnect (Reown): the in-app QR wallet connect (D-APP-18). Pinned to one release.
        .package(url: "https://github.com/reown-com/reown-swift", exact: "2.4.1"),
    ],
    targets: [
        // The C interface of brain-rs (libnoesis_brain.a). Build it first: see build.sh.
        .target(name: "CNoesisBrain"),
        .executableTarget(
            name: "NousMac",
            dependencies: ["CNoesisBrain", .product(name: "WalletConnect", package: "reown-swift")],
            linkerSettings: [
                .unsafeFlags(["-L", "../../brain-rs/target/release"]),
                .linkedLibrary("noesis_brain"),
            ]
        ),
        .testTarget(name: "NousMacTests", dependencies: ["NousMac"]),
    ]
)
