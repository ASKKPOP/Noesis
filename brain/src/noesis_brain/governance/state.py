"""brain/src/noesis_brain/governance/state.py

Per-Nous governance state: maps proposal_id → (choice, nonce).

Phase 12 Wave 3 — VOTE-02 / VOTE-03 / D-12-07. D-VOTE-01: a committed ballot is
revealed after its proposal's deadline, so it is kept on disk (owner-only file)
and survives a Brain restart. The choice and nonce never leave this machine
before the reveal.

Wall-clock ban: no datetime, no time.time, no random (D-12-11).
Stdlib only.
"""
from __future__ import annotations

import json
import logging
import os
import re
from dataclasses import asdict, dataclass
from pathlib import Path

from noesis_brain.governance.commit_reveal import CHOICE_VALUES

log = logging.getLogger(__name__)


@dataclass(frozen=True)
class CommittedBallot:
    """Immutable record of a committed (but not yet revealed) ballot.

    Frozen so that callers cannot accidentally mutate the stored entry.
    """

    choice: str
    nonce: str


def valid_reveal_ballot(ballot: CommittedBallot) -> bool:
    """P-GOALBOUND-02: a reveal must match the Grid's exact lowercase nonce format."""
    return (ballot.choice in CHOICE_VALUES and isinstance(ballot.nonce, str)
            and re.fullmatch(r"[0-9a-f]{32}", ballot.nonce) is not None)


@dataclass(frozen=True, eq=False)
class RevealReservation:
    """Identity of the exact ballot awaiting an independent Grid receipt."""

    proposal_id: str
    ballot: CommittedBallot


def proposal_statuses(rows: object) -> dict[str, str] | None:
    """P-GOALLIST-01: malformed or ambiguous observations authorize no cleanup or reveal."""
    if not isinstance(rows, list):
        return None
    statuses: dict[str, str] = {}
    for row in rows:
        if not isinstance(row, dict):
            return None
        proposal_id, phase = row.get("proposal_id"), row.get("status")
        if (
            not isinstance(proposal_id, str) or not proposal_id
            or proposal_id in statuses or phase not in ("open", "reveal")
        ):
            return None
        assert isinstance(phase, str)
        statuses[proposal_id] = phase
    return statuses


