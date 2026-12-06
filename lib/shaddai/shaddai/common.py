"""Data and services shared by the Unix workspace renderers."""

import json
import os
from pathlib import Path
import shutil
import subprocess


DEFAULTS = Path(__file__).parent / "defaults"
VALUES = json.loads((DEFAULTS / "workspace.json").read_text())
PANELS = json.loads((DEFAULTS / "panels.json").read_text())
SETTINGS = json.loads((DEFAULTS / "settings.json").read_text())
UNIX_BASICS = json.loads((DEFAULTS / "unix-basics.json").read_text())


def runtime_root():
    return Path(os.environ["YHWH_RUNTIME_ROOT"]) if "YHWH_RUNTIME_ROOT" in os.environ else Path(__file__).resolve().parents[3]


def runtime():
    script = runtime_root() / "src/tools/shaddai.cjs"
    node = shutil.which(os.environ.get("YHWH_NODE") or "node")
    return (node, str(script)) if node and script.is_file() else None


def call(command, *args, cwd=None, data=None, env=None):
    result = subprocess.run([*command, *map(str, args)], cwd=cwd, input=data,
                            stdin=subprocess.DEVNULL if data is None else None, capture_output=True, timeout=30, env=env)
    if result.returncode:
        raise ValueError(result.stderr.decode(errors="replace").strip() or "YHWH workspace service failed.")
    return json.loads(result.stdout)
