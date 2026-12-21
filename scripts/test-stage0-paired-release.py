"""P-PAIRPREP-01 and P-PAIRPREP-02: protected exact artifacts and evidence; no signer."""

import copy
import hashlib
import importlib.util
import io
import os
import random
import subprocess
import tarfile
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location(
    "pair", ROOT / "scripts/stage0-paired-release.py"
)
assert spec and spec.loader
pair = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pair)
COMMIT = "a" * 40
TREE = "b" * 40
HASH = "c" * 64
REPO = "fixture/noesis"
ENV = {
    "GITHUB_ACTIONS": "true",
    "GITHUB_REF": "refs/heads/main",
    "GITHUB_REF_PROTECTED": "true",
    "GITHUB_EVENT_NAME": "workflow_dispatch",
    "GITHUB_REPOSITORY": REPO,
    "GITHUB_SHA": COMMIT,
    "GITHUB_WORKFLOW_REF": f"{REPO}/{pair.WORKFLOW}@refs/heads/main",
    "GITHUB_WORKFLOW_SHA": COMMIT,
    "GITHUB_REPOSITORY_ID": "501",
    "GITHUB_RUN_ID": "123",
    "GITHUB_RUN_ATTEMPT": "1",
    "GITHUB_RUN_NUMBER": "5",
}
CTX = {**pair.protected_run(ENV), "gitTree": TREE}


def meta(kind="grid", artifact_id=321, digest=HASH):
    return {
        "id": artifact_id,
        "name": pair.artifact_name(kind, CTX),
        "expired": False,
        "digest": f"sha256:{digest}",
        "workflow_run": {
            "id": 123,
            "repository_id": 501,
            "head_repository_id": 501,
            "head_branch": "main",
            "head_sha": COMMIT,
        },
    }


def ci_row(workflow="tests.yml", number=11):
    return {
        "id": 456,
        "run_number": number,
        "run_attempt": 1,
        "head_sha": COMMIT,
        "head_branch": "main",
        "event": "push",
        "path": f".github/workflows/{workflow}",
        "head_repository": {"id": 501},
        "repository": {"id": 501},
        "status": "completed",
        "conclusion": "success",
    }


def oci(path, *, wrong_blob=False, wrong_label=False, extra=False):
    layer = b"actual synthetic layer bytes"
    config = pair.canonical(
        {
            "os": "linux",
            "architecture": "amd64",
            "config": {
                "Labels": {
                    "org.opencontainers.image.revision": "f" * 40
                    if wrong_label
                    else COMMIT,
                    "org.opencontainers.image.source": f"https://github.com/{REPO}",
                    "io.noesis.git-tree": TREE,
                }
            },
            "rootfs": {"type": "layers", "diff_ids": ["sha256:" + "e" * 64]},
        }
    )

    def descriptor(data, media):
        return {
            "mediaType": media,
            "size": len(data),
            "digest": "sha256:" + hashlib.sha256(data).hexdigest(),
        }

    cd = descriptor(config, "application/vnd.oci.image.config.v1+json")
    ld = descriptor(layer, "application/vnd.oci.image.layer.v1.tar+gzip")
    manifest = pair.canonical(
        {
            "schemaVersion": 2,
            "mediaType": "application/vnd.oci.image.manifest.v1+json",
            "config": cd,
            "layers": [ld],
        }
    )
    md = descriptor(manifest, "application/vnd.oci.image.manifest.v1+json")
    index = pair.canonical(
        {
            "schemaVersion": 2,
            "manifests": [{**md, "platform": {"os": "linux", "architecture": "amd64"}}],
        }
    )
    blobs = {
        "oci-layout": b'{"imageLayoutVersion":"1.0.0"}',
        "index.json": index,
        "blobs/sha256/" + md["digest"][7:]: manifest,
        "blobs/sha256/" + cd["digest"][7:]: config,
        "blobs/sha256/" + ld["digest"][7:]: b"X" + layer[1:] if wrong_blob else layer,
    }
    if extra:
        blobs["arbitrary-file"] = b"extra"
    with tarfile.open(path, "w") as tf:
        for name, data in blobs.items():
            info = tarfile.TarInfo(name)
            info.size = len(data)
            tf.addfile(info, io.BytesIO(data))
    return manifest


