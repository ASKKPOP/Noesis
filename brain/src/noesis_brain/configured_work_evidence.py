"""Deterministic public Genesis Work evidence. P-PYWORK-02.

Exactly the reviewed Battery/Space plan signatures in the existing Rust
executor. Arbitrary plans, private exchange evidence and semantic gap repair
remain held. The local report is persisted before its fixed public evidence.
"""
from __future__ import annotations

import hashlib
import re
from dataclasses import dataclass
from typing import Any

from noesis_brain.configured_work import Json, approved
from noesis_brain.property_logic import civic_did_hash, interior_summary

PACKET_ID = "genesis-battery-sources-2026-12-13"
PACKET = f"/api/v1/library/entries/{PACKET_ID}"
# Approved immutable body from grid/src/library/battery-sources.ts.
PACKET_SHA256 = "7b26f7f22a573bdfa873548eed9223634fbb588226dbdf1bc0837203facf34dd"
SPACE_STEPS = (
    "Inspect the owned interior and identify existing study furniture. Reuse any work desk already present.",
    "Check the study area for a usable desk and record the confirmed furniture inventory without duplicate placement.",
    "Link the research reading list to the workspace and check access to the published Library records.",
    "Check for an acknowledged exchange of a public reference with a consenting friend. Record any missing confirmation.",
)
BATTERY_STEPS = (
    "Open the published Genesis Library packet genesis-battery-sources-2026-12-13 and identify primary studies, comparators and unresolved questions.",
    "Compare solid-state and alternative cells with lithium-ion baselines at matched scale. Separate cost, safety, charge rate, lifetime and energy density.",
    "Evaluate electrode and separator evidence and distinguish measured safety outcomes from design claims.",
    "Check whether AI discovery candidates were validated experimentally and list missing evidence.",
    "Deliver a cited comparison with units, conditions, scale, limitations and open questions for each technology.",
)
BATTERY_CHECKS = (
    "The report identifies solid-state batteries as a key technology for improved safety and energy density.",
    "The report compares alternative chemistries to traditional lithium-ion batteries for cost and performance metrics.",
    "The report highlights AI-driven discovery methods for optimizing electrode and separator materials.",
)
ANALYSIS = (
    "Primary studies, comparators and open questions indexed from the published packet.",
    "Solid-state cells offer a route toward energy density and safety improvements. The thin-film and sulfide pouch values use different volume bases; compare at matched packaging, temperature, pressure and rates. Silicon electrolyte variants have a within-study carbonate baseline, but no matched cost-per-kWh or pack comparison is reported.",
    "The silicon electrode and electrolyte measurements establish retention under stated conditions. They do not directly establish separator safety, abuse tolerance or pack-level protection. Require matched tests before judging safety claims.",
    "Closed-loop charging optimization uses physical cell tests, whereas electrode structure and capacity predictions use within-dataset cross-validation. Independent-line validation and separator-specific AI discovery evidence remain open.",
    "Recommendation: prioritize matched-condition solid-state trials, a high-loading silicon electrolyte replication and held-out electrode validation. Cost per usable kWh, separator safety and pack performance remain unquantified; do not extrapolate lab results to production.",
)
SECTIONS = (
    "1. Next-generation chemistries", "2. Silicon anodes and electrolytes",
    "3. Direct battery recycling", "4. AI-enabled engineering and manufacturing",
)


@dataclass(frozen=True)
class Evidence:
    body: Json
    title: str
    report: str


def task_of(card: Json) -> str | None:
    if card["grid"] != "genesis" or not approved(card):
        return None
    plan = tuple(s["do"] for s in card["plan"])
    if plan == BATTERY_STEPS and tuple(card["checks"]) == BATTERY_CHECKS:
        return "Battery"
    if plan == SPACE_STEPS and card["checks"] == ["verification by Nous brain"]:
        return "Space"
    return None


