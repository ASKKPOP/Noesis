"""Parity fixture (port piece P3a): the models a Brain joining a Grid runs — the Grid's choice
(``models_for_provider``) and the tiers ``create_brain_app`` then builds from it and the Nous's
``llm.models``. Recorded from the Python Brain's own functions."""
from __future__ import annotations

import itertools
import os
import tempfile
from typing import Any
from unittest.mock import patch

import yaml

from noesis_brain.__main__ import create_brain_app, models_for_provider

LOCAL_AI = [{}, {"small_model": "llama3:8b", "primary_model": "qwen3:14b", "large_model": "qwen3:32b"},
            {"primary_model": "gemma3:4b"}, {"small_model": "", "primary_model": None, "large_model": "x:1"}]
ENV = [None, "qwen3:4b", "claude-sonnet-4-6", "llama3:8b"]
YAML_MODELS = [None, {"small": "s:1", "primary": "p:1", "large": "l:1"}, {"large": "claude-opus-4-8"}]


def grid_models_fixture() -> dict[str, Any]:
    base = yaml.safe_load(open(os.path.join(os.path.dirname(__file__), "..", "data", "nous", "sophia.yaml")))
    cases = []
    for provider, local_ai, env, ym in itertools.product(["ollama", "claude"], LOCAL_AI, ENV, YAML_MODELS):
        small, primary, large = models_for_provider(provider, local_ai, env)
        cfg = dict(base)
        llm = dict(cfg.get("llm") or {})
        if ym is None:
            llm.pop("models", None)
        else:
            llm["models"] = ym
        cfg["llm"] = llm
        d = tempfile.mkdtemp()
        path = os.path.join(d, "n.yaml")
        with open(path, "w") as f:
            yaml.safe_dump(cfg, f)
        with patch.dict(os.environ, {"ANTHROPIC_API_KEY": "k"}):
            app = create_brain_app(nous_name="sophia", config_path=path, llm_provider=provider, socket_dir=d,
                                   small_model_override=small, primary_model_override=primary,
                                   large_model_override=large)
        m = app.handler.llm._config.models
        cases.append({"provider": provider, "local_ai": local_ai, "env_model": env, "yaml_models": ym,
                      "grid": [small, primary, large], "tiers": [m["small"], m["primary"], m["large"]],
                      "yaml": yaml.safe_dump(cfg)})
    return {"cases": cases}
