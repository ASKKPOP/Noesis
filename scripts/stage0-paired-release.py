#!/usr/bin/env python3
"""Protected preparation evidence for exact direct build outputs. No signing or publication."""

from __future__ import annotations

import argparse
import base64
import hashlib
import json
import os
import re
import shutil
import stat
import subprocess
import tarfile
import tempfile
import zipfile
from pathlib import Path, PurePosixPath
from typing import Any, BinaryIO

WORKFLOW = ".github/workflows/stage0-paired-release-preparation.yml"
CI_WORKFLOWS = (
    "tests.yml",
    "verification.yml",
    "rig-invariants.yml",
    "real-mysql-migrations.yml",
    "nous-app-tests.yml",
)
# Exact reviewed job inventory, including every previously configured matrix shard.
# A workflow change requires updating this inventory, otherwise release preparation holds.
CI_JOBS = {
    "tests.yml": {
        "protocol (tsc, vitest)",
        "grid (tsc, vitest)",
        "dashboard (vitest)",
        "dashboard e2e (playwright)",
        "brain (pytest, parity fixtures)",
        "Stage 0 cross-runtime readiness evidence",
        "Stage 0 protected release preparation properties (10 seeds)",
        "Activity weighting kernel (two seeds)",
        "viz-rs (Bevy world map — cargo test + WASM build)",
        "nginx config (nginx -t on the rendered templates)",
        *(
            f"brain vs brain-rs ({group})"
            for group in (
                "reads & quiet tick",
                "mind & hooks",
                "llm & connector tools",
                "tool cycle",
            )
        ),
        *(f"brain-rs (cargo test, part {part} of 4)" for part in range(1, 5)),
        *(f"Stage 0 Rust properties (seed shard {part} of 5)" for part in range(1, 6)),
        *(f"Stage 0 Rust Work privacy and receipt (seed {seed})" for seed in range(20261213, 20261223)),
        *(f"Stage 0 Python dispatch and ballot (seed shard {part} of 5)" for part in range(1, 6)),
        *(f"Stage 0 Grid HTTP properties (seed shard {part} of 5)" for part in range(1, 6)),
        *(
            f"Stage 0 reveal integration (seed shard {part} of 5)"
            for part in range(1, 6)
        ),
        *(
            f"Stage 0 Python configured duties (seed shard {part} of 5)"
            for part in range(1, 6)
        ),
    },
    "verification.yml": {
        "Lean (lake build + axiom check)",
        *(f"TLA+ (TLC, part {part} of 8)" for part in range(1, 9)),
    },
    "rig-invariants.yml": {"invariants"},
    "real-mysql-migrations.yml": {"migrations"},
    "nous-app-tests.yml": {"nous-mac (swift test, two seeds)"},
}
KINDS = ("grid", "rust", "python")
FILES = {
    "grid": ("grid.oci.tar", "grid.manifest.json"),
    "rust": ("Nous-macOS.zip", "noesis-brain"),
    "python": ("noesis-brain.tar.gz",),
}
INPUTS = {
    "grid": (
        "docker/Dockerfile.grid",
        "package.json",
        "package-lock.json",
        "grid/package.json",
        "protocol/package.json",
    ),
    "rust": (
        "brain-rs/Cargo.lock",
        "brain-rs/Cargo.toml",
        "brain-rs/server/Cargo.toml",
        "apps/nous-mac/Package.resolved",
        "apps/nous-mac/build.sh",
        "scripts/package-nous-app-release.sh",
    ),
    "python": (
        "brain/pyproject.toml",
        "brain/uv.lock",
        "scripts/package-brain-release.sh",
    ),
}
LIMIT = 9_007_199_254_740_991
HEX = re.compile(r"[a-f0-9]{64}\Z")
COMMIT = re.compile(r"[a-f0-9]{40}\Z")
DIGITS = re.compile(r"[1-9][0-9]*\Z")
REPOSITORY = re.compile(r"[a-zA-Z0-9_.-]+/[a-zA-Z0-9_.-]+\Z")


class Hold(ValueError):
    """Precondition is absent, stale or changed. No candidate is emitted."""


def require(condition: bool, reason: str) -> None:
    if not condition:
        raise Hold(reason)


