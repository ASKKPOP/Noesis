import Foundation

/// Downloads, verifies and installs the Brain by itself (BrainRelease has the rules). Each version
/// lives in its own folder under Application Support/Nous/brains/<tag>/brain, with its own Python
/// environment made by the pinned uv. Nothing changes the Brain in use until a new one is fully
/// installed: any failure leaves the current Brain exactly as it was (P-BRAININST-04).
@MainActor
final class BrainInstaller: ObservableObject {
    enum Phase: Equatable {
        case idle
        case working(String)
        case installed(String)
        case updateAvailable(String)
        case failed(String)
    }
    @Published private(set) var phase: Phase = .idle

    private let base = AppFiles.directory
    private var brains: URL { base.appendingPathComponent("brains", isDirectory: true) }
    private var uvPath: URL { base.appendingPathComponent("bin/uv") }

    struct Installed: Equatable { let tag: String; let brainDir: String }

    /// The newest published Brain release, or nil when there is none or the network is down.
    func latest() async -> BrainRelease.GitHubRelease? {
        guard let url = URL(string: "https://api.github.com/repos/\(BrainRelease.repo)/releases?per_page=50") else { return nil }
        var req = URLRequest(url: url)
        req.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
        guard let (data, resp) = try? await URLSession.shared.data(for: req),
              (resp as? HTTPURLResponse)?.statusCode == 200,
              let releases = try? JSONDecoder().decode([BrainRelease.GitHubRelease].self, from: data) else { return nil }
        return BrainRelease.newest(releases)
    }

    /// Look for a newer Brain than `installedTag` without installing it.
    func check(installedTag: String) async {
        guard let r = await latest() else { return }
        if BrainRelease.isNewer(r.tag_name, than: installedTag) { phase = .updateAvailable(r.tag_name) }
        else if !installedTag.isEmpty { phase = .installed(installedTag) }
    }

