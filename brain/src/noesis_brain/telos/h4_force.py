"""P-H4TELOS-01/02: internal exact application of a transport-verified H4 command.

The existing Grid operator gate authenticates this authority. The internal trusted
joined-Grid delivery boundary verifies the recipient and issuer before calling this
local application. A local owner or model request never supplies the issuer context.
"""

from __future__ import annotations

import hashlib
import json
import re
import sqlite3
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from noesis_brain.telos.manager import TelosManager
from noesis_brain.telos.profile import GoalProfile

_UUID4 = r"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}"
_LIMIT = 9_007_199_254_740_991
_FIELDS = ("short_term", "medium_term", "long_term")


@dataclass(frozen=True)
class VerifiedH4Scope:
    """Independent authenticated issuer scope supplied by the trusted transport."""

    grid_name: str
    target_did: str
    operator_id: str
    tier: int

    def binding(self, grid_name: str, did: str) -> str:
        if (
            not grid_name
            or not did
            or not grid_name.isascii()
            or not did.isascii()
            or self.grid_name != grid_name
            or self.target_did != did
            or type(self.tier) is not int
            or self.tier not in (4, 5)
            or not re.fullmatch("op:" + _UUID4, self.operator_id, flags=re.IGNORECASE)
        ):
            raise ValueError("H4 issuer scope mismatch")
        # Canonical existing audit operator identity, plus the exact selected Grid and Nous.
        # Only this digest is kept in the local request binding.
        return hashlib.sha256(
            json.dumps(
                [grid_name, did, self.operator_id, self.tier],
                ensure_ascii=True,
                separators=(",", ":"),
            ).encode()
        ).hexdigest()


def apply_verified_h4(
    profile: GoalProfile, grid_name: str, issuer: VerifiedH4Scope, command: dict[str, Any],
    *, delivery: Callable[[sqlite3.Connection, dict[str, Any]], None] | None = None,
) -> dict[str, Any]:
    binding = issuer.binding(grid_name, profile.did)
    if (
        not isinstance(command, dict)
        or set(command)
        != {
            "force_telos_version",
            "target_did",
            "grid_name",
            "request_id",
            "expected_revision",
            "new_telos",
        }
        or type(command["force_telos_version"]) is not int
        or command["force_telos_version"] != 1
        or command["target_did"] != profile.did
        or command["grid_name"] != grid_name
        or not isinstance(command["request_id"], str)
        or not re.fullmatch(_UUID4, command["request_id"])
        or type(command["expected_revision"]) is not int
        or not 0 <= command["expected_revision"] <= _LIMIT
    ):
        raise ValueError("invalid H4 command")
    reviewed = command["new_telos"]
    if (
        not isinstance(reviewed, dict)
        or set(reviewed) != set(_FIELDS)
        or any(not isinstance(reviewed[field], list) for field in _FIELDS)
        or sum(len(reviewed[field]) for field in _FIELDS) > 1000
        or any(
            not isinstance(goal, str) or not goal.strip() or len(goal) > 4000
            for field in _FIELDS
            for goal in reviewed[field]
        )
    ):
        raise ValueError("invalid H4 replacement")
    rebuilt = TelosManager.from_yaml(reviewed)
    replacement = {
        "did": profile.did,
        "request_id": command["request_id"],
        "expected_revision": command["expected_revision"],
        "action": "replace",
        "goals": [
            {
                "description": goal.description,
                "goal_type": goal.goal_type.value,
                "priority": goal.priority,
            }
            for goal in rebuilt.all_goals()
        ],
    }
    receipt = profile.request(replacement, h4_issuer_scope=binding, h4_delivery=delivery)
    return {
        "force_telos_version": 1,
        "grid_name": grid_name,
        "target_did": profile.did,
        "request_id": receipt["request_id"],
        "revision": receipt["revision"],
        "telos_hash_before": receipt["telos_hash_before"],
        "telos_hash_after": receipt["telos_hash_after"],
    }
