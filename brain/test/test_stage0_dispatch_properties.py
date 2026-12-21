"""P-GOALBOUND-01/02 Python conformance for the shared Stage 0 dispatch model."""
import json
import os
from dataclasses import replace
from importlib.resources import files
from pathlib import Path
from types import SimpleNamespace
from urllib.parse import quote

import httpx
import pytest
from hypothesis import example, given, seed, settings, strategies as st

from noesis_brain.governance.state import GovernanceState, RevealReservation
from noesis_brain.tools.grid_catalog import GoalGridTools, PlannerGrant, relay_request
from noesis_brain.tools.stage0_dispatch import IndependentPermit, Request, _WORKFLOWS, reviewed_tool
from noesis_brain.wire.client import GridWireClient

SEED = int(os.environ.get("PBT_SEED", "1729"))
CASES = int(os.environ.get("PBT_CASES", "10000"))
CONFIG = settings(max_examples=CASES, deadline=None, database=None)
DATA = files("noesis_brain.tools")
POLICY = json.loads(DATA.joinpath("stage0_policy.generated.json").read_text())
FIXTURE = json.loads(DATA.joinpath("stage0_privacy.generated.json").read_text())
TOOL = {tool["name"]: tool for tool in FIXTURE["tools"]}
OUTSIDE = [row for row in POLICY if row["classification"] == "outside"]
OWNERS = {name: owner for owner, names in _WORKFLOWS.items() for name in names}


@pytest.fixture(scope="module", autouse=True)
def print_seed(pytestconfig):
    pytestconfig.get_terminal_writer().line(f"[P-GOALBOUND-01/02 Python] seed={SEED} cases={CASES}")


def run(coro):
    try:
        coro.send(None)
    except StopIteration as done:
        return done.value
    raise AssertionError("fixture transport unexpectedly suspended")


class Transport:
    def __init__(self):
        self.requests = []
        self._base_url = "https://grid.test"
        self._token_manager = SimpleNamespace(get_valid_token=lambda: "trusted-token")

    async def _get_client(self):
        return self

    async def request(self, method, url, *, params, json, headers):
        assert headers == {"Authorization": "Bearer trusted-token"}
        assert url.startswith(self._base_url + "/")
        request = Request.from_relay((method, url[len(self._base_url):], params or [], json))
        self.requests.append(request)
        return httpx.Response(200, json={})

    async def send(self, request):
        self.requests.append(request)
        return (200, "{}")


def planner(transport, grant=None, current=lambda: True):
    return GoalGridTools(transport, [grant] if grant is not None else [], current, lambda: 12)


def project(tool, value):
    return Request.from_relay(relay_request(tool, value, 12))


def target(tool, value):
    return next((value[part[1:]] for part in tool["path"].split("/") if part.startswith(":")), None)


def test_package_data_is_identical_to_reviewed_cross_runtime_artifacts():
    root = Path(__file__).resolve().parents[2] / "brain-rs/server/src"
    for name in ("stage0_policy.generated.json", "stage0_privacy.generated.json"):
        assert DATA.joinpath(name).read_bytes() == (root / name).read_bytes()
    assert TOOL and FIXTURE["cases"]
    assert len({case["path"] for case in FIXTURE["cases"]}) == len(FIXTURE["cases"])
    assert len(OWNERS) == len(OUTSIDE) == 34
    assert set(OWNERS) == {row["name"] for row in OUTSIDE}
    allowed = {row["name"] for row in POLICY if row["classification"] == "allowed"}
    for tool in TOOL.values():
        assert reviewed_tool(tool) == (tool["kind"] == "read" or tool["name"] in allowed)
        assert not reviewed_tool({**tool, "path": tool["path"] + "/forged"})
        assert not reviewed_tool({**tool, "input_schema": {}})
        assert not reviewed_tool({**tool, "name": "generic_http"})


def test_every_generated_target_uses_the_real_projection_and_transport():
    mutations = approved_count = outside_count = blocked_count = 0
    for case in FIXTURE["cases"]:
        name, safe = case["name"], case["safe"]
        tool = TOOL[name]
        approved = project(tool, safe)
        transport = Transport()
        with pytest.raises(ValueError):
            run(planner(transport).execute(name, safe))  # matching bytes alone confer no authority
        grant = PlannerGrant.from_approved(tool, approved)
        relay = planner(transport, grant)
        operation_target = target(tool, safe)
        for injected in case["injected"]:
            changed = project(tool, injected)
            assert changed != approved, case["path"]
            with pytest.raises(ValueError):
                run(relay.execute(name, injected))
            if name in OWNERS:
                permit = IndependentPermit.issue(OWNERS[name], name, operation_target, approved)
                assert permit is not None
                with pytest.raises(ValueError):
                    run(permit.send(changed, lambda: True, transport.send))
            mutations += 1
        assert not transport.requests
        if name in OWNERS:
            outside_count += 1
            with pytest.raises(ValueError):
                run(relay.execute(name, safe))
            for current in (False, True):
                permit = IndependentPermit.issue(OWNERS[name], name, operation_target, approved)
                assert permit is not None
                if current:
                    assert run(permit.send(approved, lambda: True, transport.send)) == (200, "{}")
                    with pytest.raises(ValueError):
                        run(permit.send(approved, lambda: True, transport.send))
                else:
                    with pytest.raises(ValueError):
                        run(permit.send(approved, lambda: False, transport.send))
            assert transport.requests == [approved]
        elif grant is None:
            blocked_count += 1
            with pytest.raises(ValueError):
                run(relay.execute(name, safe))
            assert not transport.requests
        else:
            approved_count += 1
            duplicate_relay = planner(transport, grant)
            assert run(relay.execute(name, safe)) == "{}"
            with pytest.raises(ValueError):
                run(relay.execute(name, safe))
            with pytest.raises(ValueError):
                run(duplicate_relay.execute(name, safe))
            assert transport.requests == [approved]
    assert approved_count + outside_count + blocked_count == len(FIXTURE["cases"])
    assert mutations == sum(len(case["injected"]) for case in FIXTURE["cases"])
    print(f"{len(FIXTURE['cases'])} generated targets, {mutations} substitutions: planner {approved_count}, independent {outside_count}, blocked {blocked_count}")