    /// Install the newest Brain. Returns where it is on success; nil (with `phase` saying why) otherwise.
    func installLatest() async -> Installed? {
        phase = .working("Looking for the latest Brain…")
        guard let release = await latest() else { return fail("No Brain release could be found. Check the internet connection and try again.") }
        guard let publicKey = BrainRelease.publicKey, publicKey.count == 32 else { return fail("This app has no release key; it cannot check a Brain.") }
        guard let archiveURL = release.assets.first(where: { $0.name == BrainRelease.archiveName }).flatMap({ URL(string: $0.browser_download_url) }),
              let sigURL = release.assets.first(where: { $0.name == BrainRelease.signatureName }).flatMap({ URL(string: $0.browser_download_url) })
        else { return fail("The release \(release.tag_name) is missing a file.") }

        phase = .working("Downloading Brain \(release.tag_name)…")
        guard let (archive, r1) = try? await URLSession.shared.data(from: archiveURL), (r1 as? HTTPURLResponse)?.statusCode == 200,
              let (signature, r2) = try? await URLSession.shared.data(from: sigURL), (r2 as? HTTPURLResponse)?.statusCode == 200
        else { return fail("The download did not finish. Try again.") }

        phase = .working("Checking the signature…")
        guard BrainRelease.verify(archive: archive, signature: signature, publicKey: publicKey) else {
            return fail("The download is not signed by Noēsis. It was not installed.")
        }

        phase = .working("Unpacking…")
        let fm = FileManager.default
        try? fm.createDirectory(at: brains, withIntermediateDirectories: true)
        let staging = brains.appendingPathComponent(".staging-\(release.tag_name)-\(UUID().uuidString)", isDirectory: true)
        let target = brains.appendingPathComponent(release.tag_name, isDirectory: true)
        defer { try? fm.removeItem(at: staging) }
        do { try fm.createDirectory(at: staging, withIntermediateDirectories: true) } catch { return fail("Could not make a folder for the Brain.") }
        let archiveFile = staging.appendingPathComponent(BrainRelease.archiveName)
        do { try archive.write(to: archiveFile) } catch { return fail("Could not save the download.") }
        let listing = await Self.run("/usr/bin/tar", ["-tzf", archiveFile.path])
        guard listing.status == 0, BrainRelease.entriesAreSafe(listing.output.split(whereSeparator: \.isNewline).map(String.init)) else {
            return fail("The Brain archive has files outside its folder. It was not installed.")
        }
        guard await Self.run("/usr/bin/tar", ["-xzf", archiveFile.path, "-C", staging.path]).status == 0 else { return fail("Could not unpack the Brain.") }
        // Retain the exact signed archive independently of the extracted source.
        // Optional paired proof is accepted only for these bytes; the Python runtime must
        // still measure its actual installed source, environment and interpreter.
        let provenance = staging.appendingPathComponent("provenance",isDirectory:true)
        do {
            try fm.createDirectory(at:provenance,withIntermediateDirectories:false)
            try fm.moveItem(at:archiveFile,to:provenance.appendingPathComponent(BrainRelease.archiveName))
            try signature.write(to:provenance.appendingPathComponent(BrainRelease.signatureName),options:.atomic)
        } catch { return fail("Could not retain the verified Brain release.") }
        if let manifestAsset=release.assets.first(where:{$0.name==Stage0RuntimeProvenance.manifestName}),
           let sigAsset=release.assets.first(where:{$0.name==Stage0RuntimeProvenance.signatureName}),
           let manifestURL=URL(string:manifestAsset.browser_download_url),let signatureURL=URL(string:sigAsset.browser_download_url),
           let (manifestBytes,mResponse)=try? await URLSession.shared.data(from:manifestURL),(mResponse as? HTTPURLResponse)?.statusCode==200,
           let (manifestSignature,sResponse)=try? await URLSession.shared.data(from:signatureURL),(sResponse as? HTTPURLResponse)?.statusCode==200,
           let manifest=Stage0RuntimeProvenance.verify(manifestBytes,signature:manifestSignature,publicKey:publicKey),
           manifest.release.artifacts.python==Stage0RuntimeProvenance.artifact(archive) {
            do {
                try manifestBytes.write(to:provenance.appendingPathComponent(Stage0RuntimeProvenance.manifestName),options:.atomic)
                try manifestSignature.write(to:provenance.appendingPathComponent(Stage0RuntimeProvenance.signatureName),options:.atomic)
            } catch {
                return fail("Could not retain the paired Brain release proof.")
            }
        }

        phase = .working("Getting Python ready…")
        guard let uv = await ensureUv() else { return nil }
        let brainDir = staging.appendingPathComponent("brain", isDirectory: true)
        var env = ProcessInfo.processInfo.environment
        env["UV_PYTHON_INSTALL_DIR"] = base.appendingPathComponent("python").path
        env["UV_CACHE_DIR"] = base.appendingPathComponent("uv-cache").path
        env["UV_PYTHON_PREFERENCE"] = "only-managed"
        // Non-editable: the Brain's code is copied into its own .venv, so the folder can be moved
        // into place afterwards (an editable install would point back at this staging folder).
        let sync = await Self.run(uv, BrainRelease.syncArguments, cwd: brainDir.path, env: env)
        guard sync.status == 0 else { return fail("Setting up the Brain's Python failed: \(sync.output.suffix(300))") }

        // Only now does the new Brain replace anything, and only once it starts from its final folder.
        let managedPythonRoot = base.appendingPathComponent("python",isDirectory:true)
        let placed = await Self.place(staging: staging, target: target) { dir in
            let proof=dir.appendingPathComponent("provenance",isDirectory:true)
            let manifestFile=proof.appendingPathComponent(Stage0RuntimeProvenance.manifestName)
            let signatureFile=proof.appendingPathComponent(Stage0RuntimeProvenance.signatureName)
            let source=dir.appendingPathComponent("brain",isDirectory:true)
            if fm.fileExists(atPath:manifestFile.path) {
                let verified=Stage0RuntimeProvenance.readSmall(manifestFile,limit:Stage0RuntimeProvenance.maxManifestBytes)
                    .flatMap { bytes in Stage0RuntimeProvenance.readSmall(signatureFile,limit:64)
                        .flatMap { Stage0RuntimeProvenance.verify(bytes,signature:$0,publicKey:publicKey) } }
                if verified.map({ Stage0RuntimeProvenance.pythonInstallMatches($0,source:source,managedPythonRoot:managedPythonRoot) }) != true {
                    // Legacy package stays installable, but no wrong environment retains paired readiness proof.
                    do {try fm.removeItem(at:manifestFile);try fm.removeItem(at:signatureFile)}
                    catch {return false}
                }
            }
            let python = source.appendingPathComponent(".venv/bin/python").path
            return await Self.run(python, ["-I", "-B", "-c", "import noesis_brain"], cwd: dir.path).status == 0
        }
        guard placed else { return fail("The installed Brain did not start from its folder, so nothing was changed.") }
        phase = .installed(release.tag_name)
        return Installed(tag: release.tag_name, brainDir: target.appendingPathComponent("brain").path)
    }