def positive(value: Any) -> bool:
    return type(value) is int and 0 < value <= LIMIT


def strict_json(data: bytes) -> Any:
    def unique(pairs):
        result = {}
        for key, value in pairs:
            require(key not in result, "duplicate_json_key")
            result[key] = value
        return result

    def reject_constant(_: str) -> None:
        raise Hold("invalid_json_constant")

    return json.loads(data, object_pairs_hook=unique, parse_constant=reject_constant)


def canonical(data: Any) -> bytes:
    return json.dumps(
        data, sort_keys=True, separators=(",", ":"), ensure_ascii=True, allow_nan=False
    ).encode()


def digest(stream: BinaryIO) -> dict[str, Any]:
    h = hashlib.sha256()
    size = 0
    for chunk in iter(lambda: stream.read(1024 * 1024), b""):
        size += len(chunk)
        h.update(chunk)
    require(positive(size), "empty_or_oversized_artifact")
    return {"sha256": h.hexdigest(), "bytes": size}


def measured(path: Path) -> dict[str, Any]:
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
    with os.fdopen(fd, "rb") as stream:
        before = os.fstat(stream.fileno())
        require(stat.S_ISREG(before.st_mode), "artifact_not_regular")
        result = digest(stream)
        after = os.fstat(stream.fileno())
        require(
            (before.st_size, before.st_mtime_ns, before.st_ctime_ns)
            == (after.st_size, after.st_mtime_ns, after.st_ctime_ns)
            and result["bytes"] == before.st_size,
            "artifact_changed",
        )
    return result


def run(
    args: list[str],
    *,
    cwd: Path | None = None,
    output: BinaryIO | None = None,
    env: dict[str, str] | None = None,
) -> bytes:
    completed = subprocess.run(
        args,
        cwd=cwd,
        stdout=output or subprocess.PIPE,
        stderr=subprocess.PIPE,
        check=False,
        env=env,
    )
    require(completed.returncode == 0, "protected_command_failed")
    return completed.stdout or b""


def protected_run(env: dict[str, str]) -> dict[str, Any]:
    repo = env.get("GITHUB_REPOSITORY", "")
    commit = env.get("GITHUB_SHA", "")
    require(
        env.get("GITHUB_ACTIONS") == "true"
        and env.get("GITHUB_REF") == "refs/heads/main"
        and env.get("GITHUB_REF_PROTECTED") == "true"
        and env.get("GITHUB_EVENT_NAME") == "workflow_dispatch"
        and bool(REPOSITORY.fullmatch(repo))
        and bool(COMMIT.fullmatch(commit))
        and env.get("GITHUB_WORKFLOW_REF") == f"{repo}/{WORKFLOW}@refs/heads/main"
        and env.get("GITHUB_WORKFLOW_SHA") == commit,
        "unprotected_or_wrong_workflow",
    )
    numbers = {}
    for key in (
        "GITHUB_REPOSITORY_ID",
        "GITHUB_RUN_ID",
        "GITHUB_RUN_ATTEMPT",
        "GITHUB_RUN_NUMBER",
    ):
        value = env.get(key, "")
        require(
            bool(DIGITS.fullmatch(value)) and positive(int(value)),
            "invalid_workflow_identity",
        )
        numbers[key] = int(value)
    # Re-runs reuse the same revision but might produce different bytes. A new run is required.
    require(numbers["GITHUB_RUN_ATTEMPT"] == 1, "rerun_cannot_reuse_release_revision")
    return {
        "repository": repo,
        "repositoryId": numbers["GITHUB_REPOSITORY_ID"],
        "runId": numbers["GITHUB_RUN_ID"],
        "runAttempt": numbers["GITHUB_RUN_ATTEMPT"],
        "releaseRevision": numbers["GITHUB_RUN_NUMBER"],
        "gitCommit": commit,
    }


def checkout(root: Path, context: dict[str, Any]) -> dict[str, Any]:
    def git(*args: str) -> str:
        return run(["git", *args], cwd=root).decode().strip()

    tree = git("rev-parse", "HEAD^{tree}")
    require(
        git("rev-parse", "--show-toplevel") == str(root.resolve())
        and git("rev-parse", "HEAD") == context["gitCommit"]
        and bool(COMMIT.fullmatch(tree))
        and git("status", "--porcelain=v1", "--untracked-files=all") == "",
        "reviewed_checkout_changed",
    )
    return {**context, "gitTree": tree}


