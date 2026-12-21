import CryptoKit
import Darwin
import Foundation
import Security
import SQLite3

/// Prepared measurement only. A valid local manifest does not establish Grid readiness.
enum Stage0RuntimeProvenance {
    static let environmentKey = "NOESIS_STAGE0_PROVENANCE_FILE"
    static let stateEnvironmentKey = "NOESIS_STAGE0_STATE_FILE"
    static let manifestName = "stage0-runtime-provenance.json"
    static let signatureName = "stage0-runtime-provenance.sig"
    static let domain = Data("NOESIS-STAGE0-RUNTIME-PROVENANCE-v1\n".utf8)
    static let maxManifestBytes = 64 * 1024

    struct Artifact: Codable, Equatable {
        let sha256: String
        let bytes: UInt64
        var valid: Bool { Stage0RuntimeProvenance.hex(sha256, count: 64) && bytes > 0 && bytes <= 9_007_199_254_740_991 }
    }
    struct Artifacts: Decodable {
        let grid: Artifact, rust: Artifact, python: Artifact
    }
    struct Release: Decodable {
        let gitCommit: String, gitTree: String, policyDigest: String, privacyDigest: String
        let artifacts: Artifacts
    }
    struct PythonInstall: Decodable {
        let sourceTree: String, venvTree: String, baseTree: String
        let interpreter: Artifact
    }
    struct Manifest: Decodable {
        let format: Int
        let release: Release
        let pythonInstall: PythonInstall
    }
    struct RustProof {
        let manifestFile: URL
        let program: String
        let measured: Artifact
    }

