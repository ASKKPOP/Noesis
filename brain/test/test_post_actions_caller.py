"""The handler's fire-and-forward posts must not log an exception on a normal answer.

`GridWireClient.post_actions` returns None (it logs a rejection and queues a failed post itself); the
handler used to read `.status_code` of that None, so every successful post logged an AttributeError.
"""

from __future__ import annotations

import inspect

from noesis_brain.rpc import handler


def test_callers_do_not_read_the_result_of_post_actions() -> None:
    src = inspect.getsource(handler)
    for line in src.splitlines():
        if "await client.post_actions(" in line:
            assert "resp =" not in line, line
    assert "resp.status_code >= 400" not in src