def pinned_key(root: Path) -> str:
    # Independently compare the actual existing verification pins; no private key is accessed.
    swift = (root / "apps/nous-mac/Sources/NousMac/BrainRelease.swift").read_text()
    grid = (
        root / "grid/src/api/brain-catalog/stage0-release-attestation.ts"
    ).read_text()
    rust = (root / "brain-rs/server/src/stage0_release.rs").read_text()
    python = (root / "brain/src/noesis_brain/stage0_release.py").read_text()
    patterns = [
        re.findall(r'publicKeyBase64 = "([A-Za-z0-9+/=]+)"', swift),
        re.findall(r"STAGE0_RELEASE_PUBLIC_KEY_BASE64 = '([A-Za-z0-9+/=]+)'", grid),
        re.findall(r'_KEY = bytes\.fromhex\("([a-f0-9]+)"\)', python),
        re.findall(r"const KEY: \[u8; 32\] = \[([^\]]+)\];", rust),
    ]
    require(all(len(p) == 1 for p in patterns), "release_key_pin_missing")
    a = base64.b64decode(patterns[0][0], validate=True)
    b = base64.b64decode(patterns[1][0], validate=True)
    c = bytes.fromhex(patterns[2][0])
    d = bytes(int(x, 16) for x in re.findall(r"0x([a-f0-9]{2})", patterns[3][0]))
    require(len(a) == 32 and a == b == c == d, "release_key_pin_disagreement")
    return base64.b64encode(a).decode()


def inputs(root: Path, kind: str) -> dict[str, Any]:
    return {name: measured(root / name) for name in INPUTS[kind]}


def directory_files(directory: Path) -> set[str]:
    result = set()
    for entry in directory.iterdir():
        require(stat.S_ISREG(entry.lstat().st_mode), "unexpected_artifact_entry")
        result.add(entry.name)
    return result


def tar_name(name: str) -> str:
    path = PurePosixPath(name)
    require(not path.is_absolute() and ".." not in path.parts, "invalid_oci_member")
    return str(path)


