"""Decode the SvelteKit "devalue" flat format used by __data.json.

In this format, a payload is a flat list. Index 0 is the root. Dicts and
lists hold integer indexes that point to other slots in the list. A few
negative indexes stand for special values.
"""

from __future__ import annotations

from typing import Any

_SPECIAL: dict[int, Any] = {
    -1: None,  # undefined
    -2: None,  # array hole
    -3: float("nan"),
    -4: float("inf"),
    -5: float("-inf"),
    -6: -0.0,
}

# Tagged values look like ["Date", "<iso>"]. We keep the plain payload.
_PASSTHROUGH_TAGS = {"Date", "BigInt", "URL", "RegExp"}


class DevalueError(ValueError):
    """The payload is not valid devalue data."""


def unflatten(flat: list[Any]) -> Any:
    """Rebuild the object graph from a devalue flat list."""
    if not isinstance(flat, list) or not flat:
        raise DevalueError("payload must be a non-empty list")
    cache: dict[int, Any] = {}

    def resolve(idx: Any) -> Any:
        if not isinstance(idx, int) or isinstance(idx, bool):
            raise DevalueError(f"index is not an int: {idx!r}")
        if idx in _SPECIAL:
            return _SPECIAL[idx]
        if not 0 <= idx < len(flat):
            raise DevalueError(f"index out of range: {idx}")
        if idx in cache:
            return cache[idx]
        node = flat[idx]
        if isinstance(node, dict):
            out: dict[str, Any] = {}
            cache[idx] = out
            for key, child in node.items():
                out[key] = resolve(child)
            return out
        if isinstance(node, list):
            if node and isinstance(node[0], str):
                tag = node[0]
                if tag in _PASSTHROUGH_TAGS and len(node) == 2:
                    cache[idx] = node[1]
                    return node[1]
                raise DevalueError(f"unsupported tag: {tag!r}")
            out_list: list[Any] = []
            cache[idx] = out_list
            out_list.extend(resolve(child) for child in node)
            return out_list
        cache[idx] = node
        return node

    return resolve(0)