class PreparationTests(unittest.TestCase):
    def test_real_pinned_key_and_preparation_jobs_no_signing_or_release(self):
        self.assertEqual(
            pair.pinned_key(ROOT), "gmJfQJAHn7iM88988dRJlnX/hH3m9SFCmxIuIlFawys="
        )
        full_workflow = (ROOT / pair.WORKFLOW).read_text()
        workflow = full_workflow.split("\n  sign:\n",1)[0]
        self.assertIn("inputs.production == true && github.ref == 'refs/heads/main' && github.ref_protected", full_workflow)
        self.assertIn("environment: stage0-production", full_workflow)
        for forbidden in (
            "secrets.",
            "pkeyutl",
            "gh release",
            "packages: write",
            "contents: write",
            "id-token: write",
            "deploy.sh",
            "pull_request",
        ):
            self.assertNotIn(forbidden, workflow)
        self.assertIn("STAGE0_RUNTIME_FIXTURES.length !== 68", workflow)
        self.assertIn("stage0-paired-release.py produce", workflow)
        self.assertIn("stage0-paired-release.py finish", workflow)
        self.assertIn(
            '"signingReady": False',
            (ROOT / "scripts/stage0-paired-release.py").read_text(),
        )
        # Actual subprocess environment deliberately omits issuer and provider secrets.
        with patch.dict(
            os.environ,
            {
                "GH_TOKEN": "fixture",
                "BRAIN_RELEASE_SIGNING_KEY": "not-a-real-key",
                "GRID_URL": "private",
            },
        ):
            env = pair.producer_environment()
            self.assertNotIn("GH_TOKEN", env)
            self.assertNotIn("BRAIN_RELEASE_SIGNING_KEY", env)
            self.assertNotIn("GRID_URL", env)

    def test_exact_oci_manifest_and_every_blob(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "grid.oci.tar"
            expected = oci(path)
            self.assertEqual(pair.oci_manifest(path, CTX), expected)
            for kwargs in (
                {"wrong_blob": True},
                {"wrong_label": True},
                {"extra": True},
            ):
                oci(path, **kwargs)
                with self.assertRaises(pair.Hold):
                    pair.oci_manifest(path, CTX)

    def test_actual_mac_zip_requires_exact_executable(self):
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            (directory / "noesis-brain").write_bytes(b"final signed fixture executable")
            path = directory / "Nous-macOS.zip"
            with zipfile.ZipFile(path, "w") as z:
                z.writestr(
                    "Nous.app/Contents/MacOS/noesis-brain",
                    b"final signed fixture executable",
                )
            pair.verify_payload(ROOT, "rust", directory, CTX)
            (directory / "noesis-brain").write_bytes(b"pre-sign fixture executable")
            with self.assertRaises(pair.Hold):
                pair.verify_payload(ROOT, "rust", directory, CTX)

    def test_actual_git_archive_and_dirty_source(self):
        with tempfile.TemporaryDirectory() as tmp:
            workspace = Path(tmp) / "repo"
            workspace.mkdir()
            for cmd in (
                ["git", "init", "-q"],
                ["git", "config", "user.email", "fixture@example.invalid"],
                ["git", "config", "user.name", "Fixture"],
            ):
                subprocess.run(cmd, cwd=workspace, check=True)
            for name in pair.INPUTS["python"]:
                path = workspace / name
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(b"fixture")
            subprocess.run(["git", "add", "."], cwd=workspace, check=True)
            subprocess.run(
                ["git", "commit", "-qm", "fixture"], cwd=workspace, check=True
            )
            commit = (
                subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=workspace)
                .decode()
                .strip()
            )
            context = pair.checkout(workspace, {**CTX, "gitCommit": commit})
            directory = Path(tmp) / "python"
            directory.mkdir()
            archive = directory / "noesis-brain.tar.gz"
            subprocess.run(
                [
                    "git",
                    "archive",
                    "--format=tar.gz",
                    "-o",
                    str(archive),
                    "HEAD",
                    "brain",
                ],
                cwd=workspace,
                check=True,
            )
            pair.record(workspace, "python", directory, context)
            pair.verify_directory(workspace, "python", directory, context)
            archive.write_bytes(b"not the official archive")
            with self.assertRaises(pair.Hold):
                pair.verify_directory(workspace, "python", directory, context)
            (workspace / "brain/uv.lock").write_bytes(b"changed")
            with self.assertRaises(pair.Hold):
                pair.checkout(workspace, context)

    def test_actual_artifact_archive_digest_and_metadata(self):
        with tempfile.TemporaryDirectory() as temp:
            base = Path(temp)
            direct = base / "direct"
            direct.mkdir()
            oci(direct / "grid.oci.tar")
            pair.record(ROOT, "grid", direct, CTX)
            raw = base / "upload.zip"
            with zipfile.ZipFile(raw, "w") as archive:
                for entry in direct.iterdir():
                    archive.write(entry, entry.name)
            sha = pair.measured(raw)["sha256"]
            metadata = meta(digest=sha)

            def download(*args, output=None, **_kwargs):
                output.write(raw.read_bytes())
                return b""

            with (
                patch.object(pair, "gh_json", return_value=metadata),
                patch.object(pair, "run", side_effect=download),
            ):
                result = pair.fetch(ROOT, "grid", base / "received", CTX, 321, sha)
                self.assertEqual(
                    result["provenance"],
                    pair.verify_directory(ROOT, "grid", direct, CTX),
                )
                raw.write_bytes(raw.read_bytes() + b"tampering")
                with self.assertRaises(pair.Hold):
                    pair.fetch(ROOT, "grid", base / "tampered", CTX, 321, sha)
            wrong = copy.deepcopy(metadata)
            wrong["workflow_run"]["id"] = 999
            with (
                patch.object(pair, "gh_json", return_value=wrong),
                patch.object(pair, "run") as denied,
            ):
                with self.assertRaises(pair.Hold):
                    pair.fetch(ROOT, "grid", base / "wrong", CTX, 321, sha)
                denied.assert_not_called()

    def test_all_exact_official_ci_jobs_required(self):
        selected = pair.choose_ci_run([ci_row("tests.yml")], "tests.yml", CTX)
        jobs = [
            {
                "id": index + 1,
                "run_id": selected["id"],
                "head_sha": COMMIT,
                "head_branch": "main",
                "name": name,
                "status": "completed",
                "conclusion": "success",
            }
            for index, name in enumerate(sorted(pair.CI_JOBS["tests.yml"]))
        ]
        self.assertEqual(len(pair.validate_ci_jobs(jobs, selected, CTX)), len(jobs))
        for changed in (
            jobs[:-1],
            [*jobs, jobs[0]],
            [{**jobs[0], "conclusion": "skipped"}, *jobs[1:]],
            [{**jobs[0], "head_sha": "f" * 40}, *jobs[1:]],
            [{**jobs[0], "id": jobs[1]["id"]}, *jobs[1:]],
        ):
            with self.assertRaises(pair.Hold):
                pair.validate_ci_jobs(changed, selected, CTX)

    # P-PAIRDEPLOY-01: the actual exit handler restores the prior Python runtime
    # at every pre-commit failure, retaining both copies only after commit.
    def test_generated_paired_python_rollback(self):
        seed = int(os.getenv("PBT_SEED", "1729"))
        cases = int(os.getenv("PBT_DEPLOY_CASES", "1000"))
        print(f"P-PAIRDEPLOY-01 seed={seed} cases={cases}")
        rng = random.Random(seed)
        source = (ROOT / "scripts/deploy-stage0-pair.sh").read_text()
        start = source.index("python_changed=false\n")
        end = source.index("trap restore_python_on_exit EXIT", start) + len("trap restore_python_on_exit EXIT")
        self.assertGreater(source.index('sudo mv "$python_backup" "$release_dir/python-previous"'), source.index("pair_committed=true"))
        harness = (
            'set -Eeuo pipefail\nsudo() { "$@"; }\nTAG=fixture\n'
            'python_root="$1/runtime"\npython_backup="$1/backup"\n'
            + source[start:end]
            + '\npython_changed="$2"\npair_committed="$3"\nexit "$4"\n'
        )
        for _ in range(cases):
            prior = bool(rng.getrandbits(1))
            changed = bool(rng.getrandbits(1))
            installed = changed and bool(rng.getrandbits(1))
            committed = (installed or not changed) and bool(rng.getrandbits(1))
            status = 0 if committed else rng.randint(1, 7)
            with tempfile.TemporaryDirectory() as directory:
                root = Path(directory)
                runtime, backup = root / "runtime", root / "backup"
                if prior:
                    original = backup if changed else runtime
                    original.mkdir()
                    (original / "identity").write_text("prior")
                if installed:
                    runtime.mkdir()
                    (runtime / "identity").write_text("candidate")
                result = subprocess.run(["bash", "-c", harness, "-", directory, str(changed).lower(), str(committed).lower(), str(status)], capture_output=True, text=True)
                self.assertEqual(result.returncode, status, result.stderr)
                expected = "candidate" if committed and installed else "prior" if prior else None
                self.assertEqual((runtime / "identity").read_text() if runtime.exists() else None, expected)
                self.assertEqual(backup.exists(), changed and prior and committed)
                self.assertEqual(len(list(root.glob(".noesis-stage0-failed-*/runtime/identity"))), int(installed and not committed))

    # P-PAIRPROMO-01: original producer and exact same-run gathered provenance.
    def test_generated_promotion_content(self):
        seed=int(os.getenv("PBT_SEED","1729"));cases=int(os.getenv("PBT_CASES","10000"))
        print(f"P-PAIRPROMO-01 seed={seed} cases={cases}")
        rng=random.Random(seed)
        for _ in range(cases):
            unsigned=rng.randbytes(rng.randint(1,128));revision=rng.randint(1,2**32)
            provenance=rng.randbytes(40);expected=provenance
            body={"unsignedSha256":hashlib.sha256(unsigned).hexdigest(),"releaseRevision":revision,"signingReady":False}
            mode=rng.randrange(7)
            if mode==1: unsigned+=b"x"
            elif mode==2: revision+=1
            elif mode==3: provenance+=b"x"
            elif mode==4: body["signingReady"]=True
            elif mode==5: body["unexpected"]=True
            elif mode==6: unsigned=b""
            summary=pair.canonical(body)
            if mode==0: pair.validate_promotion_content(unsigned,summary,provenance,expected,revision)
            else:
                with self.assertRaises(pair.Hold): pair.validate_promotion_content(unsigned,summary,provenance,expected,revision)

    # P-PAIRPREP-01 and P-PAIRPREP-02: generated exact protected workflow, same-run artifact and CI binding.
    def test_generated_scope_and_evidence(self):
        seed = int(os.getenv("PBT_SEED", "1729"))
        cases = int(os.getenv("PBT_CASES", "10000"))
        print(f"P-PAIRPREP-01 P-PAIRPREP-02 seed={seed} cases={cases}")
        rng = random.Random(seed)
        context_changes = {
            "GITHUB_ACTIONS": "false",
            "GITHUB_REF": "refs/heads/feature",
            "GITHUB_REF_PROTECTED": "false",
            "GITHUB_EVENT_NAME": "pull_request",
            "GITHUB_WORKFLOW_REF": "other",
            "GITHUB_WORKFLOW_SHA": "f" * 40,
            "GITHUB_RUN_ATTEMPT": "2",
            "GITHUB_RUN_NUMBER": "0",
        }
        for _ in range(cases):
            env = dict(ENV)
            env["GITHUB_RUN_ID"] = str(rng.randrange(1, 10**12))
            bad = rng.choice([None, *context_changes])
            if bad:
                env[bad] = context_changes[bad]
                with self.assertRaises(pair.Hold):
                    pair.protected_run(env)
            else:
                self.assertEqual(
                    pair.protected_run(env)["runId"], int(env["GITHUB_RUN_ID"])
                )
            kind = rng.choice(pair.KINDS)
            key = rng.randrange(1, 10**12)
            sha = f"{rng.getrandbits(256):064x}"
            artifact = meta(kind, key, sha)
            change = rng.randrange(10)
            if change == 1:
                artifact["workflow_run"]["head_sha"] = "f" * 40
            elif change == 2:
                artifact["workflow_run"]["id"] = 222
            elif change == 3:
                artifact["workflow_run"]["head_repository_id"] = 222
            elif change == 4:
                artifact["workflow_run"]["repository_id"] = 222
            elif change == 5:
                artifact["workflow_run"]["head_branch"] = "other"
            elif change == 6:
                artifact["id"] = key + 1
            elif change == 7:
                artifact["digest"] = "sha256:" + "e" * 64
            elif change == 8:
                artifact["expired"] = True
            elif change == 9:
                artifact["name"] += "-2"
            if change:
                with self.assertRaises(pair.Hold):
                    pair.validate_artifact_metadata(artifact, kind, CTX, key, sha)
            else:
                pair.validate_artifact_metadata(artifact, kind, CTX, key, sha)
            workflow = rng.choice(pair.CI_WORKFLOWS)
            older = ci_row(workflow)
            latest = ci_row(workflow, 12)
            latest["id"] = key
            failed = rng.choice([None, "failure", "cancelled", "skipped"])
            if failed:
                latest["conclusion"] = failed
                with self.assertRaises(pair.Hold):
                    pair.choose_ci_run([older, latest], workflow, CTX)
            else:
                self.assertEqual(
                    pair.choose_ci_run([older, latest], workflow, CTX)["id"], key
                )
                selected = pair.choose_ci_run([older, latest], workflow, CTX)
                jobs = [
                    {
                        "id": index + 1,
                        "run_id": key,
                        "head_sha": COMMIT,
                        "head_branch": "main",
                        "name": name,
                        "status": "completed",
                        "conclusion": "success",
                    }
                    for index, name in enumerate(sorted(pair.CI_JOBS[workflow]))
                ]
                if rng.randrange(2):
                    jobs[rng.randrange(len(jobs))]["conclusion"] = "skipped"
                    with self.assertRaises(pair.Hold):
                        pair.validate_ci_jobs(jobs, selected, CTX)
                else:
                    self.assertEqual(
                        len(pair.validate_ci_jobs(jobs, selected, CTX)), len(jobs)
                    )


if __name__ == "__main__":
    unittest.main()