class GovernanceState:
    """Per-Nous map: proposal_id → CommittedBallot.

    Entries are added on commit (remember) and removed once the Grid has the
    reveal, or can no longer take it (forget). path=None keeps them in memory only.

    Thread-safety: single-threaded Brain process; no locking needed.
    """

    def __init__(self, path: str | Path | None = None) -> None:
        self._path = Path(path) if path is not None else None
        self._ballots: dict[str, CommittedBallot] = self._load()
        self._in_flight: dict[str, RevealReservation] = {}
        self._sent: set[RevealReservation] = set()
        self._commit_in_flight: dict[str, CommittedBallot] = {}

    def remember(self, proposal_id: str, choice: str, nonce: str) -> None:
        """Store (choice, nonce) for proposal_id.

        If an entry already exists for proposal_id it is overwritten
        (last-write-wins — Brain may re-commit if it forgot).
        """
        self._ballots[proposal_id] = CommittedBallot(choice=choice, nonce=nonce)
        self._save()

    def recall(self, proposal_id: str) -> CommittedBallot | None:
        """Return the stored CommittedBallot for proposal_id, or None."""
        return self._ballots.get(proposal_id)

    def forget(self, proposal_id: str) -> None:
        """Remove the entry for proposal_id.

        Idempotent — forgetting an unknown proposal_id is a no-op.
        """
        if self._ballots.pop(proposal_id, None) is not None:
            self._save()

    def all_committed(self) -> dict[str, CommittedBallot]:
        """Return a shallow copy of the committed-ballots map.

        Callers must NOT mutate the returned dict.
        """
        return dict(self._ballots)

    def reserve_reveal(
        self, proposal_id: str, ballot: CommittedBallot, phase: str | None
    ) -> RevealReservation | None:
        """P-GOALREVEAL-01: reserve the exact observed, still-held saved ballot."""
        if (
            phase != "reveal"
            or not valid_reveal_ballot(ballot)
            or proposal_id in self._in_flight or proposal_id in self._commit_in_flight
            or self.recall(proposal_id) != ballot
            or (self._path is not None and self._load().get(proposal_id) != ballot)
        ):
            return None
        reservation = RevealReservation(proposal_id, ballot)
        self._in_flight[proposal_id] = reservation
        return reservation

    def current_reveal(self, reservation: RevealReservation) -> bool:
        """P-GOALBOUND-02: the exact current reservation can send only once."""
        return (
            self._in_flight.get(reservation.proposal_id) is reservation
            and valid_reveal_ballot(reservation.ballot)
            and reservation not in self._sent
            and self.recall(reservation.proposal_id) == reservation.ballot
            and (self._path is None or self._load().get(reservation.proposal_id) == reservation.ballot)
        )

    def consume_reveal(self, reservation: RevealReservation) -> bool:
        if not self.current_reveal(reservation):
            return False
        self._sent.add(reservation)
        return True

    def release_reveal(self, reservation: RevealReservation) -> None:
        self._sent.discard(reservation)
        if self._in_flight.get(reservation.proposal_id) is reservation:
            del self._in_flight[reservation.proposal_id]

    def acknowledge_reveal(self, reservation: RevealReservation) -> bool:
        """P-GOALREVEAL-02: only this reservation can remove its unchanged ballot."""
        proposal_id = reservation.proposal_id
        if (
            self._in_flight.get(proposal_id) is not reservation
            or self.recall(proposal_id) != reservation.ballot
        ):
            return False
        self.forget(proposal_id)
        return True

    def forget_absent(self, proposal_id: str, observed: CommittedBallot) -> None:
        if proposal_id not in self._in_flight and proposal_id not in self._commit_in_flight and self.recall(proposal_id) == observed:
            self.forget(proposal_id)

    def _exact_disk(self) -> bool:
        """An unreadable or damaged file never proves absence of a prior ballot."""
        from noesis_brain.governance.configured_duties import strict_json
        if self._path is None or self._path.is_symlink():
            return False
        try:
            saved = strict_json(self._path.read_bytes())
        except FileNotFoundError:
            return not self._ballots
        except (ValueError, OSError):
            return False
        return isinstance(saved, dict) and saved == {pid: asdict(ballot) for pid, ballot in self._ballots.items()}

    def reserve_commit(self, proposal_id: str, ballot: CommittedBallot) -> bool:
        """P-PYCD-03: no commit send without one exact durable reservation."""
        if (not valid_reveal_ballot(ballot) or proposal_id in self._ballots
                or proposal_id in self._commit_in_flight or proposal_id in self._in_flight
                or not self._exact_disk()):
            return False
        self._ballots[proposal_id] = ballot
        try:
            if not self._save() or not self._exact_disk():
                # Retain the uncertain record in memory and avoid another vote.
                return False
        except (ValueError, OSError):
            return False
        self._commit_in_flight[proposal_id] = ballot
        return True

    def current_commit(self, proposal_id: str, ballot: CommittedBallot) -> bool:
        return (self._commit_in_flight.get(proposal_id) is ballot
                and self._ballots.get(proposal_id) is ballot and self._exact_disk())

    def release_commit(self, proposal_id: str, ballot: CommittedBallot) -> None:
        if self._commit_in_flight.get(proposal_id) is ballot:
            del self._commit_in_flight[proposal_id]

    def _load(self) -> dict[str, CommittedBallot]:
        """The saved ballots. A missing or damaged file, or entry, is skipped; symlinks are refused."""
        if self._path is None:
            return {}
        if os.path.islink(self._path):
            raise ValueError(f"Refusing symlink governance state path: {self._path}")
        try:
            saved = json.loads(self._path.read_text(encoding="utf-8"))
        except FileNotFoundError:
            return {}
        except (OSError, ValueError) as exc:
            log.warning("[Brain] saved ballots unreadable, starting without them: %s", exc)
            return {}
        if not isinstance(saved, dict):
            return {}
        return {
            pid: CommittedBallot(choice=entry["choice"], nonce=entry["nonce"])
            for pid, entry in saved.items()
            if isinstance(entry, dict)
            and entry.get("choice") in tuple(CHOICE_VALUES)
            and isinstance(entry.get("nonce"), str)
        }

    def _save(self) -> bool:
        """Replace the file in one step (mode 0600, refusing symlinks). A failed write keeps the ballot in memory."""
        if self._path is None:
            return False
        scratch = self._path.with_name(self._path.name + ".tmp")
        if os.path.islink(self._path) or os.path.islink(scratch):
            raise ValueError(f"Refusing symlink governance state path: {self._path}")
        try:
            self._path.parent.mkdir(parents=True, exist_ok=True)
            flags = os.O_WRONLY | os.O_CREAT | os.O_TRUNC | getattr(os, "O_NOFOLLOW", 0)
            fd = os.open(scratch, flags, 0o600)
            with os.fdopen(fd, "w", encoding="utf-8") as out:
                os.fchmod(fd, 0o600)  # a scratch file left behind keeps its old mode
                json.dump({pid: asdict(b) for pid, b in self._ballots.items()}, out)
                out.flush()
                os.fsync(out.fileno())
            if os.path.islink(self._path):
                raise ValueError(f"Refusing symlink governance state path: {self._path}")
            os.replace(scratch, self._path)
            if not os.path.islink(self._path):
                os.chmod(self._path, 0o600)
            directory_fd = os.open(self._path.parent, os.O_RDONLY)
            try:
                os.fsync(directory_fd)
            finally:
                os.close(directory_fd)
            return True
        except OSError as exc:
            log.warning("[Brain] ballots not saved (kept until restart): %s", exc)
            return False