    static func hex(_ text: String, count: Int) -> Bool {
        text.utf8.count == count && text.utf8.allSatisfy { (48...57).contains($0) || (97...102).contains($0) }
    }
    private static func exactKeys(_ value: Any?, _ keys: Set<String>) -> [String: Any]? {
        guard let object = value as? [String: Any], Set(object.keys) == keys else { return nil }
        return object
    }
    static func verify(_ bytes: Data, signature: Data, publicKey: Data) -> Manifest? {
        guard bytes.count <= maxManifestBytes, bytes.starts(with: domain),
              BrainRelease.verify(archive: bytes, signature: signature, publicKey: publicKey) else { return nil }
        let json = Data(bytes.dropFirst(domain.count))
        guard let object = try? JSONSerialization.jsonObject(with: json),
              let canonical = try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys, .withoutEscapingSlashes]), canonical == json,
              let root = exactKeys(object, ["format","release","pythonInstall"]),
              let identity = exactKeys(root["release"], ["gitCommit","gitTree","policyDigest","privacyDigest","artifacts"]),
              let artifacts = exactKeys(identity["artifacts"], ["grid","rust","python"]),
              let python = exactKeys(root["pythonInstall"], ["sourceTree","venvTree","baseTree","interpreter"]),
              (Array(artifacts.values) + [python["interpreter"] as Any]).allSatisfy({ exactKeys($0, ["sha256","bytes"]) != nil }),
              let manifest = try? JSONDecoder().decode(Manifest.self, from: json), manifest.format == 1 else { return nil }
        let r = manifest.release, p = manifest.pythonInstall
        guard [r.gitCommit,r.gitTree].allSatisfy({ hex($0,count:40) && $0.contains(where:{$0 != "0"}) }),
              [r.policyDigest,r.privacyDigest,p.sourceTree,p.venvTree,p.baseTree].allSatisfy({hex($0,count:64)}),
              [r.artifacts.grid,r.artifacts.rust,r.artifacts.python,p.interpreter].allSatisfy(\.valid),
              Set([r.artifacts.grid.sha256,r.artifacts.rust.sha256,r.artifacts.python.sha256]).count == 3 else { return nil }
        return manifest
    }
    static func artifact(_ data: Data) -> Artifact {
        Artifact(sha256: BrainRelease.sha256Hex(data), bytes: UInt64(data.count))
    }
    private static func same(_ a: stat, _ b: stat) -> Bool {
        a.st_dev == b.st_dev && a.st_ino == b.st_ino && a.st_size == b.st_size && a.st_mode == b.st_mode &&
        a.st_mtimespec.tv_sec == b.st_mtimespec.tv_sec && a.st_mtimespec.tv_nsec == b.st_mtimespec.tv_nsec &&
        a.st_ctimespec.tv_sec == b.st_ctimespec.tv_sec && a.st_ctimespec.tv_nsec == b.st_ctimespec.tv_nsec
    }
    static func measureExecutable(_ path: String) -> Artifact? { measureFile(path, executable: true) }
    private static func measureFile(_ path: String, executable: Bool) -> Artifact? {
        let fd = open(path, O_RDONLY | O_NOFOLLOW)
        guard fd >= 0 else { return nil }
        let file = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        var a = stat()
        guard fstat(fd,&a) == 0, a.st_mode & S_IFMT == S_IFREG, (!executable || a.st_mode & 0o111 != 0), a.st_size >= 0 else { return nil }
        var hash = SHA256()
        var length: UInt64 = 0
        do {
            while let bytes = try file.read(upToCount: 64 * 1024), !bytes.isEmpty {
                hash.update(data: bytes)
                length += UInt64(bytes.count)
            }
        } catch { return nil }
        var b = stat(), c = stat()
        guard fstat(fd,&b) == 0,lstat(path,&c) == 0,same(a,b),same(b,c),length == UInt64(a.st_size) else { return nil }
        return Artifact(sha256: hash.finalize().map {String(format:"%02x",$0)}.joined(), bytes: length)
    }
    private static func canonicalPath(_ path: String) -> String? {
        guard let resolved = realpath(path,nil) else {return nil}
        defer {free(resolved)}
        return String(cString:resolved)
    }
    private static func relative(_ path: String, root: String) -> String? {
        let prefix = root + "/"
        guard path.hasPrefix(prefix) else { return nil }
        return String(path.dropFirst(prefix.count))
    }
    /// Same canonical relative rows as the Python runtime measurement. This independent installer
    /// check runs before any candidate interpreter is used for the smoke test.
    static func treeHash(_ root: URL, skipVenv: Bool = false, base: URL? = nil) -> String? {
        let fm = FileManager.default
        var rootBefore=stat(), rootAfter=stat()
        guard lstat(root.path,&rootBefore)==0,rootBefore.st_mode & S_IFMT == S_IFDIR,
              let canonicalRoot=canonicalPath(root.path) else {return nil}
        let basePath=base.flatMap { canonicalPath($0.path) }
        var rows: [[Any]] = []
        func scan(_ directory: URL) throws {
            let entries = try fm.contentsOfDirectory(at: directory,includingPropertiesForKeys:nil,options:[])
            for url in entries {
                guard let path = relative(url.path,root:canonicalRoot),
                      path.utf8.allSatisfy({ $0 >= 32 && $0 < 127 }) else { throw CocoaError(.fileReadCorruptFile) }
                if skipVenv && path == ".venv" { continue }
                var a = stat()
                guard lstat(url.path,&a)==0 else {throw CocoaError(.fileReadCorruptFile)}
                let mode = Int(a.st_mode & 0o7777)
                switch a.st_mode & S_IFMT {
                case S_IFDIR:
                    rows.append([path,"directory",mode])
                    try scan(url)
                case S_IFREG:
                    guard let identity=measureFile(url.path,executable:false) else {throw CocoaError(.fileReadCorruptFile)}
                    rows.append([path,"file",mode,identity.bytes,identity.sha256])
                case S_IFLNK:
                    var info=stat()
                    guard let target=canonicalPath(url.path),lstat(target,&info)==0,info.st_mode & S_IFMT == S_IFREG else {throw CocoaError(.fileReadCorruptFile)}
                    if let alias=relative(target,root:canonicalRoot) { rows.append([path,"alias","self/"+alias]) }
                    else if let basePath,let alias=relative(target,root:basePath),
                            path.range(of:#"^bin/python(?:[0-9]+(?:\.[0-9]+)?)?$"#,options:.regularExpression) != nil {
                        rows.append([path,"alias","base/"+alias])
                    } else {throw CocoaError(.fileReadCorruptFile)}
                default: throw CocoaError(.fileReadCorruptFile)
                }
                var b=stat()
                guard lstat(url.path,&b)==0,same(a,b) else {throw CocoaError(.fileReadCorruptFile)}
            }
        }
        do {
            try scan(URL(fileURLWithPath:canonicalRoot,isDirectory:true))
            guard lstat(root.path,&rootAfter)==0,same(rootBefore,rootAfter) else{return nil}
            rows.sort { ($0[0] as! String) < ($1[0] as! String) }
            let encoded=try JSONSerialization.data(withJSONObject:rows,options:[.sortedKeys,.withoutEscapingSlashes])
            return BrainRelease.sha256Hex(encoded)
        } catch {return nil}
    }
    static func pythonInstallMatches(_ manifest: Manifest, source: URL, managedPythonRoot: URL) -> Bool {
        let venv=source.appendingPathComponent(".venv",isDirectory:true)
        let python=venv.appendingPathComponent("bin/python")
        guard let binaryPath=canonicalPath(python.path),let managed=canonicalPath(managedPythonRoot.path) else{return false}
        let binary=URL(fileURLWithPath:binaryPath)
        let base=binary.deletingLastPathComponent().deletingLastPathComponent()
        guard relative(base.path,root:managed) != nil,
              measureExecutable(binary.path)==manifest.pythonInstall.interpreter,
              FileManager.default.fileExists(atPath:source.appendingPathComponent("uv.lock").path),
              FileManager.default.fileExists(atPath:source.appendingPathComponent("pyproject.toml").path),
              treeHash(source,skipVenv:true)==manifest.pythonInstall.sourceTree,
              treeHash(venv,base:base)==manifest.pythonInstall.venvTree,
              treeHash(base)==manifest.pythonInstall.baseTree else{return false}
        return true
    }
    static func readSmall(_ path: URL, limit: Int) -> Data? {
        let fd = open(path.path,O_RDONLY | O_NOFOLLOW)
        guard fd >= 0 else { return nil }
        let file = FileHandle(fileDescriptor:fd,closeOnDealloc:true)
        var a = stat(), b = stat()
        guard fstat(fd,&a)==0, a.st_mode & S_IFMT == S_IFREG, a.st_size >= 0, a.st_size <= limit,
              let data = try? file.read(upToCount: limit+1), data.count == a.st_size,
              fstat(fd,&b)==0,same(a,b) else { return nil }
        return data
    }
    /// Production caller only supplies the sibling executable inside the actual app bundle.
    static func rustProof(program: String, appExecutable: URL?, resources: URL?, publicKey: Data?) -> RustProof? {
        guard let appExecutable,let resources,let publicKey,
              program == appExecutable.deletingLastPathComponent().appendingPathComponent(BrainLaunch.rustProgramName).path else { return nil }
        let file = resources.appendingPathComponent(manifestName)
        guard let bytes=readSmall(file,limit:maxManifestBytes),
              let signature=readSmall(resources.appendingPathComponent(signatureName),limit:64),
              let manifest=verify(bytes,signature:signature,publicKey:publicKey),
              let measured=measureExecutable(program), measured==manifest.release.artifacts.rust else { return nil }
        return RustProof(manifestFile:file,program:program,measured:measured)
    }
    enum StateDisposition: Equatable { case firstInstall, existing, hold }
    // P-MACSTAGE0-01: Keychain must explicitly establish the single first installation.
    static func stateDisposition(marker: OSStatus, exists: Bool, privateFile: Bool, confirmedAbsent: Bool) -> StateDisposition {
        if marker == errSecSuccess { return exists && privateFile ? .existing : .hold }
        if marker == errSecItemNotFound && !exists && confirmedAbsent { return .firstInstall }
        return .hold
    }
    /// Installation-wide mark shared by every Nous and engine. The Keychain
    /// migration flag is created only once, before SQLite initialization. A missing
    /// database after that point holds activation even across app updates.
    static func activationState(_ proof: RustProof, directory: URL, publicKey: Data) -> URL? {
        let envelope = proof.manifestFile.deletingLastPathComponent().appendingPathComponent("stage0-release.json")
        let signature = envelope.deletingLastPathComponent().appendingPathComponent("stage0-release.sig")
        guard let bytes = readSmall(envelope, limit: 2 * 1024 * 1024),
              bytes.starts(with: Data("NOESIS-STAGE0-RELEASE-v1\n".utf8)),
              let sig = readSmall(signature, limit: 64), BrainRelease.verify(archive: bytes, signature: sig, publicKey: publicKey)
        else { return nil }
        let path = directory.appendingPathComponent("stage0-release.sqlite")
        let query: [CFString: Any] = [kSecClass: kSecClassGenericPassword,
                                      kSecAttrAccount: "stage0-state-created", kSecAttrService: "com.noesiis.nous.release"]
        let status = SecItemCopyMatching(query as CFDictionary, nil)
        var existing = stat()
        let exists=lstat(path.path,&existing)==0
        let absent = !exists && errno == ENOENT
        switch stateDisposition(marker:status,exists:exists,privateFile:exists && existing.st_mode & S_IFMT == S_IFREG && existing.st_mode & 0o077 == 0,confirmedAbsent:absent) {
        case .existing: return path
        case .hold: return nil
        case .firstInstall: break
        }
        var marker = query
        marker[kSecValueData] = Data("initialized".utf8)
        guard SecItemAdd(marker as CFDictionary, nil) == errSecSuccess else { return nil }
        let fd = open(path.path, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0o600)
        guard fd >= 0 else { return nil }
        let synced = fsync(fd) == 0
        close(fd)
        guard synced else { return nil }
        var db: OpaquePointer?
        guard sqlite3_open_v2(path.path, &db, SQLITE_OPEN_READWRITE | SQLITE_OPEN_NOFOLLOW, nil) == SQLITE_OK else {
            sqlite3_close(db)
            return nil
        }
        defer { sqlite3_close(db) }
        let schema = """
        PRAGMA synchronous=FULL;
        BEGIN IMMEDIATE;
        CREATE TABLE stage0_release_highwater (singleton INTEGER PRIMARY KEY CHECK (singleton=1), revision INTEGER NOT NULL CHECK (revision>=0 AND revision<=9007199254740991), envelope_sha256 TEXT, CHECK ((revision=0 AND envelope_sha256 IS NULL) OR (revision>0 AND envelope_sha256 IS NOT NULL AND length(envelope_sha256)=64)));
        INSERT INTO stage0_release_highwater VALUES(1,0,NULL);
        COMMIT;
        """
        guard sqlite3_exec(db, schema, nil, nil, nil) == SQLITE_OK else { return nil }
        let parent = open(directory.path, O_RDONLY | O_DIRECTORY)
        guard parent >= 0 else { return nil }
        defer { close(parent) }
        return fsync(parent) == 0 ? path : nil
    }
    private static func codeHash(_ code: SecStaticCode) -> Data? {
        var info: CFDictionary?
        guard SecCodeCopySigningInformation(code,SecCSFlags(rawValue:kSecCSSigningInformation),&info)==errSecSuccess else{return nil}
        return (info as? [String:Any])?[kSecCodeInfoUnique as String] as? Data
    }
    /// After launch, validate the actual child code and its matching measured signed file.
    static func runningMatches(_ proof: RustProof,pid: Int32) -> Bool {
        guard measureExecutable(proof.program)==proof.measured else{return false}
        #if arch(arm64)
        let architecture = "arm64"
        #else
        let architecture = "x86_64"
        #endif
        var dynamic: SecCode?, running: SecStaticCode?, disk: SecStaticCode?
        guard SecCodeCopyGuestWithAttributes(nil,[kSecGuestAttributePid:pid] as CFDictionary,SecCSFlags(),&dynamic)==errSecSuccess,
              let dynamic,SecCodeCheckValidity(dynamic,SecCSFlags(),nil)==errSecSuccess,
              SecCodeCopyStaticCode(dynamic,SecCSFlags(),&running)==errSecSuccess,let running,
              SecStaticCodeCreateWithPathAndAttributes(URL(fileURLWithPath:proof.program) as CFURL,SecCSFlags(),[kSecCodeAttributeArchitecture:architecture] as CFDictionary,&disk)==errSecSuccess,let disk,
              SecStaticCodeCheckValidity(disk,SecCSFlags(rawValue:kSecCSStrictValidate),nil)==errSecSuccess,
              let actual=codeHash(running),actual==codeHash(disk) else{return false}
        return measureExecutable(proof.program)==proof.measured
    }
}
