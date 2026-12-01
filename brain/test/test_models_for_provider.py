"""P-BRAINSET-02 (2026-12-01): a Brain the owner set to Claude never takes the Grid's local (Ollama)
model names; an Ollama Brain takes them as before. Hypothesis, generated inputs."""
from hypothesis import given, settings, strategies as st

from noesis_brain.__main__ import models_for_provider

names = st.one_of(st.text(max_size=30), st.sampled_from(["qwen3:4b", "llama3:8b", "claude-sonnet-5-5", "claude-opus-5-5", ""]))
local_ai = st.fixed_dictionaries({}, optional={"small_model": names, "primary_model": names, "large_model": names})


@settings(max_examples=10_000)
@given(st.sampled_from(["claude", "anthropic"]), local_ai, st.one_of(st.none(), names))
def test_claude_never_takes_grid_ollama_models(provider: str, grid: dict, env_model: str | None) -> None:
    small, primary, large = models_for_provider(provider, grid, env_model)
    assert small == primary == large
    if isinstance(env_model, str) and env_model.startswith("claude-"):
        assert small == env_model
    else:
        assert small == "qwen3:4b"  # the Claude branch's "unset": its own defaults by task
    for m in (small, primary, large):
        assert m == "qwen3:4b" or m.startswith("claude-")


@settings(max_examples=10_000)
@given(local_ai, st.one_of(st.none(), names))
def test_ollama_takes_the_grid_settings(grid: dict, env_model: str | None) -> None:
    assert models_for_provider("ollama", grid, env_model) == (
        grid.get("small_model", "qwen3:4b"), grid.get("primary_model", "qwen3:4b"), grid.get("large_model", "qwen3:4b"),
    )
