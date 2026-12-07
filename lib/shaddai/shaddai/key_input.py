"""Translate terminal bytes into the naming used by etc/keys."""

import re
import string

from prompt_toolkit.input.ansi_escape_sequences import ANSI_SEQUENCES
from prompt_toolkit.keys import Keys, KEY_ALIASES


LETTERS = string.ascii_lowercase
MODIFIERS = ("ctrl", "alt", "shift", "meta")
PUNCTUATION = {"backtick": "`", "comma": ",", "slash": "/", "period": ".", "backslash": "\\",
               "space": " ", "minus": "-", "plus": "+", "semicolon": ";", "quote": "'",
               "bracketleft": "[", "bracketright": "]", "equal": "="}
KEY_NAMES = {value: key for key, value in PUNCTUATION.items()}
CURSOR_KEYS = dict(zip("ABCDHF", ("up", "down", "right", "left", "home", "end")))
TILDE_KEYS = {2: "insert", 3: "delete", 5: "pageup", 6: "pagedown", 15: "f5", 17: "f6", 18: "f7",
              19: "f8", 20: "f9", 21: "f10", 23: "f11", 24: "f12"}
EXTENDED = {}
COMPAT_ALIASES = {"f14": "ctrl/alt/2", "f15": "ctrl/alt/3", "f13": "ctrl/alt/1", "f16": "ctrl/shift/e",
                  "f17": "ctrl/shift/n", "f18": "ctrl/alt/shift/k", "f20": "ctrl/tab", "f21": "ctrl/shift/tab",
                  "f23": "ctrl/f6", "f24": "ctrl/shift/f6"}


def native_key(name):
    name = KEY_ALIASES.get(name, name)
    return name if len(name) == 1 or name in Keys._value2member_map_ else None


def stroke(combo):
    if combo in EXTENDED:
        return EXTENDED[combo],
    *mods, name = combo.split("/")
    if name == "off" or "meta" in mods:
        return ()
    if name == "slash" and "shift" in mods and "ctrl" not in mods:
        return ("escape", "?") if "alt" in mods else ("?",)
    key = PUNCTUATION.get(name, name)
    if "shift" in mods:
        key = key.upper() if key in LETTERS else "s-" + key
    if "ctrl" in mods:
        key = "c-" + key
    normalized = native_key(key)
    return (("escape", normalized) if "alt" in mods else (normalized,)) if normalized else ()


def install():
    """Decode xterm and CSI-u chords without substituting unrelated F-keys."""
    named = {9: "tab", 13: "enter", 27: "escape", 127: "backspace"}
    codepoints = {ord(ch): ch for ch in LETTERS + string.digits}
    codepoints.update({ord(ch): name for name, ch in PUNCTUATION.items()})
    codepoints.update(named)
    for number in range(2, 17):
        flags = number - 1
        mods = [mod for mod, bit in zip(MODIFIERS, (4, 2, 1, 8)) if flags & bit]
        # For Alt/Shift and cursor keys, also accept the traditional toolkit keys.
        def assign(name, sequences, *, extended=False):
            combo = "/".join([*mods, name])
            physical = () if extended else stroke(combo)
            if not physical:
                symbol = EXTENDED.setdefault(combo, chr(0xF0000 + len(EXTENDED)))
                decoded = symbol
            else:
                decoded = tuple(Keys(key) if key in Keys._value2member_map_ else key for key in physical)
                if len(decoded) == 1:
                    decoded = decoded[0]
            for seq in sequences:
                ANSI_SEQUENCES[seq] = decoded

        for codepoint, name in codepoints.items():
            if not flags & 14 and name not in named.values():
                continue  # Shift-only text still comes through as a printable character.
            if name == "tab" and mods == ["shift"]:
                continue
            codes = [codepoint]
            if name in LETTERS and len(name) == 1 and flags & 1:
                codes.append(ord(name.upper()))
            if name == "backtick" and flags & 1:
                codes.append(ord("~"))
            if name == "slash" and flags & 1:
                codes.append(ord("?"))
            assign(name, [seq for code in codes for seq in (f"\x1b[{code};{number}u", f"\x1b[27;{number};{code}~")],
                   extended=name in {"enter", "tab", "backspace", "h", "i", "m", "bracketleft"} and "ctrl" in mods)
        for letter, name in CURSOR_KEYS.items():
            assign(name, [f"\x1b[1;{number}{letter}"])
        for code, name in TILDE_KEYS.items():
            assign(name, [f"\x1b[{code};{number}~"], extended=name.startswith("f") and "shift" in mods)
        for index, letter in enumerate("PQRS", 1):
            assign(f"f{index}", [f"\x1b[1;{number}{letter}"], extended="shift" in mods)
    # Backspace normally sends DEL. Preserve the distinct Ctrl+H byte when present.
    ANSI_SEQUENCES["\x08"] = EXTENDED["ctrl/h"]


def capture(keys):
    if len(keys) == 1 and keys[0] in EXTENDED.values():
        return next(combo for combo, symbol in EXTENDED.items() if symbol == keys[0])
    alt = len(keys) == 2 and keys[0] == "escape"
    key = {"c-h": "backspace", "c-i": "tab", "c-m": "enter", "c-@": "c-space"}.get(keys[-1], keys[-1])
    mods = {"alt"} if alt else set()
    while key.startswith(("c-", "s-")):
        mods.add("ctrl" if key[0] == "c" else "shift")
        key = key[2:]
    if len(key) == 1 and key.isupper():
        mods.add("shift")
        key = key.lower()
    if key == "?":
        mods.add("shift")
        key = "/"
    key = KEY_NAMES.get(key, key)
    if re.fullmatch(r"[a-z0-9][a-z0-9_-]*", key):
        return "/".join([*(mod for mod in MODIFIERS if mod in mods), key])


install()
