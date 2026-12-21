//! Local release identity comes from the pinned, independently signed paired build manifest.
use super::*;
use std::io::Read;
use std::os::unix::fs::MetadataExt;

const PROVENANCE_DOMAIN: &[u8] = b"NOESIS-STAGE0-RUNTIME-PROVENANCE-v1\n";
const MANIFEST_MAX: u64 = 64 * 1024;

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct PythonInstall {
    source_tree: String,
    venv_tree: String,
    base_tree: String,
    interpreter: ArtifactIdentity,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Manifest {
    format: u8,
    release: ReleaseIdentity,
    python_install: PythonInstall,
}
fn verify_manifest(bytes: &[u8], signature: &[u8], key: &[u8; 32]) -> Option<Manifest> {
    if bytes.len() as u64 > MANIFEST_MAX || !bytes.starts_with(PROVENANCE_DOMAIN) {
        return None;
    }
    VerifyingKey::from_bytes(key)
        .ok()?
        .verify_strict(bytes, &Signature::from_slice(signature).ok()?)
        .ok()?;
    let body = &bytes[PROVENANCE_DOMAIN.len()..];
    let mut value: serde_json::Value = serde_json::from_slice(body).ok()?;
    value.sort_all_objects();
    if serde_json::to_vec(&value).ok()? != body {
        return None;
    }
    let manifest: Manifest = serde_json::from_value(value).ok()?;
    let p = &manifest.python_install;
    if manifest.format != 1
        || !exact_generated(&manifest.release)
        || ![
            &p.source_tree,
            &p.venv_tree,
            &p.base_tree,
            &p.interpreter.sha256,
        ]
        .iter()
        .all(|h| hash(h))
        || !positive(p.interpreter.bytes)
    {
        return None;
    }
    Some(manifest)
}

fn unchanged(a: &fs::Metadata, b: &fs::Metadata) -> bool {
    a.dev() == b.dev()
        && a.ino() == b.ino()
        && a.size() == b.size()
        && a.mtime() == b.mtime()
        && a.mtime_nsec() == b.mtime_nsec()
        && a.ctime() == b.ctime()
        && a.ctime_nsec() == b.ctime_nsec()
}
fn measure_file(path: &Path, kernel_exe: bool) -> Option<ArtifactIdentity> {
    let mut options = fs::OpenOptions::new();
    options.read(true);
    if !kernel_exe {
        options.custom_flags(libc::O_NOFOLLOW);
    }
    let mut file = options.open(path).ok()?;
    let before = file.metadata().ok()?;
    if !before.is_file() || !positive(before.len()) || before.mode() & 0o111 == 0 {
        return None;
    }
    let mut hasher = Sha256::new();
    let mut bytes = 0u64;
    let mut buffer = [0u8; 64 * 1024];
    loop {
        let n = file.read(&mut buffer).ok()?;
        if n == 0 {
            break;
        }
        bytes = bytes.checked_add(n as u64)?;
        hasher.update(&buffer[..n]);
    }
    let after = file.metadata().ok()?;
    if bytes != before.len()
        || !unchanged(&before, &after)
        || !unchanged(&after, &fs::metadata(path).ok()?)
    {
        return None;
    }
    Some(ArtifactIdentity {
        sha256: format!("{:x}", hasher.finalize()),
        bytes,
    })
}
pub(super) fn read_small(path: &Path, max: u64) -> Option<Vec<u8>> {
    let file = fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW)
        .open(path)
        .ok()?;
    let metadata = file.metadata().ok()?;
    if !metadata.is_file() || metadata.len() > max {
        return None;
    }
    let mut result = Vec::new();
    file.take(max + 1).read_to_end(&mut result).ok()?;
    (result.len() as u64 <= max).then_some(result)
}
/// The runtime cannot be given a claimed digest. It measures the running executable itself.
pub struct MeasuredRustRelease {
    identity: ReleaseIdentity,
    measured: ArtifactIdentity,
}
impl MeasuredRustRelease {
    pub(super) fn identity(&self) -> &ReleaseIdentity { &self.identity }
    pub fn context(self, joined_grid: String, grid: GridReleaseProof) -> TrustedReleaseContext {
        TrustedReleaseContext {
            identity: self.identity,
            measured_rust_artifact: self.measured,
            joined_grid,
            grid,
        }
    }
}
fn measured(
    bytes: &[u8],
    signature: &[u8],
    key: &[u8; 32],
    artifact: ArtifactIdentity,
) -> Option<MeasuredRustRelease> {
    let manifest = verify_manifest(bytes, signature, key)?;
    if manifest.release.artifacts.rust != artifact {
        return None;
    }
    Some(MeasuredRustRelease {
        identity: manifest.release,
        measured: artifact,
    })
}
/// Linux uses the kernel's executing inode. The Mac launcher checks signed bundled bytes before
/// starting the child; the runtime measures its canonical OS-reported executable path again.
pub fn measured_current_release() -> Option<MeasuredRustRelease> {
    let manifest_path = PathBuf::from(std::env::var_os("NOESIS_STAGE0_PROVENANCE_FILE")?);
    let signature_path = manifest_path.with_file_name("stage0-runtime-provenance.sig");
    let bytes = read_small(&manifest_path, MANIFEST_MAX)?;
    let signature = read_small(&signature_path, 64)?;
    let executable = std::env::current_exe().ok()?;
    #[cfg(target_os = "linux")]
    let artifact = measure_file(Path::new("/proc/self/exe"), true)?;
    #[cfg(target_os = "macos")]
    let artifact = {
        if !darwin::matches_running_code(&executable) {
            return None;
        }
        let artifact = measure_file(&executable, false)?;
        if !darwin::matches_running_code(&executable) {
            return None;
        }
        artifact
    };
    #[cfg(not(any(target_os = "linux", target_os = "macos")))]
    let artifact = return None;
    #[cfg(target_os = "linux")]
    let _ = executable;
    measured(&bytes, &signature, &KEY, artifact)
}

