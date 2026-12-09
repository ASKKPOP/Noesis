import Foundation

/// Keccak-256, the hash Ethereum addresses are written with (EIP-55). Apple's CryptoKit has SHA-3 but not
/// this older padding, so it is written out here; checked against known digests (P-WALLETQR-03).
enum Keccak {
    private static let rounds: [UInt64] = [
        0x0000000000000001, 0x0000000000008082, 0x800000000000808A, 0x8000000080008000, 0x000000000000808B, 0x0000000080000001,
        0x8000000080008081, 0x8000000000008009, 0x000000000000008A, 0x0000000000000088, 0x0000000080008009, 0x000000008000000A,
        0x000000008000808B, 0x800000000000008B, 0x8000000000008089, 0x8000000000008003, 0x8000000000008002, 0x8000000000000080,
        0x000000000000800A, 0x800000008000000A, 0x8000000080008081, 0x8000000000008080, 0x0000000080000001, 0x8000000080008008,
    ]
    /// Rotation of lane (x, y), at index x + 5y.
    private static let turns: [UInt64] = [0, 1, 62, 28, 27, 36, 44, 6, 55, 20, 3, 10, 43, 25, 39, 41, 45, 15, 21, 8, 18, 2, 61, 56, 14]

    private static func permute(_ a: inout [UInt64]) {
        var b = [UInt64](repeating: 0, count: 25)
        var c = [UInt64](repeating: 0, count: 5)
        for round in rounds {
            for x in 0..<5 { c[x] = a[x] ^ a[x + 5] ^ a[x + 10] ^ a[x + 15] ^ a[x + 20] }
            for x in 0..<5 {
                let d = c[(x + 4) % 5] ^ ((c[(x + 1) % 5] << 1) | (c[(x + 1) % 5] >> 63))
                for y in 0..<5 { a[x + 5 * y] ^= d }
            }
            for x in 0..<5 {
                for y in 0..<5 {
                    let v = a[x + 5 * y], r = turns[x + 5 * y]
                    b[y + 5 * ((2 * x + 3 * y) % 5)] = r == 0 ? v : (v << r) | (v >> (64 - r))
                }
            }
            for y in 0..<5 {
                for x in 0..<5 { a[x + 5 * y] = b[x + 5 * y] ^ (~b[(x + 1) % 5 + 5 * y] & b[(x + 2) % 5 + 5 * y]) }
            }
            a[0] ^= round
        }
    }

    static func hash256(_ data: Data) -> Data {
        let rate = 136
        var bytes = [UInt8](data)
        bytes.append(0x01)
        while bytes.count % rate != 0 { bytes.append(0) }
        bytes[bytes.count - 1] |= 0x80
        var state = [UInt64](repeating: 0, count: 25)
        for block in stride(from: 0, to: bytes.count, by: rate) {
            for lane in 0..<(rate / 8) {
                var word: UInt64 = 0
                for byte in 0..<8 { word |= UInt64(bytes[block + lane * 8 + byte]) << UInt64(8 * byte) }
                state[lane] ^= word
            }
            permute(&state)
        }
        var out = [UInt8]()
        for lane in 0..<4 { for byte in 0..<8 { out.append(UInt8(truncatingIfNeeded: state[lane] >> UInt64(8 * byte))) } }
        return Data(out)
    }
}

/// An Ethereum address as wallets and the Grid write it.
enum EthAddress {
    /// The EIP-55 mixed-case form of a 0x address in any case; nil when it is not 40 hex digits after 0x.
    /// The Grid's SIWE library refuses an address that is not written this way.
    static func checksum(_ address: String) -> String? {
        guard address.hasPrefix("0x") || address.hasPrefix("0X") else { return nil }
        let hex = address.dropFirst(2).lowercased()
        guard hex.utf8.count == 40, hex.utf8.allSatisfy({ ($0 >= 48 && $0 <= 57) || ($0 >= 97 && $0 <= 102) }) else { return nil }
        let hash = [UInt8](Keccak.hash256(Data(hex.utf8)))
        var out = "0x"
        for (i, ch) in hex.enumerated() {
            let nibble = i % 2 == 0 ? hash[i / 2] >> 4 : hash[i / 2] & 0x0f
            out.append(nibble >= 8 ? Character(ch.uppercased()) : ch)
        }
        return out
    }
}
