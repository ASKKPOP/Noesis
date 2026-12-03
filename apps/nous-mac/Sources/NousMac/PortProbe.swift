import Darwin
import Foundation

/// Whether something already listens on a port of this Mac (so a new Brain could not take it).
enum PortProbe {
    static func inUse(_ port: Int) async -> Bool {
        await Task.detached {
            guard (1...65535).contains(port) else { return false }
            let fd = socket(AF_INET, SOCK_STREAM, 0)
            guard fd >= 0 else { return false }
            defer { close(fd) }
            var addr = sockaddr_in()
            addr.sin_family = sa_family_t(AF_INET)
            addr.sin_port = in_port_t(UInt16(port).bigEndian)
            addr.sin_addr.s_addr = inet_addr("127.0.0.1")
            let r = withUnsafePointer(to: &addr) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { connect(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) } }
            return r == 0
        }.value
    }
}