def oci_manifest(path: Path, context: dict[str, Any]) -> bytes:
    with tarfile.open(path, "r:") as archive:
        members = {}
        all_names = set()
        for member in archive.getmembers():
            name = tar_name(member.name)
            require(
                name not in all_names and (member.isfile() or member.isdir()),
                "duplicate_or_nonregular_oci_member",
            )
            all_names.add(name)
            if member.isfile():
                members[name] = member

        used = {"index.json", "oci-layout"}

        def read_json(name: str) -> tuple[bytes, Any]:
            require(
                name in members and 0 < members[name].size <= 4 * 1024 * 1024,
                "missing_or_large_oci_json",
            )
            with archive.extractfile(members[name]) as f:
                raw = f.read()
            return raw, strict_json(raw)

        def descriptor(desc: dict[str, Any], expected_media: str | None = None) -> str:
            require(
                isinstance(desc, dict)
                and isinstance(desc.get("digest"), str)
                and desc["digest"].startswith("sha256:")
                and bool(HEX.fullmatch(desc["digest"][7:]))
                and positive(desc.get("size"))
                and (expected_media is None or desc.get("mediaType") == expected_media),
                "invalid_oci_descriptor",
            )
            name = "blobs/sha256/" + desc["digest"][7:]
            require(
                name in members and members[name].size == desc["size"],
                "oci_blob_missing",
            )
            if name not in used:
                with archive.extractfile(members[name]) as f:
                    actual = digest(f)
                require(
                    actual == {"sha256": desc["digest"][7:], "bytes": desc["size"]},
                    "oci_blob_digest_mismatch",
                )
                used.add(name)
            return name

        _, layout = read_json("oci-layout")
        _, index = read_json("index.json")
        require(
            layout == {"imageLayoutVersion": "1.0.0"}
            and index.get("schemaVersion") == 2
            and isinstance(index.get("manifests"), list)
            and len(index["manifests"]) == 1,
            "unexpected_oci_index",
        )
        manifest_desc = index["manifests"][0]
        require(
            manifest_desc.get("platform") == {"os": "linux", "architecture": "amd64"},
            "unexpected_grid_platform",
        )
        name = descriptor(manifest_desc, "application/vnd.oci.image.manifest.v1+json")
        raw, manifest = read_json(name)
        require(
            manifest.get("schemaVersion") == 2
            and manifest.get("mediaType")
            == "application/vnd.oci.image.manifest.v1+json"
            and isinstance(manifest.get("layers"), list)
            and bool(manifest["layers"]),
            "invalid_oci_manifest",
        )
        config_name = descriptor(
            manifest.get("config"), "application/vnd.oci.image.config.v1+json"
        )
        _, config = read_json(config_name)
        require(
            config.get("os") == "linux"
            and config.get("architecture") == "amd64"
            and config.get("config", {})
            .get("Labels", {})
            .get("org.opencontainers.image.revision")
            == context["gitCommit"]
            and config.get("config", {}).get("Labels", {}).get("io.noesis.git-tree")
            == context["gitTree"]
            and config.get("config", {})
            .get("Labels", {})
            .get("org.opencontainers.image.source")
            == f"https://github.com/{context['repository']}",
            "oci_config_provenance_mismatch",
        )
        rootfs = config.get("rootfs", {})
        require(
            rootfs.get("type") == "layers"
            and isinstance(rootfs.get("diff_ids"), list)
            and len(rootfs["diff_ids"]) == len(manifest["layers"])
            and all(
                isinstance(x, str) and x.startswith("sha256:") and HEX.fullmatch(x[7:])
                for x in rootfs["diff_ids"]
            ),
            "oci_rootfs_mismatch",
        )
        for layer in manifest["layers"]:
            require(
                layer.get("mediaType")
                in {
                    "application/vnd.oci.image.layer.v1.tar",
                    "application/vnd.oci.image.layer.v1.tar+gzip",
                    "application/vnd.oci.image.layer.v1.tar+zstd",
                },
                "unsupported_oci_layer",
            )
            descriptor(layer)
        require(set(members) == used, "unexpected_oci_blob")
        return raw


def verify_payload(
    root: Path, kind: str, directory: Path, context: dict[str, Any]
) -> None:
    if kind == "grid":
        raw = oci_manifest(directory / "grid.oci.tar", context)
        require(
            (directory / "grid.manifest.json").read_bytes() == raw,
            "grid_manifest_identity_changed",
        )
    elif kind == "rust":
        executable = measured(directory / "noesis-brain")
        with zipfile.ZipFile(directory / "Nous-macOS.zip") as archive:
            matches = [
                row
                for row in archive.infolist()
                if row.filename == "Nous.app/Contents/MacOS/noesis-brain"
            ]
            require(
                len(matches) == 1
                and not matches[0].is_dir()
                and stat.S_IFMT(matches[0].external_attr >> 16) in (0, stat.S_IFREG),
                "mac_executable_missing_or_ambiguous",
            )
            with archive.open(matches[0]) as stream:
                require(digest(stream) == executable, "mac_packaged_executable_changed")
    else:
        # Same reviewed git archive bytes, independently regenerated on the verification runner.
        with tempfile.TemporaryDirectory() as tmp:
            expected = Path(tmp) / "archive.tar.gz"
            run(
                [
                    "git",
                    "archive",
                    "--format=tar.gz",
                    "-o",
                    str(expected),
                    "HEAD",
                    "brain",
                ],
                cwd=root,
            )
            require(
                measured(directory / "noesis-brain.tar.gz") == measured(expected),
                "python_archive_not_exact_checkout",
            )


def verify_directory(
    root: Path, kind: str, directory: Path, context: dict[str, Any]
) -> dict[str, Any]:
    require(
        directory_files(directory) == {*FILES[kind], "provenance.json"},
        "unexpected_artifact_files",
    )
    file = directory / "provenance.json"
    require(0 < file.stat().st_size <= 64 * 1024, "invalid_provenance_size")
    expected = {
        **context,
        "format": 1,
        "kind": kind,
        "inputs": inputs(root, kind),
        "files": {name: measured(directory / name) for name in FILES[kind]},
    }
    require(file.read_bytes() == canonical(expected), "artifact_provenance_mismatch")
    verify_payload(root, kind, directory, context)
    require(
        expected["files"] == {name: measured(directory / name) for name in FILES[kind]},
        "artifact_changed_during_verification",
    )
    return expected


