"""Parity fixture for a Nous's part in a Work (port piece P4, PR 6a; P-NOUSWORK-01, 02): every pure
function of ``work_logic`` on generated cards and generated model answers. The Rust Brain replays
it (``brain-rs/tests/work_logic_parity.rs``).

Generated with a fixed seed, so the same input every run. Cards range from well-formed ones at each
stage to ones with wrong types in any field; answers from the exact JSON a step asks for to prose,
broken JSON, wrong types and over-long texts."""
from __future__ import annotations

import json
import random
from typing import Any

from noesis_brain.work_logic import (
    ABILITIES, FIELD_MAX, NOTICE_MAX, STEP_ROUTE, build_body, card_brief, card_version, my_step,
    next_check, next_plan_step, parse_answer, parse_deploy, parse_notice, parse_test, parse_verify,
    prompt_for,
)

ME = "did:civic:genesis:0001"
OTHER = "did:civic:genesis:0002"
STAGES = ("goal", "define", "plan", "build", "test", "verify", "deploy", "notice", "done", "")
WORDS = ("a lighthouse", "읽을 곳 \U0001f30d", 'say "hi" {now}\nsecond', "  padded  ", "", "   ", "ß straße", "cannot yet",
         "CANNOT do this", "Cannot: no land", "ｃａｎｎｏｔ")
ODD: tuple[Any, ...] = (None, True, False, 0, 1, -3, 2.5, 1e21, "x", [], [1, "a"], {}, {"k": None})


class _Gen:
    def __init__(self, seed: str) -> None:
        self.rng = random.Random(seed)

    def chance(self, p: float) -> bool:
        return self.rng.random() < p

    def word(self) -> str:
        if self.chance(0.003):
            return self.rng.choice(("x" * FIELD_MAX, "y" * (FIELD_MAX + 7), "a " * 700, "z" * (NOTICE_MAX + 5)))
        return self.rng.choice(WORDS)

    def value(self, likely: Any = None) -> Any:
        if self.chance(0.12):
            return self.rng.choice(ODD)
        return self.word() if likely is None else likely

    def some(self, fields: dict[str, Any], p: float = 0.9) -> dict[str, Any]:
        return {k: v for k, v in fields.items() if self.chance(p)}

    def results(self, n: int) -> list[Any]:
        return [self.value(self.rng.choice((None, self.some({"passed": self.value(self.chance(0.5)), "evidence": self.value()}))))
                for _ in range(n)]

    def card(self) -> Any:
        if self.chance(0.03):
            return self.rng.choice(ODD)
        checks = [self.value() for _ in range(self.rng.randint(0, 3))]
        n = len(checks) if self.chance(0.9) else self.rng.randint(0, 3)
        plan = [self.value(self.some({"step": self.value(i + 1), "do": self.value(), "done": self.value(self.chance(0.5)),
                                      "note": self.value()})) for i in range(self.rng.randint(0, 3))]
        out = self.some({
            "work_id": self.value("w-1"), "version": self.value(self.rng.choice((1, 2, 7, 10**20))),
            "stage": self.value(self.rng.choice(STAGES)), "builder": self.value(self.rng.choice((ME, ME, OTHER, ""))),
            "goal": self.value(), "for_whom": self.value(), "for_what": self.value(), "how": self.value(),
            "which": self.value([self.value() for _ in range(self.rng.randint(0, 2))]),
            "checks": self.value(checks), "results": self.value(self.results(n)), "plan": self.value(plan),
            "last_refusal": self.value(self.some({"reason": self.value()})),
            "result": self.value(self.some({"where": self.value(), "changed": self.value()})),
        }, p=0.85)
        if self.chance(0.55):
            # A card as the Grid keeps one, so that there is often a step to take.
            out.update(work_id="w-1", version=self.rng.choice((1, 2, 7, 10**20)), stage=self.rng.choice(STAGES),
                       builder=self.rng.choice((ME, ME, OTHER)))
        return out

    def answer(self) -> Any:
        """What a model might say."""
        if self.chance(0.08):
            return self.rng.choice((None, 5, True, "", "no json here", "{", "}", "{}", "[]", "null", '[{"accept": true}]',
                                    '{"accept": true} and {"accept": false}', "} backwards {", '{"a": NaN}'))
        fields = {
            "accept": self.value(self.chance(0.6)), "confirm": self.value(self.chance(0.6)),
            "passed": self.value(self.chance(0.6)), "reason": self.value(), "evidence": self.value(),
            "where": self.value(), "changed": self.value(), "goal_info": self.value(), "guide": self.value(),
            "presentation": self.value(),
        }
        text = json.dumps(self.some(fields, p=0.8), ensure_ascii=self.chance(0.3))
        around = self.rng.choice((("", ""), ("Here is my answer: ", ""), ("```json\n", "\n```"), ("", " That is all."), ("{ ", ""),
                                  ("", " }"), ("  \n", "\n ")))
        return around[0] + text + around[1]


def work_logic_fixture() -> dict[str, Any]:
    gen = _Gen("work-logic")
    cards = []
    for _ in range(500):
        card = gen.card()
        me = gen.rng.choice((ME, ME, ME, OTHER, ""))
        step = my_step(card, me)
        out: dict[str, Any] = {
            "card": json.dumps(card, ensure_ascii=False), "me": me, "version": None, "step": step,
            "plan": next_plan_step(card), "check": next_check(card),
        }
        version = card_version(card)
        out["version"] = None if version is None else str(version)
        if isinstance(card, dict):
            out["brief"] = card_brief(card)
            asked = gen.rng.choice(tuple(STEP_ROUTE))
            detail = next_plan_step(card) if asked == "build" else next_check(card) if asked == "test" else None
            out["asked"], out["prompt"] = asked, prompt_for(asked, card, detail)
        cards.append(out)
    answers = []
    for _ in range(1_500):
        said = gen.answer()
        step = gen.rng.choice((1, 2, 0, -1))
        outcome = said if gen.chance(0.5) else gen.word()
        answers.append({
            "said": said, "step": step, "outcome": outcome,
            "answer": parse_answer(said), "test": parse_test(said, step), "verify": parse_verify(said),
            "deploy": parse_deploy(said), "notice": parse_notice(said), "build": build_body(step, outcome),
        })
    return {"me": ME, "abilities": ABILITIES, "routes": STEP_ROUTE, "cards": cards, "answers": answers}