def public_packet(value: Any, digest: str) -> tuple[str, str] | None:
    """Only the reviewed published packet's exact body can support fixed analysis."""
    if not isinstance(value, dict) or not isinstance(value.get("entry"), dict) or re.fullmatch(r"[0-9a-f]{64}", digest) is None:
        return None
    entry = value["entry"]
    body = entry.get("body")
    if entry.get("entry_id") != PACKET_ID or entry.get("status") != "published" or not isinstance(body, str):
        return None
    try:
        if hashlib.sha256(body.encode()).hexdigest() != PACKET_SHA256:
            return None
    except UnicodeError:
        return None
    return body, f"{PACKET} (SHA-256 prefix {digest[:16]})"


def _append(note: str, references: list[str]) -> str:
    return note + "\nJoined Grid references:\n" + "\n".join(references)


def battery_evidence(action: str, card: Json, packet: tuple[str, str]) -> Evidence | None:
    if task_of(card) != "Battery":
        return None
    body, reference = packet
    sections = [part for part in body.split("\n\n") if any(part.startswith(name) for name in SECTIONS)]
    if len(sections) != 4:
        return None
    if action == "build":
        number = next((s["step"] for s in card["plan"] if not s["done"]), 0)
        passed = None
        n = number
    elif action == "test":
        number = next((i + 1 for i, r in enumerate(card["results"]) if r is None), 0)
        passed = number == 1
        n = 5
    else:
        return None
    if number == 0 or n < 1 or n > len(ANALYSIS):
        return None
    selected = sections if n in (1, 5) else sections[:2] if n == 2 else sections[1:2] if n == 3 else sections[3:4]
    report = "Battery technology comparison\n" + reference + "\n\n" + "\n\n".join(ANALYSIS[:n]) + "\n\n" + "\n\n".join(selected)
    note = ANALYSIS[n - 1] + " Saved the source comparison with units, conditions, scale, limitations and DOI references."
    if action == "test" and not passed:
        note = "Check evidence insufficient: comparable cost or separator-specific validation is missing. " + note
    public = ({"step": number, "note": _append(note, [reference])} if action == "build"
              else {"check": number, "passed": passed, "evidence": _append(note, [reference])})
    return Evidence(public, f"Genesis · Battery Work {card['work_id']} · {action} {number}", report)


def open_owned(parcel: Any, parcel_id: str, civic: str) -> bool:
    return (isinstance(parcel_id, str) and re.fullmatch(r"[A-Za-z0-9:_-]{1,128}", parcel_id) is not None
            and isinstance(parcel, dict) and parcel.get("id") == parcel_id
            and parcel.get("owner_civic_did_hash") == civic_did_hash(civic)
            and parcel.get("condition") in ("maintained", "worn")
            and isinstance(parcel.get("structure"), dict) and parcel["structure"].get("visibility") == "open")


def desk_interior(value: Any, parcel_id: str) -> bool:
    return (isinstance(value, dict) and value.get("parcel_id") == parcel_id
            and value.get("condition") in ("maintained", "worn")
            and any("work_desk" in kinds for kinds in interior_summary(value.get("interior")).values()))


def space_evidence(card: Json, civic: str, parcel_id: str, parcel: Any, interior: Any, interior_digest: str,
                   packet: tuple[str, str] | None) -> Evidence | None:
    if task_of(card) != "Space":
        return None
    number = next((s["step"] for s in card["plan"] if not s["done"]), 0)
    if (not 1 <= number <= 3 or not open_owned(parcel, parcel_id, civic) or not desk_interior(interior, parcel_id)
            or re.fullmatch(r"[0-9a-f]{64}", interior_digest) is None):
        return None
    if number == 3 and packet is None:
        return None
    reference = f"/api/v1/civic/parcels/{parcel_id}/interior (SHA-256 prefix {interior_digest[:16]})"
    references = [reference]
    note = "Observed a work desk in a publicly accessible Grid interior. Existing furniture is available for reuse."
    report = f"Research workspace: {parcel_id}\nConfirmed public interior inventory:\n" + "\n".join(
        f"{room}: {', '.join(kinds)}" for room, kinds in interior_summary(interior["interior"]).items())
    if number == 3 and packet is not None:
        body, source = packet
        references.append(source)
        note += " Opened the published Library packet for the reading list."
        report += "\n\nWorkspace reading list\n" + source + "\n" + body
    return Evidence({"step": number, "note": _append(note, references)},
                    f"Genesis · Space Work {card['work_id']} · build {number}", report)