def record(root: Path, kind: str, directory: Path, context: dict[str, Any]) -> None:
    if kind == "grid":
        require(
            directory_files(directory) == {"grid.oci.tar"}, "unexpected_grid_output"
        )
        with (directory / "grid.manifest.json").open("xb") as stream:
            stream.write(oci_manifest(directory / "grid.oci.tar", context))
    require(
        directory_files(directory) == set(FILES[kind]),
        "unexpected_direct_build_outputs",
    )
    verify_payload(root, kind, directory, context)
    value = {
        **context,
        "format": 1,
        "kind": kind,
        "inputs": inputs(root, kind),
        "files": {name: measured(directory / name) for name in FILES[kind]},
    }
    with (directory / "provenance.json").open("xb") as stream:
        stream.write(canonical(value))
    verify_directory(root, kind, directory, context)


def artifact_name(kind: str, context: dict[str, Any]) -> str:
    if kind == "signed":
        return f"stage0-signed-{context['runId']}-{context['runAttempt']}"
    if kind == "mac-final":
        return f"stage0-paired-mac-final-{context['runId']}-{context['runAttempt']}"
    if kind == "preparation":
        return f"stage0-preparation-only-{context['runId']}-{context['runAttempt']}"
    return f"stage0-pair-{kind}-{context['runId']}-{context['runAttempt']}"


def validate_artifact_metadata(
    meta: dict[str, Any],
    kind: str,
    context: dict[str, Any],
    artifact_id: int,
    sha256: str,
) -> None:
    run_info = meta.get("workflow_run", {})
    require(
        positive(artifact_id)
        and bool(HEX.fullmatch(sha256))
        and positive(meta.get("id"))
        and meta.get("id") == artifact_id
        and meta.get("name") == artifact_name(kind, context)
        and meta.get("expired") is False
        and meta.get("digest") == f"sha256:{sha256}"
        and positive(run_info.get("id"))
        and run_info.get("id") == context["runId"]
        and positive(run_info.get("repository_id"))
        and run_info.get("repository_id") == context["repositoryId"]
        and positive(run_info.get("head_repository_id"))
        and run_info.get("head_repository_id") == context["repositoryId"]
        and run_info.get("head_branch") == "main"
        and run_info.get("head_sha") == context["gitCommit"],
        "artifact_not_from_this_protected_run",
    )


def gh_json(endpoint: str, *args: str) -> Any:
    return strict_json(run(["gh", "api", "-X", "GET", endpoint, *args]))


def fetch(
    root: Path,
    kind: str,
    destination: Path,
    context: dict[str, Any],
    artifact_id: int,
    sha256: str,
) -> dict[str, Any]:
    endpoint = f"repos/{context['repository']}/actions/artifacts/{artifact_id}"
    meta = gh_json(endpoint)
    validate_artifact_metadata(meta, kind, context, artifact_id, sha256)
    destination.mkdir(mode=0o700)
    with tempfile.TemporaryDirectory(dir=destination.parent) as temp:
        raw = Path(temp) / "artifact.zip"
        with raw.open("xb") as stream:
            run(["gh", "api", "-X", "GET", endpoint + "/zip"], output=stream)
        require(measured(raw)["sha256"] == sha256, "artifact_archive_digest_mismatch")
        with zipfile.ZipFile(raw) as archive:
            rows = archive.infolist()
            wanted = {*FILES[kind], "provenance.json"}
            require(
                len(rows) == len(wanted) and {r.filename for r in rows} == wanted,
                "unexpected_uploaded_artifact_files",
            )
            for row in rows:
                require(
                    not row.is_dir()
                    and stat.S_IFMT(row.external_attr >> 16) in (0, stat.S_IFREG)
                    and positive(row.file_size),
                    "invalid_uploaded_artifact_member",
                )
                with (
                    archive.open(row) as source,
                    (destination / row.filename).open("xb") as output,
                ):
                    shutil.copyfileobj(source, output)
        result = verify_directory(root, kind, destination, context)
    require(gh_json(endpoint) == meta, "artifact_service_metadata_changed")
    return {"id": artifact_id, "archiveSha256": sha256, "provenance": result}