#[cfg(target_os = "macos")]
mod darwin {
    use std::{ffi::c_void, os::unix::ffi::OsStrExt, path::Path, ptr};
    type CfRef = *const c_void;
    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        fn CFRelease(value: CfRef);
        fn CFEqual(a: CfRef, b: CfRef) -> u8;
        fn CFDictionaryGetValue(dictionary: CfRef, key: CfRef) -> CfRef;
        fn CFURLCreateFromFileSystemRepresentation(
            allocator: CfRef,
            path: *const u8,
            len: isize,
            directory: u8,
        ) -> CfRef;
    }
    #[link(name = "Security", kind = "framework")]
    extern "C" {
        fn SecCodeCopySelf(flags: u32, result: *mut CfRef) -> i32;
        fn SecCodeCheckValidity(code: CfRef, flags: u32, requirement: CfRef) -> i32;
        fn SecCodeCopyStaticCode(code: CfRef, flags: u32, result: *mut CfRef) -> i32;
        fn SecStaticCodeCreateWithPath(url: CfRef, flags: u32, result: *mut CfRef) -> i32;
        fn SecStaticCodeCheckValidity(code: CfRef, flags: u32, requirement: CfRef) -> i32;
        fn SecCodeCopySigningInformation(code: CfRef, flags: u32, result: *mut CfRef) -> i32;
        static kSecCodeInfoUnique: CfRef;
    }
    struct Owned(CfRef);
    impl Owned {
        fn output(call: impl FnOnce(*mut CfRef) -> i32) -> Option<Self> {
            let mut result = ptr::null();
            (call(&mut result) == 0 && !result.is_null()).then_some(Self(result))
        }
    }
    impl Drop for Owned {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe {
                    CFRelease(self.0);
                }
            }
        }
    }
    /// Both the running code and the static file must be valid and have the same CodeDirectory
    /// identity; a replacement file cannot supply provenance for an earlier executable.
    pub(super) fn matches_running_code(path: &Path) -> bool {
        let verify = || -> Option<()> {
            let raw = path.as_os_str().as_bytes();
            let url = unsafe {
                CFURLCreateFromFileSystemRepresentation(
                    ptr::null(),
                    raw.as_ptr(),
                    isize::try_from(raw.len()).ok()?,
                    0,
                )
            };
            if url.is_null() {
                return None;
            }
            let url = Owned(url);
            let running = Owned::output(|out| unsafe { SecCodeCopySelf(0, out) })?;
            if unsafe { SecCodeCheckValidity(running.0, 0, ptr::null()) } != 0 {
                return None;
            }
            let running_static =
                Owned::output(|out| unsafe { SecCodeCopyStaticCode(running.0, 0, out) })?;
            let disk = Owned::output(|out| unsafe { SecStaticCodeCreateWithPath(url.0, 0, out) })?;
            // kSecCSStrictValidate; kSecCSSigningInformation.
            if unsafe { SecStaticCodeCheckValidity(disk.0, 16, ptr::null()) } != 0 {
                return None;
            }
            let actual = Owned::output(|out| unsafe {
                SecCodeCopySigningInformation(running_static.0, 2, out)
            })?;
            let expected =
                Owned::output(|out| unsafe { SecCodeCopySigningInformation(disk.0, 2, out) })?;
            let a = unsafe { CFDictionaryGetValue(actual.0, kSecCodeInfoUnique) };
            let b = unsafe { CFDictionaryGetValue(expected.0, kSecCodeInfoUnique) };
            (!a.is_null() && !b.is_null() && unsafe { CFEqual(a, b) } != 0).then_some(())
        };
        verify().is_some()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use ed25519_dalek::{Signer, SigningKey};
    use proptest::prelude::*;
    use proptest::test_runner::{Config, RngAlgorithm, TestRng, TestRunner};
    use serde_json::{json, Value};
    fn runner(cases: u32) -> TestRunner {
        let seed = std::env::var("PBT_SEED")
            .ok()
            .and_then(|v| v.parse::<u64>().ok())
            .unwrap_or(1729);
        eprintln!("P-GOALPROVENANCE-01 seed={seed} cases={cases}");
        let mut bytes = [0; 32];
        bytes[..8].copy_from_slice(&seed.to_le_bytes());
        TestRunner::new_with_rng(
            Config {
                cases,
                failure_persistence: None,
                ..Config::default()
            },
            TestRng::from_seed(RngAlgorithm::ChaCha, &bytes),
        )
    }
    fn fixture(artifact: ArtifactIdentity) -> Value {
        json!({"format":1,"release":{"gitCommit":"1".repeat(40),"gitTree":"2".repeat(40),
          "policyDigest":sha(POLICY),"privacyDigest":sha(PRIVACY),"artifacts":{"grid":{"sha256":"3".repeat(64),"bytes":13},
          "python":{"sha256":"4".repeat(64),"bytes":14},"rust":artifact}},
          "pythonInstall":{"sourceTree":"a".repeat(64),"venvTree":"b".repeat(64),"baseTree":"c".repeat(64),
          "interpreter":{"sha256":"d".repeat(64),"bytes":9}}})
    }
    fn signed(mut manifest: Value, key: &SigningKey) -> (Vec<u8>, Vec<u8>) {
        manifest.sort_all_objects();
        let message = [PROVENANCE_DOMAIN, &serde_json::to_vec(&manifest).unwrap()].concat();
        let signature = key.sign(&message).to_bytes().to_vec();
        (message, signature)
    }
    #[test]
    fn p_goalprovenance_01_actual_file_and_manifest() {
        let key = SigningKey::from_bytes(&[7; 32]);
        let public = key.verifying_key().to_bytes();
        runner(1000)
            .run(&prop::collection::vec(any::<u8>(), 1..256), |bytes| {
                let folder = tempfile::tempdir().unwrap();
                let program = folder.path().join("noesis-brain");
                fs::write(&program, &bytes).unwrap();
                fs::set_permissions(&program, fs::Permissions::from_mode(0o755)).unwrap();
                let actual = measure_file(&program, false).unwrap();
                prop_assert_eq!(&actual.sha256, &sha(&bytes));
                let (manifest, signature) = signed(fixture(actual.clone()), &key);
                prop_assert!(measured(&manifest, &signature, &public, actual).is_some());
                let mut changed = bytes.clone();
                changed[0] ^= 1;
                fs::write(&program, &changed).unwrap();
                prop_assert!(measured(
                    &manifest,
                    &signature,
                    &public,
                    measure_file(&program, false).unwrap()
                )
                .is_none());
                let alias = folder.path().join("alias");
                std::os::unix::fs::symlink(&program, &alias).unwrap();
                prop_assert!(measure_file(&alias, false).is_none());
                Ok(())
            })
            .unwrap();
        runner(10000)
            .run(&(any::<u64>(), 0u8..5), |(nonce, mutation)| {
                let artifact = ArtifactIdentity {
                    sha256: sha(&nonce.to_le_bytes()),
                    bytes: 8,
                };
                let mut manifest = fixture(artifact.clone());
                if mutation == 1 {
                    manifest["pythonInstall"]["unknown"] = json!(true);
                }
                if mutation == 2 {
                    manifest["release"]["policyDigest"] = json!("0".repeat(64));
                }
                let (mut bytes, mut signature) = signed(manifest, &key);
                if mutation == 3 {
                    signature[0] ^= 1;
                }
                if mutation == 4 {
                    bytes.push(b' ');
                    signature = key.sign(&bytes).to_bytes().to_vec();
                }
                prop_assert_eq!(
                    measured(&bytes, &signature, &public, artifact).is_some(),
                    mutation == 0
                );
                Ok(())
            })
            .unwrap();
    }
    #[cfg(target_os = "macos")]
    #[test]
    fn running_macos_code_matches_actual_executable() {
        let exe = std::env::current_exe().unwrap();
        assert!(darwin::matches_running_code(&exe));
        assert!(!darwin::matches_running_code(Path::new("/usr/bin/true")));
        assert!(measure_file(&exe, false).is_some());
    }
}
