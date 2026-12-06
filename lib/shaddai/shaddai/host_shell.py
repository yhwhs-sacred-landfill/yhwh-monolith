"""Account shell discovery for standalone Shaddai."""

import os
from pathlib import Path
import pwd
import shutil


def login_shell():
    try:
        return pwd.getpwuid(os.getuid()).pw_shell
    except KeyError:
        return ""


def startup_file(shell):
    home = Path.home()
    name = Path(shell).name
    if name == "bash":
        return home / ".bashrc"
    if name == "zsh":
        return home / (os.environ.get("ZDOTDIR") or ".") / ".zshrc"
    if name == "fish":
        return home / (os.environ.get("XDG_CONFIG_HOME") or ".config") / "fish/config.fish"
    if name in ("sh", "dash", "ash", "ksh"):
        env = Path(os.environ.get("ENV", ""))
        return env if env.is_absolute() else home / ".profile"


def login_choices():
    try:
        lines = Path("/etc/shells").read_text().splitlines()
    except FileNotFoundError:
        return []
    return list(dict.fromkeys(line for entry in lines if (line := entry.strip()).startswith("/") and
                              line.isprintable() and os.path.isfile(line) and os.access(line, os.X_OK)))


def chsh_program():
    return shutil.which("chsh", path="/run/wrappers/bin:/run/current-system/sw/bin:/usr/bin:/bin:/usr/sbin:/sbin")