@seed(SEED)
@CONFIG
@given(st.sampled_from(OUTSIDE), st.sampled_from(list(_WORKFLOWS)), st.text(max_size=32),
       st.text(alphabet="abcABC012-_", min_size=1, max_size=20), st.integers(0, 8), st.booleans())
# Mutation seed 20261213: removing equality shrinks to a dues POST changed to GET.
@example(row=OUTSIDE[0], workflow="obligations", value="", id_="0", mutation=1, current=True)
def test_p_goalbound_exact_workflow_projection(row, workflow, value, id_, mutation, current):
    name = row["name"]
    method, template = row["route"].split(" ", 1)
    path = "/".join(quote(id_, safe="") if p.startswith(":") else p for p in template.split("/"))
    operation_target = id_ if ":" in template else None
    original = Request.from_relay((method, path, [], {"nested": [{"trusted": value}], "tick": 12}))
    permit = IndependentPermit.issue(workflow, name, operation_target, original)
    assert (permit is not None) == (workflow == OWNERS[name])
    # Every generated case also exercises the reviewed workflow rather than discarding
    # most inputs when the randomly selected workflow is not the owner.
    permit = IndependentPermit.issue(OWNERS[name], name, operation_target, original)
    assert permit is not None
    changed = [original, replace(original, method="GET"), replace(original, path=path+"/other"),
               replace(original, query=(("origin", value),)), replace(original, body_json='null'),
               Request.from_relay((method, path, [], {"nested": [{"private-key": value}], "tick": 12})),
               Request.from_relay((method, path, [], {"nested": [{"trusted": value + "-injected"}], "tick": 12})),
               Request.from_relay((method, path, [], {"nested": [{"trusted": value}], "tick": 13})),
               Request.from_relay((method, path, [], {"nested": [{"trusted": value}], "tick": True}))][mutation]
    transport = Transport()
    if current and mutation == 0:
        assert run(permit.send(changed, lambda: current, transport.send)) == (200, "{}")
    else:
        with pytest.raises(ValueError):
            run(permit.send(changed, lambda: current, transport.send))
    assert transport.requests == ([original] if current and mutation == 0 else [])
    with pytest.raises(ValueError):
        run(permit.send(original, lambda: True, transport.send))


@seed(SEED)
@CONFIG
@given(st.text(alphabet="abcABC012-_:", min_size=1, max_size=24), st.sampled_from(["yes", "no", "abstain"]),
       st.binary(min_size=16, max_size=16).map(bytes.hex), st.integers(0, 5))
def test_p_goalbound_real_reveal_current_reservation_and_exact_payload(pid, choice, nonce, mode):
    state = GovernanceState()
    state.remember(pid, choice, nonce)
    reservation = state.reserve_reveal(pid, state.recall(pid), "reveal")
    assert reservation is not None
    sent = []

    async def post(url, *, json, headers):
        sent.append((url, json, headers))
        return httpx.Response(200)

    client = GridWireClient(grid_url="https://grid.test",
                            token_manager=SimpleNamespace(get_valid_token=lambda: "token"), brain_did="test")

    async def get_client():
        if mode == 5:  # job changes during client acquisition
            state.remember(pid, "no" if choice == "yes" else "yes", nonce)
        return SimpleNamespace(post=post)

    client._get_client = get_client
    attempted = reservation
    if mode == 1:
        state.remember(pid, "no" if choice == "yes" else "yes", nonce)
    elif mode == 2:
        attempted = RevealReservation(pid, reservation.ballot)  # forged identical payload
    elif mode == 3:
        state.release_reveal(reservation)
    success = run(client.reveal_ballot(state, attempted, lambda: mode != 4))
    assert success == (mode == 0)
    expected = (f"https://grid.test/api/v1/governance/proposals/{quote(pid, safe=':')}/ballots/reveal",
                {"choice": choice, "nonce": nonce}, {"Authorization": "Bearer token"})
    assert sent == ([expected] if success else [])
    assert not run(client.reveal_ballot(state, attempted, lambda: mode != 4))
    assert sent == ([expected] if success else [])