def validate_promotion_content(unsigned:bytes,summary:bytes,provenance:bytes,expected_provenance:bytes,revision:int)->None:
    # P-PAIRPROMO-01: promotion can consume only the exact independently gathered
    # preparation and its original unsigned producer bytes.
    require(provenance==expected_provenance,"preparation_build_identity_changed")
    require(0<len(unsigned)<=2*1024*1024 and positive(revision),"preparation_unsigned_invalid")
    require(summary==canonical({"unsignedSha256":hashlib.sha256(unsigned).hexdigest(),"releaseRevision":revision,"signingReady":False}),"preparation_unsigned_identity_changed")


def fetch_preparation(directory: Path, context: dict[str, Any], artifact_id: int, digest: str) -> None:
    """Re-download exact same-run producer output independently before signing."""
    endpoint = f"repos/{context['repository']}/actions/artifacts/{artifact_id}"
    meta = gh_json(endpoint)
    validate_artifact_metadata(meta,"preparation",context,artifact_id,digest)
    with tempfile.TemporaryDirectory(dir=directory.parent) as temp:
        raw = Path(temp)/"preparation.zip"
        with raw.open("xb") as stream:
            run(["gh","api","-X","GET",endpoint+"/zip"],output=stream)
        require(measured(raw)["sha256"]==digest,"preparation_archive_digest_mismatch")
        with zipfile.ZipFile(raw) as archive:
            rows=archive.infolist()
            names={"stage0-release.unsigned","prepared-provenance.json","preparation-only.json"}
            require(len(rows)==3 and {row.filename for row in rows}==names,"invalid_preparation_members")
            for row in rows:
                require(not row.is_dir() and stat.S_IFMT(row.external_attr>>16) in (0,stat.S_IFREG)
                        and 0<row.file_size<=2*1024*1024,"invalid_preparation_member")
            unsigned=archive.read("stage0-release.unsigned")
            summary=archive.read("preparation-only.json")
            validate_promotion_content(unsigned,summary,archive.read("prepared-provenance.json"),
                (directory/"prepared-provenance.json").read_bytes(),context["releaseRevision"])
            with (directory/"stage0-release.unsigned").open("xb") as out:
                out.write(unsigned)
    require(gh_json(endpoint)==meta,"preparation_artifact_metadata_changed")


def choose_ci_run(
    rows: list[dict[str, Any]], workflow: str, context: dict[str, Any]
) -> dict[str, Any]:
    require(
        bool(rows)
        and all(
            row.get("head_sha") == context["gitCommit"]
            and row.get("head_branch") == "main"
            and row.get("event") == "push"
            and row.get("path") == f".github/workflows/{workflow}"
            and positive(row.get("head_repository", {}).get("id"))
            and row["head_repository"]["id"] == context["repositoryId"]
            and positive(row.get("repository", {}).get("id"))
            and row["repository"]["id"] == context["repositoryId"]
            and positive(row.get("run_number"))
            and positive(row.get("id"))
            and positive(row.get("run_attempt"))
            for row in rows
        ),
        "ci_evidence_scope_mismatch",
    )
    last = max(rows, key=lambda row: row["run_number"])
    require(
        sum(row["run_number"] == last["run_number"] for row in rows) == 1
        and last.get("status") == "completed"
        and last.get("conclusion") == "success",
        "ci_evidence_missing_or_not_successful",
    )
    return {
        "workflow": workflow,
        "id": last["id"],
        "attempt": last["run_attempt"],
        "headSha": last["head_sha"],
        "conclusion": "success",
    }


