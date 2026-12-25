"""Trusted weighted scheduler, gated by the exact measured paired release."""
from __future__ import annotations

import asyncio
import os
from pathlib import Path
from typing import Any
from urllib.parse import quote
from noesis_brain import activity_grid_candidates as physics, activity_movement_candidates as movement
from noesis_brain.activity_weighting import Turn, compare
from noesis_brain.activity_comparison import VerifiedReceipt
from noesis_brain.stage0_release import _ActiveStage0, activate_current_stage0
from noesis_brain.tools.stage0_dispatch import Request


def verified(handler: Any) -> bool:
    active=getattr(handler,"_stage0_active_receipt",None)
    return (active is not None and getattr(handler,"_stage0_verified_tick",-1)==handler._last_tick_seen and handler._last_tick_seen>=0
            and handler._configured_civic and not handler._civic_paused and handler._civic_mode=="automatic"
            and active.with_current(lambda: True) is True)


def start(handler: Any, tick: int) -> None:
    path=os.environ.get("NOESIS_STAGE0_STATE_FILE")
    journal=handler._activity_comparison
    wire=handler._grid_wire_client
    revision=handler._civic_revision
    if wire is None or not handler._configured_civic:
        return
    if not path or not Path(path).is_absolute() or journal is None:
        from noesis_brain.telos.h4_delivery import start_delivery
        start_delivery(handler,tick,lambda:False)
        return
    if getattr(handler,"_weighted_task",None) is not None and not handler._weighted_task.done():
        return
    chosen=journal.selected(tick)
    names=("_bond_task","_curation_task","_deck_draft_task","_polis_task","_police_task","_appeal_task","_procurement_task","_configured_work_task","_civic_payment_task","_civic_reveal_task","_civic_vote_task","_market_task","_finalize_task","_hearing_task","_civic_evidence_task")
    duties=[task for name in names if (task:=getattr(handler,name,None)) is not None and not task.done()]
    handler._weighted_task=asyncio.create_task(_run(handler,wire,revision,tick,chosen,Path(path),duties))


async def _run(handler: Any,wire: Any,revision:int,tick:int,chosen:str | None,state:Path,duties:list[asyncio.Task[Any]]) -> None:
    await asyncio.gather(*duties,return_exceptions=True)
    journal=handler._activity_comparison
    if journal is None or handler._grid_wire_client is not wire or handler._last_tick_seen != tick:
        return
    from noesis_brain.telos.h4_delivery import start_delivery
    active=await activate_current_stage0(state,wire,handler.grid_name)
    if active is None:
        handler._stage0_verified_tick=-1
        handler._stage0_active_receipt=None
        start_delivery(handler,tick,lambda:False)
        return
    start_delivery(handler,tick,lambda:active.with_current(lambda:handler._grid_wire_client is wire and handler._last_tick_seen==tick) is True)
    if not handler._civic_current(wire,revision) or handler._last_tick_seen != tick:
        return
    handler._stage0_active_receipt=active
    handler._stage0_verified_tick=tick
    if chosen is not None and not handler._mind_step_inflight and not handler._chat_lock.locked() and journal.selected(tick)==chosen:
        await _execute_choice(handler,wire,revision,tick,chosen,journal,active)
    def current() -> bool:
        return active.with_current(lambda:handler._civic_current(wire,revision) and handler._last_tick_seen==tick) is True
    from noesis_brain.goal_sharing import configured_cycle as sharing_cycle
    from noesis_brain.community_participation import configured_cycle as community_cycle
    if handler._goal_profile is not None:
        await sharing_cycle(handler._goal_profile,wire,handler.grid_name,tick,current)
        await community_cycle(handler._goal_profile,wire,handler.grid_name,tick,current)
    handler.start_configured_publication(wire,revision,current)


async def _execute_choice(handler: Any,wire: Any,revision:int,tick:int,chosen:str,journal: Any,active: _ActiveStage0) -> None:
    handler._mind_step_inflight=True
    try:
        def current() -> bool:
            return (handler._civic_current(wire,revision) and not handler._chat_lock.locked()
                    and journal.selected(tick)==chosen and not handler._work_inflight and not handler._econ_inflight)
        if not current():
            return
        if chosen.startswith("review:"):
            if active.with_current(lambda: current() and journal.execute_local_review(tick,chosen,handler.telos)):
                handler._weighted_active_tick=tick
            return
        kind=physics if chosen.startswith("physics:") else movement if chosen.startswith("movement:") else None
        if kind is None:
            return
        plan=next((p for p in kind.plans(journal.conn,handler.did) if kind.receipt_id(p)==chosen and p.active
                   and p.grid==handler.grid_name and p.civic==wire.civic_did and p.endpoint==wire._base_url
                   and p.grant["policy_revision"]==revision),None)
        if plan is None:
            return
        grant=plan.grant
        if kind is physics:
            old=await wire.physics_comparison_read(grant["plan_id"])
            if old!=(404,{"error":"physics_receipt_not_found"}):
                return
            observed=await wire.physics_comparison_read()
            view=physics.scope(observed[1],handler.grid_name,wire.civic_did) if observed and observed[0]==200 else None
            if view is None:
                return
            body={"comparison_cas_version":1,"operation_key":grant["plan_id"],"env":grant["env"],"spec":grant["spec"],
                  "expected_environment_sha256":grant["expected_environment_sha256"],"expected_spec_sha256":physics.spec_hash(grant["spec"])}
            path="/api/v1/physics/check"
        else:
            old=await wire.movement_comparison_read(key=grant["plan_id"])
            if old!=(404,{"error":"movement_receipt_not_found"}):
                return
            observed=await wire.movement_comparison_read(grant["action"],grant["target"])
            view=movement.scope(observed[1],handler.grid_name,wire.civic_did) if observed and observed[0]==200 else None
            if view is None:
                return
            body={"movement_cas_version":1,"operation_key":grant["plan_id"],"action":grant["action"],"target":grant["target"],
                  "expected_projection_sha256":grant["expected_projection_sha256"]}
            path="/api/v1/brain/actions" if grant["action"]=="act_move" else f"/api/v1/civic/parcels/{quote(grant['target'],safe='')}/{grant['action'].removeprefix('parcel_')}"
        def eligible() -> bool:
            if not current():
                return False
            now=max(tick,handler._last_tick_seen)
            args=(journal.conn,handler.did,handler.telos,plan,view,journal._history(),revision,wire._base_url)
            candidate=physics.collect_candidate(*args) if kind is physics else movement.collect_candidate(*args,now)
            return candidate is not None and compare(Turn(tick=now),(candidate,)).chosen==chosen and journal.reserve_selected(tick,chosen)
        request=Request.from_relay(("POST",path,[],body))
        response=await wire.ranked_comparison_write(request,lambda:active.with_current(eligible) is True)
        result=kind.exact_receipt(response[1],plan) if response and response[0]==201 else None
        if result is not None:
            receipt_tick,outcome=result
            journal.record_dispatch_receipt(VerifiedReceipt(chosen,grant["goal_id"],grant["goal_revision"],chosen,
                "physics_check" if kind is physics else grant["action"],receipt_tick,outcome,
                arrive_by_lifetime_tick=(grant.get("arrive_by_lifetime_tick")
                    if kind is movement and response and response[1]["receipt"]["status"] == "completed" else None)))
            handler._weighted_active_tick=tick
    except Exception:
        # A held or uncertain selected operation is reconciled by the regular exact receipt observer.
        return
    finally:
        handler._mind_step_inflight=False