@seed(SEED)
@CONFIG
@given(st.text(max_size=32), st.text(max_size=24), st.integers(0, 7), st.booleans())
def test_p_goalbound_planner_exact_wire_metadata_and_revocation(region, value, mutation, current):
    tool = TOOL["act_move"]
    safe = {"region": region}
    approved = project(tool, safe)
    grant = PlannerGrant.from_approved(tool, approved)
    assert grant is not None
    transport = Transport()
    active = current

    async def get_client():
        nonlocal active
        if mutation == 7:
            active = False  # revoked while acquiring transport, before request
        return transport

    transport._get_client = get_client
    relay = planner(transport, grant, lambda: active)
    input_ = [safe, {"region": region + "-injected"}, {**safe, "origin": "independent"},
              {**safe, "channel": value + "-injected"}, {**safe, "text": value + "-injected"},
              {**safe, "private-key": {"nested": [value]}}, {**safe, "tick": 13}, safe][mutation]
    if current and mutation == 0:
        assert run(relay.execute("act_move", input_)) == "{}"
    else:
        with pytest.raises(ValueError):
            run(relay.execute("act_move", input_))
    assert transport.requests == ([approved] if current and mutation == 0 else [])


def test_reveal_reloads_durable_reservation_after_transport_acquisition(tmp_path):
    path = tmp_path / "ballot.json"
    state = GovernanceState(path)
    state.remember("p", "yes", "ab" * 16)
    reservation = state.reserve_reveal("p", state.recall("p"), "reveal")
    assert reservation is not None
    calls = []

    async def post(*args, **kwargs):
        calls.append((args, kwargs))
        return httpx.Response(200)

    async def get_client():
        GovernanceState(path).remember("p", "no", "cd" * 16)
        return SimpleNamespace(post=post)

    wire = GridWireClient(grid_url="https://grid.test", token_manager=SimpleNamespace(get_valid_token=lambda: "token"), brain_did="test")
    wire._get_client = get_client
    assert not run(wire.reveal_ballot(state, reservation, lambda: True))
    assert calls == []
    assert GovernanceState(path).recall("p").choice == "no"


@seed(SEED)
@CONFIG
@given(st.text(alphabet="abcABC012", min_size=1, max_size=20), st.text(max_size=40), st.integers(0, 2))
def test_approved_projection_cannot_contain_ambiguous_keys_or_query(field, text, mutation):
    """P-GOALBOUND-03: a trusted approval still requires an unambiguous HTTP projection."""
    approved = Request.from_relay(("POST", "/api/v1/works/card-1/build", [], {"payload": {field: text}}))
    if mutation == 1:
        duplicate = '{"payload":{' + json.dumps(field) + ':' + json.dumps(text) + ',' + json.dumps(field) + ':"different"}}'
        approved = replace(approved, body_json=duplicate)
    elif mutation == 2:
        approved = replace(approved, query=(("key", text), ("key", "different")))
    assert approved.valid() == (mutation == 0)


def test_approved_projection_cannot_normalize_to_another_route():
    tool = TOOL["grid_region"]
    for segment in (".", "..", "%2e%2e", "%2Fother", "%5Cother", "%252e", "%00", "%FF", "%+1"):
        request = Request.from_relay(("GET", f"/api/v1/grid/regions/{segment}", [], None))
        assert not request.valid()
        assert PlannerGrant.from_approved(tool, request) is None


@pytest.mark.parametrize("key", ["work_cas", "receipt_operation_key", "work_cas_version", "operation_key", "expected_work_sha256"])
def test_work_cas_catalog_authority_is_reserved(key):
    for method, path in [("GET", "/api/v1/works"), ("POST", "/api/v1/works/:workId/build")]:
        with pytest.raises(ValueError, match="independent Work projection"):
            relay_request({"method": method, "path": path}, {"workId": "fixture", key: "fixture"}, 1)

# P-GOALBOUND-02: trusted protocol fields cannot enter through the model-facing relay.
@settings(max_examples=int(os.environ.get("PBT_CASES","1000")),deadline=None,database=None)
@given(st.integers(0,16),st.integers(0,2**53-1))
def test_generated_model_relay_rejects_trusted_protocol_fields(index,value):
    names=("comparison_cas","comparison_cas_version","movement_cas","movement_cas_version","market_cas","market_cas_version","finalization_cas","finalization_cas_version","civic_cas","civic_cas_version","preview_selection","expected_environment_sha256","expected_spec_sha256","expected_projection_sha256","expected_sale_sha256","expected_approval_sha256","operation_key")
    reviewed=json.loads(files("noesis_brain.tools").joinpath("stage0_privacy.generated.json").read_text())["tools"]
    tool=next(t for t in reviewed if t["name"]=="physics_check")
    values={"env":"Moon","spec":{}}
    assert relay_request(tool,values,12)[0]=="POST"
    with pytest.raises(ValueError):
        relay_request(tool,{**values,names[index]:value},12)