def validate_ci_jobs(
    rows: list[dict[str, Any]], selected: dict[str, Any], context: dict[str, Any]
) -> list[dict[str, Any]]:
    names = CI_JOBS[selected["workflow"]]
    require(
        len(rows) == len(names)
        and {row.get("name") for row in rows} == names
        and len({row.get("id") for row in rows}) == len(names)
        and all(
            positive(row.get("id"))
            and positive(row.get("run_id"))
            and row["run_id"] == selected["id"]
            and row.get("head_sha") == context["gitCommit"]
            and row.get("head_branch") == "main"
            and row.get("status") == "completed"
            and row.get("conclusion") == "success"
            for row in rows
        ),
        "ci_required_job_missing_or_not_successful",
    )
    return sorted(
        ({"name": row["name"], "id": row["id"]} for row in rows),
        key=lambda row: row["name"],
    )


def ci_evidence(context: dict[str, Any]) -> list[dict[str, Any]]:
    results = []
    for workflow in CI_WORKFLOWS:
        response = gh_json(
            f"repos/{context['repository']}/actions/workflows/{workflow}/runs",
            "-f",
            f"head_sha={context['gitCommit']}",
            "-f",
            "branch=main",
            "-f",
            "event=push",
            "-f",
            "per_page=100",
        )
        rows = response.get("workflow_runs", [])
        require(
            isinstance(rows, list) and response.get("total_count") == len(rows),
            "ci_evidence_incomplete",
        )
        selected = choose_ci_run(rows, workflow, context)
        job_response = gh_json(
            f"repos/{context['repository']}/actions/runs/{selected['id']}/attempts/{selected['attempt']}/jobs",
            "-f",
            "per_page=100",
        )
        jobs = job_response.get("jobs", [])
        require(
            isinstance(jobs, list) and job_response.get("total_count") == len(jobs),
            "ci_job_evidence_incomplete",
        )
        selected["jobs"] = validate_ci_jobs(jobs, selected, context)
        results.append(selected)
    return results


def preparation_summary(
    directory: Path, context: dict[str, Any], pin: str
) -> dict[str, Any]:
    raw = (directory / "prepared-provenance.json").read_bytes()
    summary = strict_json(raw)
    require(
        raw == canonical(summary)
        and set(summary) == {*context, "format", "pinnedKey", "ci", "builds"}
        and all(summary.get(key) == value for key, value in context.items())
        and summary.get("format") == 1
        and summary.get("pinnedKey") == pin
        and set(summary["builds"]) == set(KINDS)
        and all(
            set(report) == {"id", "archiveSha256", "provenance"}
            and positive(report["id"])
            and isinstance(report["archiveSha256"], str)
            and HEX.fullmatch(report["archiveSha256"])
            for report in summary["builds"].values()
        )
        and len({report["id"] for report in summary["builds"].values()}) == len(KINDS),
        "release_preparation_identity_changed",
    )
    return summary


def producer_environment() -> dict[str, str]:
    allowed = ("HOME", "PATH", "TMPDIR", "LANG", "LC_ALL", "CARGO_HOME", "RUSTUP_HOME")
    return {key: os.environ[key] for key in allowed if key in os.environ}


