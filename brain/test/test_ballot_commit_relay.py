"""P-GOALVOTECOM-01 — the generic catalog relay cannot request an eligible Nous's sealed view."""
import pytest

from noesis_brain.tools.grid_catalog import relay_request


def test_generic_read_cannot_opt_in_to_independent_ballot_view():
    tool = {"method": "GET", "path": "/api/v1/governance/proposals"}
    assert relay_request(tool, {}, 0) == ("GET", tool["path"], [], None)
    for value in (1, "1", False, None, ["1"], {"hidden": 1}):
        with pytest.raises(ValueError, match="independent ballot view"):
            relay_request(tool, {"commit_self": value}, 0)
