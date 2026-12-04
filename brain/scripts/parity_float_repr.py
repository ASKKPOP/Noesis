"""Parity fixture: ``repr(float)`` (as json.dumps writes a float) for generated floats, heavy on
exact ties at the shortest length — where Python rounds to even and a shortest-digits printer may
not. Fixed seed."""
from __future__ import annotations

import random
import struct
from typing import Any

SEED = 20261204


def float_repr_fixture() -> dict[str, Any]:
    r = random.Random(SEED)
    xs: list[float] = [67108864.400390625, 0.5, 2.5, 1e23, 1e-7, 5e-324, 1.7976931348623157e308, 0.1, 100.0, 1e16, 1e-5]
    for _ in range(1000):  # any finite double
        bits = r.getrandbits(64)
        x = struct.unpack("<d", struct.pack("<Q", bits))[0]
        if x == x and x not in (float("inf"), float("-inf")):
            xs.append(x)
    xs += [2.0 ** k for k in range(-1074, 1024)]  # powers of two: the interval below is half as wide
    xs += [-(2.0 ** k) * 3 for k in range(-1000, 1000, 7)]
    for _ in range(2000):  # small dyadic fractions: exact decimals with many digits, many ties
        xs.append(r.randrange(1, 2**53) / 2 ** r.randrange(0, 40) * r.choice([1, -1]))
    return {"cases": [[str(struct.unpack("<Q", struct.pack("<d", x))[0]), repr(x)] for x in xs]}