def main() -> None:
    root = Path(__file__).resolve().parents[1]
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("guard")
    sub.add_parser("checkout")
    rec = sub.add_parser("record")
    rec.add_argument("kind", choices=KINDS)
    rec.add_argument("directory", type=Path)
    gather = sub.add_parser("gather")
    gather.add_argument("directory", type=Path)
    produce = sub.add_parser("produce")
    produce.add_argument("directory", type=Path)
    promotion = sub.add_parser("promotion")
    promotion.add_argument("directory", type=Path)
    finish = sub.add_parser("finish")
    finish.add_argument("directory", type=Path)
    args = parser.parse_args()
    context = checkout(root, protected_run(dict(os.environ)))
    pin = pinned_key(root)
    if args.command == "guard":
        ci_evidence(context)
    elif args.command == "checkout":
        pass  # The protected checkout and pinned key checks above are the entire gate.
    elif args.command == "record":
        record(root, args.kind, args.directory, context)
    elif args.command == "gather":
        args.directory.mkdir(mode=0o700)
        ci = ci_evidence(context)
        reports = {}
        for kind in KINDS:
            prefix = kind.upper()
            artifact_id = os.environ.get(f"{prefix}_ARTIFACT_ID", "")
            sha256 = os.environ.get(f"{prefix}_ARTIFACT_DIGEST", "")
            require(bool(DIGITS.fullmatch(artifact_id)), "missing_build_artifact_id")
            reports[kind] = fetch(
                root, kind, args.directory / kind, context, int(artifact_id), sha256
            )
        require(
            len({report["id"] for report in reports.values()}) == len(KINDS),
            "reused_artifact_id",
        )
        with (args.directory / "prepared-provenance.json").open("xb") as stream:
            stream.write(
                canonical(
                    {
                        **context,
                        "format": 1,
                        "pinnedKey": pin,
                        "ci": ci,
                        "builds": reports,
                    }
                )
            )
    elif args.command == "promotion":
        artifact_id=os.environ.get("PREPARATION_ARTIFACT_ID", "")
        require(bool(DIGITS.fullmatch(artifact_id)),"missing_preparation_artifact_id")
        fetch_preparation(args.directory,context,int(artifact_id),os.environ.get("PREPARATION_ARTIFACT_DIGEST",""))
    elif args.command == "produce":
        summary = preparation_summary(args.directory, context, pin)
        for kind in KINDS:
            require(
                summary["builds"][kind]["provenance"]
                == verify_directory(root, kind, args.directory / kind, context),
                "release_preparation_artifact_changed",
            )
        output = args.directory / "stage0-release.unsigned"
        require(
            not output.exists() and not output.is_symlink(),
            "unsigned_output_already_exists",
        )
        # No credential, model setting, endpoint, external readiness report or key is passed.
        run(
            [
                str(root / "node_modules/.bin/tsx"),
                "scripts/prepare-stage0-release-attestation.ts",
                context["gitCommit"],
                str(context["releaseRevision"]),
                str(args.directory / "grid/grid.manifest.json"),
                str(args.directory / "rust/noesis-brain"),
                str(args.directory / "python/noesis-brain.tar.gz"),
                str(output),
            ],
            cwd=root / "grid",
            env=producer_environment(),
        )
        require(
            measured(output)["bytes"] <= 2 * 1024 * 1024,
            "unsigned_output_exceeds_bound",
        )
    else:
        summary = preparation_summary(args.directory, context, pin)
        require(
            summary.get("ci") == ci_evidence(context), "release_preparation_ci_changed"
        )
        for kind in KINDS:
            report = summary["builds"][kind]
            validate_artifact_metadata(
                gh_json(
                    f"repos/{context['repository']}/actions/artifacts/{report['id']}"
                ),
                kind,
                context,
                report["id"],
                report["archiveSha256"],
            )
            require(
                report["provenance"]
                == verify_directory(root, kind, args.directory / kind, context),
                "release_preparation_artifact_changed",
            )
        # The offline producer, never externally supplied readiness data, must have generated this file.
        producer = args.directory / "stage0-release.unsigned"
        producer_identity = measured(producer)
        require(
            producer_identity["bytes"] <= 2 * 1024 * 1024,
            "unsigned_output_exceeds_bound",
        )
        run(
            [
                str(root / "node_modules/.bin/tsx"),
                "scripts/verify-stage0-prepared-release.ts",
                context["gitCommit"],
                context["gitTree"],
                str(context["releaseRevision"]),
                str(args.directory / "grid/grid.manifest.json"),
                str(args.directory / "rust/noesis-brain"),
                str(args.directory / "python/noesis-brain.tar.gz"),
                str(producer),
            ],
            cwd=root / "grid",
            env=producer_environment(),
        )
        require(measured(producer) == producer_identity, "unsigned_output_changed")
        with (args.directory / "preparation-only.json").open("xb") as stream:
            stream.write(
                canonical(
                    {
                        "unsignedSha256": producer_identity["sha256"],
                        "releaseRevision": context["releaseRevision"],
                        "signingReady": False,
                    }
                )
            )
    require(checkout(root, context) == context, "checkout_changed_during_preparation")
    print("Stage 0 preparation check passed; signing and activation unavailable.")


if __name__ == "__main__":
    try:
        main()
    except Hold as error:
        raise SystemExit(f"stage0_paired_preparation_hold: {error}")
    except (
        OSError,
        ValueError,
        KeyError,
        TypeError,
        AttributeError,
        tarfile.TarError,
        zipfile.BadZipFile,
    ):
        raise SystemExit("stage0_paired_preparation_hold")