    /// Move `staging` to `target` and keep it only if `works(target)` (P-BRAININST-04): a copy
    /// already at `target` is set aside first and put back when anything fails, so on `false`
    /// the folders are exactly as they were (minus `staging`, which the caller removes).
    nonisolated static func place(staging: URL, target: URL, works: (URL) async -> Bool) async -> Bool {
        let fm = FileManager.default
        let aside = target.deletingLastPathComponent()
            .appendingPathComponent(".old-\(target.lastPathComponent)-\(UUID().uuidString)", isDirectory: true)
        let hadOld = fm.fileExists(atPath: target.path)
        if hadOld { do { try fm.moveItem(at: target, to: aside) } catch { return false } }
        func restore() {
            try? fm.removeItem(at: target)
            if hadOld { try? fm.moveItem(at: aside, to: target) }
        }
        do { try fm.moveItem(at: staging, to: target) } catch { restore(); return false }
        guard await works(target) else { restore(); return false }
        if hadOld { try? fm.removeItem(at: aside) }
        return true
    }

    /// The pinned uv, downloaded once and checked against its SHA-256.
    private func ensureUv() async -> String? {
        let fm = FileManager.default
        if fm.isExecutableFile(atPath: uvPath.path),
           (await Self.run(uvPath.path, ["--version"])).output.contains(UvPin.version) { return uvPath.path }
        guard let url = URL(string: UvPin.url), let (data, resp) = try? await URLSession.shared.data(from: url),
              (resp as? HTTPURLResponse)?.statusCode == 200 else { return fail("Could not download uv (the Python installer).") }
        guard BrainRelease.sha256Hex(data) == UvPin.sha256 else { return fail("The uv download does not match its known checksum. It was not used.") }
        let tmp = fm.temporaryDirectory.appendingPathComponent("nous-uv-\(UUID().uuidString)", isDirectory: true)
        defer { try? fm.removeItem(at: tmp) }
        try? fm.createDirectory(at: tmp, withIntermediateDirectories: true)
        let tgz = tmp.appendingPathComponent("uv.tar.gz")
        guard (try? data.write(to: tgz)) != nil,
              await Self.run("/usr/bin/tar", ["-xzf", tgz.path, "-C", tmp.path]).status == 0 else { return fail("Could not unpack uv.") }
        let extracted = tmp.appendingPathComponent("uv-aarch64-apple-darwin/uv")
        try? fm.createDirectory(at: uvPath.deletingLastPathComponent(), withIntermediateDirectories: true)
        try? fm.removeItem(at: uvPath)
        guard (try? fm.copyItem(at: extracted, to: uvPath)) != nil else { return fail("Could not install uv.") }
        try? fm.setAttributes([.posixPermissions: 0o755], ofItemAtPath: uvPath.path)
        return uvPath.path
    }

    private func fail<T>(_ why: String) -> T? { phase = .failed(why); return nil }

    /// Run a program to the end; output is stdout and stderr together, read as it comes (a full
    /// pipe would otherwise stall a talkative program such as `uv sync`).
    nonisolated static func run(_ exe: String, _ args: [String], cwd: String? = nil, env: [String: String]? = nil) async -> (status: Int32, output: String) {
        await withCheckedContinuation { cont in
            let p = Process()
            p.executableURL = URL(fileURLWithPath: exe)
            p.arguments = args
            if let cwd { p.currentDirectoryURL = URL(fileURLWithPath: cwd) }
            if let env { p.environment = env }
            let pipe = Pipe()
            p.standardOutput = pipe
            p.standardError = pipe
            let buffer = OutputBuffer()
            pipe.fileHandleForReading.readabilityHandler = { h in buffer.append(h.availableData) }
            p.terminationHandler = { proc in
                pipe.fileHandleForReading.readabilityHandler = nil
                buffer.append(pipe.fileHandleForReading.readDataToEndOfFile())
                cont.resume(returning: (proc.terminationStatus, buffer.text))
            }
            do { try p.run() } catch {
                pipe.fileHandleForReading.readabilityHandler = nil
                cont.resume(returning: (-1, error.localizedDescription))
            }
        }
    }
}

/// Output gathered from a running program, safe to append from the pipe's handler thread.
private final class OutputBuffer: @unchecked Sendable {
    private var data = Data()
    private let lock = NSLock()
    func append(_ d: Data) { lock.lock(); data.append(d); lock.unlock() }
    var text: String { lock.lock(); defer { lock.unlock() }; return String(data: data, encoding: .utf8) ?? "" }
}

