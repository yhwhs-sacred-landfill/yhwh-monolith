import errno
import json
import os
from pathlib import Path
import pty
import select
import shlex
import shutil
import signal
import subprocess
import sys
from tempfile import TemporaryDirectory
import termios
from time import monotonic
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

import pyte
from prompt_toolkit.data_structures import Point, Size
from prompt_toolkit.layout.mouse_handlers import MouseHandlers
from prompt_toolkit.mouse_events import MouseButton, MouseEventType, MouseModifier

from shaddai.console import ConsoleMouse, DRAG, EVENT, MOVE, UP
from shaddai.console_display import ConsoleDisplay
from shaddai.terminal import TerminalScreen, TerminalStream
from shaddai.config import Config
from shaddai.workspace import Workspace


REPO = Path(__file__).resolve().parents[3]
LAUNCHER = REPO / "bin/shaddai"
F6 = b"\x1b[17~"
SHIFT_F6 = b"\x1b[17;2~"
ALT_ENTER = b"\x1b\r"
F10 = b"\x1b[21~"
F1_LINUX = b"\x1b[[A"
TERMINAL = b"\x02"
FOCUS_FILES = b"\x1b[50;7u"
FOCUS_EDITOR = b"\x1b[49;7u"
FOCUS_TERMINAL = b"\x1b[51;7u"


class WorkspaceTTY:
    def __init__(self, root, terminal_type="xterm-256color", *, env=None, launch=LAUNCHER, args=None, size=(30, 110)):
        self.output = bytearray()
        runtime = Path(root) / ".runtime"
        runtime.mkdir(exist_ok=True, mode=0o700)
        self.pid, self.fd = pty.fork()
        if self.pid == 0:
            termios.tcsetwinsize(0, size)
            os.chdir(root)
            os.execve(launch, [launch, *(args if args is not None else [root])], {
                **os.environ,
                "ENV": "/dev/null",
                "EDITOR": "",
                "PROMPT_TOOLKIT_NO_CPR": "1",
                "SHELL": "/bin/sh",
                "SHADDAI_PYTHON": sys.executable,
                "SHADDAI_SYSTEM_PREFIX": str(root),
                "SHADDAI_TEST_TTY": os.ttyname(0),
                "TERM": terminal_type,
                "XDG_CONFIG_HOME": str(root),
                "YHWH_SYSTEM_CONFIG": str(root / "system"),
                "YHWH_CONFIG_HOME": str(root / "yhwh"),
                "XDG_RUNTIME_DIR": str(runtime),
                "YHWH_NO_SHELL_RC": "1",
                "YHWH_TTY_SOCKET": "",
                **(env or {}),
            })
        self.resize(*size)

    def resize(self, rows, columns):
        self.screen = pyte.Screen(columns, rows)
        self.stream = pyte.ByteStream(self.screen)
        termios.tcsetwinsize(self.fd, (rows, columns))

    def send(self, keys):
        os.write(self.fd, keys)

    def click(self, column, row, button=0):
        self.send(f"\x1b[<{button};{column};{row}M\x1b[<{button};{column};{row}m".encode())

    def wait_for(self, predicate):
        deadline = monotonic() + 4
        while True:
            lines = [line.strip() for line in self.screen.display]
            if predicate(lines):
                return
            remaining = deadline - monotonic()
            if remaining <= 0 or not select.select([self.fd], [], [], remaining)[0]:
                break
            try:
                output = os.read(self.fd, 65536)
            except OSError as error:
                if error.errno != errno.EIO:
                    raise
                break
            if not output:
                break
            self.output.extend(output)
            self.stream.feed(output)
        raise AssertionError("\n".join(lines) + "\n" + bytes(self.output[-400:]).decode(errors="replace"))

    def shows(self, text):
        self.wait_for(lambda lines: any(text in line for line in lines))

    def exact_line(self, text):
        self.wait_for(lambda lines: any(line.rsplit("│", 1)[-1].strip() == text for line in lines))

    def quit(self):
        self.send(F10)
        self.wait_for(lambda lines: not any("Shaddai" in line for line in lines))
        self.wait_exit()

    def wait_exit(self):
        deadline = monotonic() + 4
        while monotonic() < deadline:
            pid, status = os.waitpid(self.pid, os.WNOHANG)
            if pid:
                self.pid = None
                if status:
                    raise AssertionError(f"Shaddai exited with wait status {status}")
                return
            select.select([], [], [], 0.02)
        raise AssertionError("Shaddai did not exit")

    def close(self):
        if self.pid:
            os.kill(self.pid, signal.SIGKILL)
            os.waitpid(self.pid, 0)
        os.close(self.fd)


class WorkspaceTests(unittest.TestCase):
    def start(self, terminal_type="xterm-256color", *, editor="", env=None, **options):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        root = Path(directory.name)
        (root / "Notes").mkdir()
        (root / "Notes/alpha.md").write_text("# Alpha\nAn Obsidian-style note\n")
        (root / "readme.txt").write_text("Plain text document\n")
        tty = WorkspaceTTY(root, terminal_type, env={"EDITOR": editor, "yhwh_terminal": "true", **(env or {})}, **options)
        self.addCleanup(tty.close)
        return root, tty

    def test_quit_confirms_a_background_terminal_task(self):
        _, tty = self.start(launch=sys.executable, args=["-m", "shaddai"],
                            env={"PYTHONPATH": str(REPO / "lib/shaddai"), "YHWH_RUNTIME_ROOT": str(REPO)})
        tty.shows("Shell 1")
        tty.send(FOCUS_TERMINAL + b'sleep 30 & task=$!; printf "<quit-%s>\\n" ready\r')
        tty.exact_line("<quit-ready>")
        tty.send(F10)
        tty.shows("Quit and stop running terminal tasks? [y/N]")
        tty.send(b'\rkill -0 "$task" && printf "<quit-%s>\\n" cancelled; kill "$task"; wait "$task" 2>/dev/null\r')
        tty.exact_line("<quit-cancelled>")
        tty.quit()

    def test_help_and_commands_are_discoverable_on_a_linux_console(self):
        _, tty = self.start("linux", size=(24, 80))
        tty.shows("F1 Help")
        tty.shows("Alt+P Commands")
        tty.shows("Alt+L Focus right")
        tty.send(b"j" + F1_LINUX)
        tty.shows("Help & keys")
        tty.shows("Alt+F, Ctrl+Alt+2  Focus Files")
        tty.shows("Alt+T, Ctrl+Alt+3  Focus Terminal")
        tty.send(b"\x1b[4~")
        tty.shows("Settings → Hotkeys edits bindings. Pane sizing sets the resize step.")
        tty.send(b"q")
        tty.shows(": Command line")
        tty.send(b":help\r")
        tty.shows("Help & keys")
        tty.send(b"\x1b")
        tty.shows(": Command line")
        tty.send(b":nsh\r")
        tty.shows("NSH · YHWH")
        tty.shows("Find a place, make a thing")
        tty.send(b"\x1b")
        tty.shows(": Command line")
        tty.send(b":nsh nsh-at\r")
        tty.shows("@ [nsh-at]")
        tty.shows("working-bookmark")
        tty.send(b"\x1b")
        tty.shows(": Command line")
        tty.send(b":nsh source\r")
        tty.shows("source [source]")
        tty.shows("@ [nsh]")
        tty.send(b"\x1b")
        tty.shows(": Command line")
        tty.send(b":dict\r")
        tty.shows("Dictionary scopes")
        tty.shows("Super Human Nonsense")
        tty.send(b"\x1b")
        tty.shows(": Command line")
        tty.send(b":commands\r")
        tty.shows("Up/Down Choose")
        tty.send(b"\x1b")
        tty.shows(": Command line")
        tty.send(b"\r")
        tty.shows("Plain text document")
        tty.quit()

    def test_colon_completion_in_files_and_vim(self):
        root, tty = self.start(launch=REPO / "bin/yhwh", args=["shaddai", "."])
        (root / "Notes/white space.txt").write_text("A file with spaces\n")
        tty.shows(": Command line")

        tty.send(b":hel\t")
        tty.shows("› help")
        tty.shows("Tab Complete")
        tty.send(b"\r")
        tty.shows("Help & keys")
        tty.send(b"\x1b")
        tty.shows(": Command line")

        tty.send(b":se\t")
        tty.shows("› set")
        tty.send(b"\x1b[Z")  # Shift+Tab selects the last match.
        tty.shows("› settings")
        tty.send(b"\r")
        tty.shows("Settings ›")
        tty.send(b"\x1b")
        tty.shows(": Command line")

        tty.send(b":cd No\t")
        tty.shows("› cd Notes/")
        tty.send(b"\r")
        tty.shows("alpha.md")
        tty.send(b":op\t")
        tty.shows("› open")
        tty.send(b"wh\t")
        tty.shows("› open white space.txt")
        tty.send(b"\r")
        tty.shows("A file with spaces")
        tty.shows("Vim normal")

        tty.send(b":e @/rea\t")
        tty.shows(":e @/readme.txt")
        tty.send(b"\r")
        tty.shows("Plain text document")
        tty.quit()

    def test_keyboard_capture_from_the_editor_saves_and_disables_a_binding(self):
        home = TemporaryDirectory()
        self.addCleanup(home.cleanup)
        bshrc = Path(home.name) / ".bshrc"
        bshrc.write_text("# My settings\n")
        _, tty = self.start(env={"HOME": home.name})
        tty.send(FOCUS_EDITOR + b"\x1b[24~")
        tty.shows("Hotkeys · search a command or key")
        tty.send(b"Capture a key combination\r")
        tty.shows("Press a keyboard combination")
        tty.send(b"\x1b[19~")  # F8
        tty.shows("F8 · Larger Linux console font")
        tty.send(b"Bind focus-files\r")
        tty.shows("Saved f8 in ~/.bshrc.")
        self.assertEqual(bshrc.read_text(), "# My settings\n# yhwh-key f8 focus-files\n")
        tty.send(b"\x1b[19~\x1b[47;6u")
        tty.shows("Keyboard help")
        tty.send(b"\x1b")
        tty.shows(": Command line")
        tty.send(b"\x1b[24~")
        tty.send(b"Capture a key combination\r")
        tty.shows("Press a keyboard combination")
        tty.send(b"\x1b[19~Disable combination\r")
        tty.shows("Saved f8 in ~/.bshrc.")
        self.assertEqual(bshrc.read_text(), "# My settings\n# yhwh-key f8 off\n")

    def test_alt_bracket_steps_back_through_mail_catalog(self):
        _, tty = self.start()
        tty.send(b"\x1bp")
        tty.shows("Commands ›")
        tty.send(b"Toggle developer mode\r")
        tty.shows("[x] ιχ")
        tty.send(b"\x1bm")
        tty.shows("All emails")
        tty.send(b"All emails\r")
        tty.shows("All emails · YHWH-ness")
        tty.send(b"Genesis\r")
        tty.shows("All emails · Genesis")
        key = b"\x1b[91;3u"
        tty.send(key)
        tty.shows("All emails · YHWH-ness")
        tty.send(key)
        tty.wait_for(lambda lines: any(line.startswith("Inbox") and line.endswith("›") for line in lines))
        tty.send(key)
        tty.shows("Ln 1, Col 1")
        tty.quit()

    def test_window_session_reports_tabs_and_applies_external_anchor_changes(self):
        runtime = TemporaryDirectory()
        self.addCleanup(runtime.cleanup)
        root, tty = self.start(env={"XDG_RUNTIME_DIR": runtime.name})
        registry = Path(runtime.name) / f"yhwh-sessions-{os.getuid()}"
        tty.wait_for(lambda lines: registry.exists() and bool(list(registry.glob("*.json"))))
        record = next(registry.glob("*.json"))
        state = json.loads(record.read_bytes())
        first = state["tabs"][0]
        self.assertEqual(state["active"], first["id"])
        self.assertEqual(first["cwd"], str(root))
        tty.send(b"\x10New app tab\r")
        tty.wait_for(lambda lines: len(json.loads(record.read_bytes())["tabs"]) == 2)
        second_root, second_tty = self.start(env={"XDG_RUNTIME_DIR": runtime.name})
        second_tty.wait_for(lambda lines: len(list(registry.glob("*.json"))) == 2)

        def yhwh(*args):
            return subprocess.check_output([REPO / "bin/yhwh", *args], cwd=root, text=True,
                                           env={**os.environ, "XDG_RUNTIME_DIR": runtime.name, "YHWH_TAB_ANCHOR": ""})

        self.assertEqual(yhwh("ps").splitlines(), [
            "window\ttab\t@\tcwd",
            f"1\t1\t{root}\t{root}",
            f"1\t2\t{root}\t{root}",
            f"2\t1\t{second_root}\t{second_root}",
        ])
        self.assertEqual(yhwh("get", "at").strip(), str(second_root))
        yhwh("set", "at", "1", "1", "Notes")
        self.assertEqual(yhwh("get", "at", "1", "1").strip(), str(root / "Notes"))
        self.assertEqual(yhwh("get", "at", "1", "2").strip(), str(root))
        tty.send(b"\x1b[5;5~" + FOCUS_FILES)
        tty.shows("Notes")
        tty.send(b"@")
        tty.shows("alpha.md")
        yhwh("set", "at", "--all")
        self.assertTrue(all(row.split("\t")[2] == str(root) for row in yhwh("ps").splitlines()[1:]))
        tty.quit()
        self.assertFalse(record.exists())
        second_tty.quit()
        self.assertEqual(yhwh("ps").strip(), "window\ttab\t@\tcwd")

    def test_focus_keys_keep_editor_and_shell_input_and_restore_maximized_shell(self):
        _, tty = self.start("linux", size=(24, 80))
        tty.shows(": Command line")
        tty.send(b"\t")
        tty.shows("Ln 1, Col 1")
        tty.send(b"iA\tB")
        tty.shows("A   B")
        tty.send(b"\x1bh")
        tty.shows(": Command line")
        tty.send(b"\x1bj")
        tty.shows("Alt+K Focus up")
        tty.send(b"printf '%s\\n' readm\t\r")
        tty.exact_line("readme.txt")
        tty.send(ALT_ENTER + F1_LINUX)
        tty.shows("Help & keys")
        tty.wait_for(lambda lines: not any("Shell 1" in line for line in lines))
        tty.send(F1_LINUX)
        tty.wait_for(lambda lines: "Shell 1" in lines[3] and all("A   B" not in line for line in lines))
        self.assertIn("Untitled", tty.screen.display[1])
        tty.send(b"\x1bh")
        tty.shows(": Command line")
        tty.send(b"\x1bl")
        tty.shows("A   B")
        tty.send(b"\x1bj")
        tty.shows("Alt+K Focus up")
        tty.send(b"\x1bk")
        tty.shows("Ln 1, Col 6")

    def test_pane_programs_keep_the_files_editor_and_shell_behind_them(self):
        _, tty = self.start()
        tty.shows("Shell 1")
        tty.send(FOCUS_TERMINAL + b"value=preserved; echo shell-ready\r")
        tty.exact_line("shell-ready")
        tty.send(FOCUS_FILES + b":run echo files-program\r")
        tty.shows("Enter Back")
        tty.wait_for(lambda lines: any(line.partition("│")[0].strip() == "files-program" for line in lines))
        tty.send(b"\r" + FOCUS_EDITOR + b"\x1bx")
        tty.shows("Run in Editor")
        tty.send(b"echo editor-program\r")
        tty.exact_line("editor-program")
        tty.shows("Enter Back")
        tty.send(b"q" + FOCUS_TERMINAL + b"\x1bx")
        tty.shows("Run in Terminal")
        tty.send(b'echo terminal-program; read word; echo "got $word"\r')
        tty.exact_line("terminal-program")
        tty.send(FOCUS_FILES)
        tty.shows("readme.txt")
        tty.send(FOCUS_TERMINAL + b"answer\r")
        tty.exact_line("got answer")
        tty.send(b"\x1bw")
        tty.shows("Shell 1")
        tty.send(b'echo "$value"\r')
        tty.exact_line("preserved")
        tty.send(b"\x1bx")
        tty.shows("Run in Terminal")
        tty.quit()

    def test_standalone_bash_loads_user_aliases_and_keeps_files_in_sync(self):
        home = TemporaryDirectory()
        self.addCleanup(home.cleanup)
        home_dir = Path(home.name)
        (home_dir / ".bashrc").write_text('cd() { [[ $1 == eu ]] && builtin cd -- ./Europe; }\nalias gotest=cd\n'
                                         'PS1="\\W $ "\n'
                                         'yhwh_cd() { printf "now %s\\n" "${PWD##*/}"; }\n')
        root_rc = home_dir / "root-bashrc"
        root_rc.touch()
        root, tty = self.start(env={"HOME": home.name, "YHWH_HOME": home.name, "YHWH_NO_SHELL_RC": "0",
                                    "YHWH_ROOT_BASHRC": str(root_rc)})
        (root / "Europe").mkdir()
        (root / "Europe/eu-marker.txt").write_text("a file in the other directory")
        tty.shows("Shell 1")
        tty.send(FOCUS_TERMINAL + b"gotest eu\r")
        tty.exact_line("now Europe")
        tty.shows("eu-marker.txt")
        tty.send(FOCUS_FILES + b"h")
        tty.exact_line(f"now {root.name}")
        tty.send(FOCUS_TERMINAL + b'echo "$EDITOR"\r')
        tty.exact_line("vim")
        tty.send(FOCUS_FILES + b":open readme.txt\r")
        tty.shows("Vim normal")
        tty.quit()

    def media_workspace(self, filename, terminal, *, direct=False, install_status=None, playlist=False, home=None):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        root = Path(directory.name)
        tools = root / ".bin"
        tools.mkdir()
        player = tools / ("mpv" if install_status is None else "mpv-package")
        player.write_text(f"#!{sys.executable}\n" + """
import json
import os
from pathlib import Path
import sys
import termios

Path("playback.json").write_text(json.dumps({
    "args": sys.argv[1:],
    "same_tty": os.tcgetpgrp(0) == os.tcgetpgrp(1) and termios.tcgetwinsize(0) == termios.tcgetwinsize(1),
    "host_tty": os.ttyname(0) == os.environ["SHADDAI_TEST_TTY"],
    "size": termios.tcgetwinsize(1),
    "TERM": os.environ["TERM"],
    "display": os.environ.get("DISPLAY"),
    "wayland": os.environ.get("WAYLAND_DISPLAY"),
}))
print("Terminal media playing", flush=True)
input()
""")
        player.chmod(0o755)
        executable_path = str(tools) + os.pathsep + os.environ["PATH"]
        if install_status is not None:
            # Keep the package manager and installed player independent of the test host.
            executable_path = str(tools)
            for name in ("dirname", "realpath"):
                (tools / name).symlink_to(shutil.which(name))
            installer = tools / "nix"
            installer.write_text(f"#!{sys.executable}\n" + f"status = {install_status}\n" + """
import json
import os
from pathlib import Path
import sys

with (Path(os.environ["XDG_CONFIG_HOME"]) / "installations.jsonl").open("a") as log:
    print(json.dumps({"args": sys.argv[1:], "same_tty": os.ttyname(0) == os.ttyname(1)}), file=log)
if status:
    sys.exit(status)
profile = Path(sys.argv[sys.argv.index("--profile") + 1])
player = profile / "bin/mpv"
player.parent.mkdir(parents=True)
player.symlink_to(Path(__file__).with_name("mpv-package"))
""")
            installer.chmod(0o755)
        path = root / filename
        path.write_bytes(b"\0")
        launcher, args = LAUNCHER, [path] if direct else None
        if playlist:
            (root / "-next\nclip.mp4").write_bytes(b"\0")
            launcher = tools / "play-clips"
            launcher.write_text(f"#!/bin/sh\nfind . -name '*.mp4' -print0 | xargs -0 -r {shlex.quote(str(LAUNCHER))} play --\n")
            launcher.chmod(0o755)
            args = []
        tty = WorkspaceTTY(root, terminal, launch=launcher, args=args, env={
            "PATH": executable_path,
            "DISPLAY": ":777",
            "WAYLAND_DISPLAY": "wayland-test",
            "YHWH_OPENER": "/no-desktop-opener",
            **({"SHADDAI_REBUILD": "0"} if install_status is not None else {}),
            **({"HOME": home} if home else {}),
        })
        self.addCleanup(tty.close)
        return path, tty

    def assert_terminal_playback(self, path, tty, term, output):
        tty.shows("Terminal media playing")
        playback = json.loads((path.parent / "playback.json").read_text())
        self.assertTrue(playback["same_tty"])
        self.assertTrue(playback["host_tty"])
        self.assertEqual(playback["size"], [30, 110])
        self.assertEqual(playback["TERM"], term)
        self.assertIsNone(playback["display"])
        self.assertIsNone(playback["wayland"])
        self.assertIn(output, playback["args"])
        self.assertEqual(playback["args"][-2:], ["--", str(path)])
        before_quit = len(tty.output)
        tty.send(b"q\r")
        tty.wait_for(lambda lines: any("Shaddai" in line for line in lines)
                     and b"Shaddai" in tty.output[before_quit:])

    def test_media_path_on_launch_plays_in_the_linux_terminal(self):
        path, tty = self.media_workspace("-still image.PNG", "linux", direct=True)
        self.assert_terminal_playback(path, tty, "linux", "--vo=tct")
        tty.quit()

    def assert_embedded_video(self, path, tty):
        tty.shows("Terminal media playing")
        playback = json.loads((path.parent / "playback.json").read_text())
        self.assertFalse(playback["host_tty"])
        self.assertLess(playback["size"][0], 30)
        self.assertIn("--vo=tct", playback["args"])
        self.assertIn("--input-terminal=no", playback["args"])
        self.assertEqual(playback["args"][-2:], ["--", str(path)])
        tty.shows("Space Play/Pause")
        self.assertFalse(any("Shell 1" in line for line in tty.screen.display))
        self.assertEqual(sum(path.name in line for line in tty.screen.display), 1)

    def test_files_opens_video_in_main_pane_and_logs_its_shortcuts(self):
        home = TemporaryDirectory()
        self.addCleanup(home.cleanup)
        bshrc = Path(home.name) / ".bshrc"
        bshrc.write_text("# My settings\n")
        path, tty = self.media_workspace("sample.MKV", "xterm-ghostty", home=home.name)
        tty.shows("sample.MKV")
        tty.send(b"\x02")
        tty.shows("Shell 1")
        tty.send(b"\x1bf")
        tty.send(b"j\r")
        self.assert_embedded_video(path, tty)
        tty.send(b"\x14")  # Open another tab while mpv is running.
        tty.shows("Ln 1, Col 1")
        tty.send(b"\x1b[49;5u")  # Ctrl+1 from CSI-u.
        tty.shows("Space Play/Pause")
        tty.send(b"\x1b2")  # Alt+2 from mpv's pane.
        tty.shows("Ln 1, Col 1")
        tty.send(b"\x1b1")
        tty.shows("Space Play/Pause")
        tty.send(b"\x1b[1;2C\x1b[47;6u")
        tty.shows("Keyboard help")
        tty.send(b"Help rebinding recently triggered key combos\r")
        tty.shows("Shift+Right")
        tty.send(b"Shift+Right\r")
        tty.shows("Bind video-seek-forward-3")
        tty.send(b"Bind video-seek-forward-60\r")
        tty.shows("Saved shift+right")
        self.assertEqual(bshrc.read_text(), "# My settings\n# yhwh-key shift/right video-seek-forward-60 video\n")
        tty.send(b"\x1b[1;2C\x1b[27;6;63~")
        tty.shows("Keyboard help")
        tty.send(b"Help rebinding recently triggered key combos\r")
        tty.shows("Video seek forward 60 (Video, custom)")
        tty.send(b"\x1b")
        tty.shows("Space Play/Pause")
        tty.send(F6)
        tty.shows(": Command line")
        tty.send(F6)
        tty.shows("Shell 1")
        tty.send(F6)
        tty.shows("Space Play/Pause")
        tty.send(SHIFT_F6)
        tty.shows("New shell")
        tty.send(F6 + b"q")
        tty.shows("Ln 1, Col 1")
        tty.quit()

    def test_xargs_playlist_preserves_filenames_and_uses_tty_for_input(self):
        path, tty = self.media_workspace("first clip.mp4", "linux", playlist=True)
        tty.shows("Terminal media playing")
        playback = json.loads((path.parent / "playback.json").read_text())
        self.assertTrue(playback["same_tty"])
        args = playback["args"]
        self.assertCountEqual(args[args.index("--") + 1:], [str(path), str(path.parent / "-next\nclip.mp4")])
        config = next(item.partition("=")[2] for item in args if item.startswith("--input-conf="))
        self.assertIn("Ctrl+RIGHT seek 60 exact", Path(config).read_text())
        tty.send(b"q\r")
        tty.wait_exit()

    def test_video_guide_returns_to_the_same_pane(self):
        _, tty = self.start("linux", size=(24, 80))
        tty.shows("Video  Quit")
        tty.send(b":play\r")
        tty.shows("xargs -0 -r shaddai play --")
        tty.shows("Ctrl+Up/Down  Volume")
        tty.send(b"q")
        tty.shows(": Command line  q Quit")
        tty.send(b"q")
        tty.wait_exit()

    def test_video_installs_mpv_then_reuses_it_for_the_next_open(self):
        path, tty = self.media_workspace("sample.MKV", "linux", direct=True, install_status=0)
        self.assert_embedded_video(path, tty)
        log = path.parent / "installations.jsonl"
        first_install = log.read_text()
        installation = json.loads(first_install)
        self.assertTrue(installation["same_tty"])
        profile = path.parent / "shaddai/var/mpv-profile"
        self.assertEqual(installation["args"][-3:], ["--profile", str(profile), "nixpkgs#mpv"])

        tty.send(b"q\x1bf:play sample.MKV\r")
        self.assert_embedded_video(path, tty)
        self.assertEqual(log.read_text(), first_install)
        tty.quit()

    def test_video_installation_failure_returns_to_workspace(self):
        path, tty = self.media_workspace("sample.MKV", "xterm-256color", install_status=1)
        tty.shows("sample.MKV")
        tty.send(b"j\r")
        tty.shows("Could not install mpv (installer exited 1).")
        self.assertFalse((path.parent / "playback.json").exists())
        tty.quit()

    def test_image_open_does_not_install_mpv(self):
        path, tty = self.media_workspace("sample.PNG", "linux", direct=True, install_status=0)
        tty.shows("Install mpv with terminal video output")
        self.assertFalse((path.parent / "installations.jsonl").exists())
        tty.quit()

    def test_vim_respects_editor_and_leaves_workspace_shortcuts_available(self):
        root, tty = self.start(editor="/usr/bin/nvim -f")
        tty.shows("Shell 1")
        tty.send(b"j\r")
        tty.shows("Vim normal")
        tty.send(b"/document\r")
        tty.shows("Ln 1, Col 12")
        tty.send(b"0x")
        tty.shows("1 lain text document")
        tty.send(b"u")
        tty.shows("1 Plain text document")
        tty.send(b"\x12")  # Ctrl+R is redo in Vim Normal mode.
        tty.shows("1 lain text document")
        tty.send(b"i")
        tty.shows("Vim insert")
        tty.send(b"\x1b")
        tty.shows("Vim normal")
        tty.send(b"0cwVim \x1b")
        tty.shows("Vim text document")
        tty.send(b":wr\t")
        tty.shows(":write")
        tty.send(b"\r")
        tty.shows("Saved readme.txt")
        self.assertEqual((root / "readme.txt").read_text(), "Vim text document\n")
        tty.quit()

    def test_plain_editor_keys_can_be_set_from_the_workspace(self):
        root, tty = self.start(editor="nvim", args=["readme.txt"])
        tty.shows("Vim normal")
        tty.send(b":settings\r")
        tty.shows("Settings ›")
        tty.send(b"Files and editor\r")
        tty.shows("Files and editor ›")
        tty.send(b"Editor keys\r")
        tty.shows("Editor keys ›")
        tty.send(b"plain\r")
        tty.shows("Editor keys: plain")
        tty.send(b"Plain: \x13")
        tty.shows("Saved readme.txt")
        self.assertEqual((root / "readme.txt").read_text(), "Plain: Plain text document\n")
        self.assertIn('mode = "plain"', (root / "shaddai/etc/config.toml").read_text())
        tty.quit()

    def test_mouse_sensitivity_settings_validate_and_save_the_percentage(self):
        root, tty = self.start()
        tty.shows(": Command line")

        def open_sensitivity(current):
            tty.send(b":settings\r")
            tty.shows("Settings ›")
            tty.send(b"Appearance\r")
            tty.shows("Appearance ›")
            tty.send(b"Mouse sensitivity\r")
            tty.shows(f"Mouse sensitivity · {current}%")

        open_sensitivity(200)
        tty.shows("400%")
        tty.send(b"401%\r")
        tty.shows("Enter a whole percentage from 50% to 400%.")
        open_sensitivity(200)
        tty.send(b"175%\r")
        tty.shows("Mouse sensitivity set to 175%")
        self.assertIn("mouse_sensitivity = 175", (root / "shaddai/etc/config.toml").read_text())
        open_sensitivity(175)
        tty.quit()

    def test_nano_write_out_and_emacs_control_motion(self):
        root, tty = self.start(editor="nano")
        tty.shows("Shell 1")
        tty.send(b"j\r")
        tty.shows("Ctrl+O Write Out")
        tty.send(b"Nano: \x0f")
        tty.shows("Saved readme.txt")
        self.assertEqual((root / "readme.txt").read_text(), "Nano: Plain text document\n")

        root, tty = self.start(editor="env emacsclient -t")
        tty.shows("Shell 1")
        tty.send(b"j\r")
        tty.shows("Emacs")
        tty.send(b"\x05\x02!")
        tty.shows("Plain text documen!t")
        tty.send(b"\x18\x13")
        tty.shows("Saved readme.txt")
        self.assertEqual((root / "readme.txt").read_text(), "Plain text documen!t\n")

    def test_hidden_shell_keeps_state_and_maximizing_resizes_the_pty(self):
        _, tty = self.start(env={"yhwh_key_terminal_grow": "ctrl/shift/up"})
        tty.shows("Shell 1")

        tty.send(TERMINAL)
        tty.send(b"printf 'MAXIMIZED: '; stty size\r")
        tty.exact_line("MAXIMIZED: 25 80")
        tty.send(TERMINAL)
        tty.wait_for(lambda lines: not any("Shell 1" in line for line in lines))
        tty.send(b"\x1b[96;5u")
        tty.shows("New shell")
        tty.send(b"export SHADDAI_TEST=kept; stty size\r")
        tty.exact_line("8 80")

        tty.send(b"\x1b[1;6A")  # Ctrl+Shift+Up changes the split height.
        tty.send(TERMINAL + TERMINAL)
        tty.wait_for(lambda lines: not any("Shell 1" in line for line in lines))
        tty.send(TERMINAL)
        tty.shows("New shell")
        tty.send(b"printf 'RESTORED: '; stty size\r")
        tty.exact_line("RESTORED: 9 80")
        tty.send(b'printf "state-%s\\n" "$SHADDAI_TEST"\r')
        tty.exact_line("state-kept")

        tty.send(ALT_ENTER)
        tty.wait_for(lambda lines: "Terminal" in lines[2] and "Shell 1" in lines[3])
        tty.send(b"stty size\r")
        tty.exact_line("25 80")

        tty.click(tty.screen.display[3].index(" + ") + 2, 4)
        tty.shows("Shell 2")
        tty.send(b'printf "state-%s\\n" "${SHADDAI_TEST:-empty}"\r')
        tty.exact_line("state-empty")

        tty.send(b"\x1b[")
        tty.exact_line("state-kept")

        tty.send(b"\x1bT")
        tty.shows("Shell 3")
        tty.send(b"printf 'right-%s\\n' neighbor\r")
        tty.exact_line("right-neighbor")
        tty.send(b"\x1b[")
        tty.exact_line("state-empty")
        tty.click(tty.screen.display[3].index("Shell 2 ×") + len("Shell 2 ") + 1, 4)
        tty.exact_line("right-neighbor")
        self.assertNotIn("Shell 2", tty.screen.display[3])
        tty.send(b"\x1bw")
        tty.exact_line("state-kept")

        tty.send(b'printf "\\033[?1049h\\033[H\\033[2Jalt-%s\\n" "screen"\r')
        tty.exact_line("alt-screen")
        tty.send(b'printf "\\033[?1049l"\r')
        tty.exact_line("state-kept")

        tty.send(b'printf "started-%s\\n" "sleep"; sleep 60\r')
        tty.exact_line("started-sleep")
        tty.send(b"\x03")
        tty.send(b'printf "received-%s\\n" "interrupt"\r')
        tty.exact_line("received-interrupt")
        tty.quit()

    def test_pane_shortcuts_restore_the_previous_layout_on_a_linux_terminal(self):
        _, tty = self.start("linux")
        tty.shows("Shell 1")
        tty.send(b"\x0f")
        tty.shows("Quick open")
        tty.send(b"readme\r")
        tty.shows("Plain text document")

        def layout(*, files, terminal, document):
            tty.wait_for(lambda lines: all(any(text in line for line in lines) == visible
                         for text, visible in (("Notes", files), ("Shell 1", terminal), ("Plain text document", document))))

        toggle_files = b"\x1b[101;6u"
        toggle_terminal = b"\x1b[98;6u"
        toggle_focus_area = b"\x1b[102;6u"
        tty.send(toggle_terminal)
        layout(files=True, terminal=True, document=False)
        tty.send(b"saved=alive\r")
        tty.shows("saved=alive")
        tty.send(toggle_files)
        layout(files=False, terminal=True, document=False)
        tty.send(toggle_focus_area)
        layout(files=False, terminal=False, document=True)
        tty.send(toggle_focus_area)
        layout(files=False, terminal=True, document=False)
        tty.send(b"printf 'shell-%s\\n' \"$saved\"\r")
        tty.exact_line("shell-alive")
        tty.send(toggle_files)
        layout(files=True, terminal=True, document=False)
        tty.send(toggle_terminal)
        layout(files=True, terminal=False, document=True)
        tty.send(TERMINAL)
        layout(files=True, terminal=True, document=True)
        tty.send(toggle_focus_area)
        layout(files=False, terminal=False, document=True)
        tty.send(toggle_focus_area)
        layout(files=True, terminal=True, document=True)
        tty.quit()

    def test_files_zoom_preview_and_document_tabs_on_a_linux_terminal(self):
        root, tty = self.start("linux")
        tty.shows("Shell 1")

        tty.send(b"\x04")
        tty.shows("Places")
        tty.shows("alpha.md")
        tty.wait_for(lambda lines: not any("Shell 1" in line for line in lines))
        self.assertEqual(tty.screen.display[1].strip(), "Untitled ×  +")

        tty.send(b"j")
        tty.shows("Plain text document")
        tty.send(b"\r")
        tty.shows("Ln 1, Col 1")
        tty.send(b"iEdited: ")
        tty.shows("Edited: Plain text document")

        tty.send(b"\x14\x0f")  # New app tab, then open into it.
        tty.shows("Quick open")
        tty.send(b"alpha\r")
        tty.shows("An Obsidian-style note")
        self.assertTrue(any("readme.txt" in line and "alpha.md" in line for line in tty.screen.display))

        tty.send(b"\x1b1")
        tty.shows("Edited: Plain text document")
        tty.send(b"\x1b[9;5u")  # Ctrl+Tab.
        tty.shows("An Obsidian-style note")
        tty.send(b"\x1b[9;6u")  # Ctrl+Shift+Tab.
        tty.shows("Edited: Plain text document")
        tty.send(b"\x13")
        tty.shows("Saved readme.txt")
        self.assertEqual((root / "readme.txt").read_text(), "Edited: Plain text document\n")

        tty.resize(12, 45)
        tty.shows("Edited: Plain text document")
        tty.send(FOCUS_TERMINAL)
        tty.shows("Shell 1")
        tty.send(b"stty size\r")
        tty.exact_line("7 45")
        tty.click(tty.screen.display[3].index("Shell 1 ×") + len("Shell 1 ") + 1, 4)
        tty.wait_for(lambda lines: any("Edited: Plain text document" in line for line in lines)
                     and all("Shell 1" not in line for line in lines))
        tty.quit()

    def test_closing_a_document_tab_selects_its_neighbor(self):
        root, tty = self.start("linux", args=["readme.txt"], env={"yhwh_terminal": "false"})
        (root / "third.txt").write_text("Third tab content\n")
        tty.shows("Plain text document")
        for filename, text in ((b"alpha", "An Obsidian-style note"), (b"third", "Third tab content")):
            tty.send(b"\x14\x0f")
            tty.shows("Quick open")
            tty.send(filename + b"\r")
            tty.shows(text)

        tty.send(b"\x1b1")
        tty.shows("Plain text document")
        tty.send(b"\x1b2")
        tty.shows("An Obsidian-style note")
        tty.send(b"\x17")
        tty.shows("Third tab content")
        tty.send(b"\x17")
        tty.shows("Plain text document")
        tty.send(b"\x17")
        tty.wait_for(lambda lines: lines[1] == "Untitled ×  +")
        tty.quit()

    def test_mouse_tab_drag_previews_a_gap_and_keeps_the_selected_document(self):
        root, tty = self.start(args=["readme.txt"], env={"yhwh_terminal": "false"})
        (root / "third.txt").write_text("Third tab content\n")
        tty.shows("Plain text document")
        tty.click(tty.screen.display[1].index(" + ") + 2, 2)
        tty.wait_for(lambda lines: lines[1] == "readme.txt ×  Untitled ×  +")
        tty.send(b"\x0falpha\r")
        tty.shows("An Obsidian-style note")
        tty.send(b"\x14\x0f")
        tty.shows("Quick open")
        tty.send(b"third\r")
        tty.shows("Third tab content")

        def tab_row():
            return next((y, line) for y, line in enumerate(tty.screen.display, 1)
                        if all(name in line for name in ("readme.txt", "alpha.md", "third.txt")))

        def mouse(button, x, y, release=False):
            tty.send(f"\x1b[<{button};{x};{y}{'m' if release else 'M'}".encode())

        y, line = tab_row()
        self.assertEqual(y, 2)
        first, last = line.index("readme.txt") + 2, line.index("third.txt") + len("third.txt")
        mouse(0, first, y)
        mouse(32, last, y)
        tty.shows("third.txt ×┃")
        mouse(0, last, y + 1, release=True)
        tty.wait_for(lambda _: "┃" not in tab_row()[1])
        self.assertLess(tab_row()[1].index("readme.txt"), tab_row()[1].index("alpha.md"))

        mouse(0, first, y)
        mouse(32, last, y)
        tty.shows("third.txt ×┃")
        mouse(0, last, y, release=True)
        tty.shows("alpha.md ×  third.txt ×  readme.txt ×")
        tty.shows("Third tab content")
        tty.send(b"\x1b3")
        tty.shows("Plain text document")
        tty.send(TERMINAL + TERMINAL)
        tty.wait_for(lambda lines: "Shell 1" in lines[3])
        self.assertEqual(tab_row()[0], y)
        alpha = tab_row()[1].index("alpha.md") + 2
        tty.click(alpha, y)
        tty.shows("An Obsidian-style note")
        third_close = tab_row()[1].index("third.txt ×") + len("third.txt ") + 1
        tty.click(third_close, y)
        tty.wait_for(lambda lines: lines[1] == "alpha.md ×  readme.txt ×  +")
        tty.shows("An Obsidian-style note")
        readme = tty.screen.display[1].index("readme.txt") + 2
        tty.click(readme, y, button=1)
        tty.wait_for(lambda lines: lines[1] == "alpha.md ×  +")
        tty.shows("An Obsidian-style note")
        tty.quit()

    def test_file_operations_keep_an_open_document_attached_to_its_new_path(self):
        root, tty = self.start()
        tty.shows("readme.txt")
        tty.send(b"j\r")
        tty.shows("Plain text document")
        tty.send(b"iEdited: \x1bf")
        tty.shows("/ Filter")
        tty.send(b"r")
        tty.shows("Rename")
        tty.send(b"\x15moved.txt\r")
        tty.shows("moved.txt")
        self.assertFalse((root / "readme.txt").exists())
        tty.send(b"\x13")
        tty.shows("Saved moved.txt")
        self.assertEqual((root / "moved.txt").read_text(), "Edited: Plain text document\n")

        tty.send(b"y")
        tty.shows("Copied moved.txt")
        tty.send(b":cd Notes\rp")
        tty.wait_for(lambda lines: (root / "Notes/moved.txt").exists())
        self.assertEqual((root / "Notes/moved.txt").read_text(), "Edited: Plain text document\n")
        tty.send(b"p")
        tty.shows("Already exists: moved.txt")
        tty.quit()

    def test_parent_is_the_first_file_row_in_empty_and_filtered_directories(self):
        root, tty = self.start()
        (root / "Notes/Empty folder").mkdir()

        def first_row_is_parent(lines):
            return any(line.startswith("Files") and lines[index + 1].partition("│")[0].strip() == ".."
                       for index, line in enumerate(lines[:-1]))

        tty.wait_for(first_row_is_parent)
        tty.send(b"\x04")
        tty.wait_for(lambda lines: any(line.startswith("Places") and line.split("│", 2)[1].strip() == ".."
                                      for line in lines if "│" in line))
        self.assertFalse(any(line.partition("│")[0].strip() == "Parent" for line in tty.screen.display))
        tty.send(b"\x04")
        tty.wait_for(first_row_is_parent)
        tty.send(b"\r")
        tty.shows("Empty folder/")
        tty.send(b"\r")
        tty.wait_for(lambda lines: first_row_is_parent(lines) and
                     any(line.partition("│")[0].strip() == "Empty folder" for line in lines))
        tty.send(b"\r")
        tty.shows("alpha.md")
        tty.send(b"/impossible-match\r")
        tty.shows("No matches")
        tty.wait_for(first_row_is_parent)
        tty.send(b"grD\r")
        tty.shows("readme.txt")
        self.assertTrue((root / "Notes/Empty folder").is_dir())
        tty.quit()

    def test_shipped_key_actions_have_a_terminal_handler(self):
        with TemporaryDirectory() as folder, patch.dict(os.environ, {
                "HOME": folder, "YHWH_CONFIG_HOME": folder, "YHWH_SYSTEM_CONFIG": folder,
                "YHWH_USER_PREFIX": folder, "YHWH_NO_SHELL_RC": "1"}):
            root = Path(folder)
            workspace = Workspace(root, Config(root))
            actions = workspace.key_actions()
            keys = workspace.config.yhwh.keys()
            self.assertIn("ctrl/t", keys)
            for context in ("files", "editor", "markdown", "terminal", "document"):
                for binding in workspace.effective_keys(context, keys):
                    command = binding.command_for("editor" if context == "markdown" else context)
                    if binding.path.resolve().is_relative_to(REPO / "etc/keys"):
                        self.assertTrue(command, (context, binding.name, "The shipped binding needs a portable action"))
                    if command:
                        self.assertIn(command, actions, (context, binding.name))

    def test_shared_files_shortcuts_and_terminal_mouse(self):
        _, tty = self.start(env={"yhwh_terminal": "false", "SHADDAI_PREFIX": ".shaddai-test"})
        tty.shows("readme.txt")
        tty.send(b"\x1bpFiles: Icon view\r")
        tty.shows("Icon view")
        tty.send(b"\x1bpFiles: List view\r")
        tty.shows("List view")

        def click(name):
            row = next(index for index, line in enumerate(tty.screen.display, 1) if name in line)
            tty.send(f"\x1b[<0;8;{row}M\x1b[<0;8;{row}m".encode())

        click("Notes/")
        tty.shows("alpha.md")
        tty.send(b"\x01")
        tty.shows("3 selected")
        click("Notes/")
        tty.shows("Notes/")
        click("readme.txt")
        tty.shows("Plain text document")
        tty.quit()

    def test_shared_markdown_keys_source_reading_and_initial(self):
        root, tty = self.start(env={"yhwh_terminal": "false"}, args=["Notes/alpha.md"])
        tty.shows("An Obsidian-style note")
        tty.send(b"i\x02Bold\x13")
        tty.shows("Saved alpha.md")
        self.assertEqual((root / "Notes/alpha.md").read_text(), "**Bold**# Alpha\nAn Obsidian-style note\n")
        tty.send(b"\x05")
        tty.shows("Markdown Source")
        tty.send(b"\x12")
        tty.shows("alpha.md · Reading")
        tty.send(FOCUS_FILES + b":initial\r")
        tty.shows("Initial ›")
        tty.send(b"echo Hello | grep Hello\r")
        tty.shows("Initial · Output")
        tty.shows("Hello")
        tty.quit()

    def test_initial_creates_a_place_and_opens_a_shell_name(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        profile = Path(directory.name) / "prefixes"
        root, tty = self.start(env={"yhwh_terminal": "false", "PREFIX_FILE": str(profile)})
        tty.shows("readme.txt")
        tty.send(b":initial\r")
        tty.shows("Initial ›")
        tty.send(b"add name place civ Workshop\r")
        tty.shows("Workshop")
        self.assertEqual(sorted(path.name for path in (root / "Workshop").iterdir()), ["bin", "etc", "lib"])
        tty.send(b":places\r")
        tty.shows("Enable prefix")
        tty.send(b"Enable prefix\r")
        tty.shows("Place with bin, lib, and etc")
        tty.send(b"\r")
        tty.shows("Enabled")
        self.assertIn(str(root / "Workshop"), profile.read_text().splitlines())
        tty.send(b":initial\r")
        tty.shows("Initial ›")
        tty.send(b"add name thing all greet\r")
        tty.shows("greet() {")
        self.assertEqual((root / "Workshop/lib/bash/greet.sh").read_text(), "greet() {\n    :\n}\n")
        self.assertTrue(os.access(root / "Workshop/bin/greet", os.X_OK))
        tty.quit()


class TerminalScreenTests(unittest.TestCase):
    def test_gpm_pointer_can_reach_every_graphical_cell(self):
        grid = Size(rows=33, columns=120)
        display = ConsoleDisplay("/dev/tty2", "mpv", Mock(), Mock(), console_size=lambda: grid)
        display.frame_pixels = (1920, 1080)
        display.fit_mouse_grid()

        self.assertEqual(display.move_pointer(1, 1, 0, 0), Point(0, 0))
        start = display.pointer
        self.assertEqual(display.move_pointer(2, 2, 1, 1), Point(0, 0))
        self.assertLess(0, display.pointer.x - start.x)
        self.assertLess(display.pointer.x - start.x, display.paint.cell_width)
        self.assertLess(0, display.pointer.y - start.y)
        self.assertLess(display.pointer.y - start.y, display.paint.cell_height)
        display.move_pointer(1, 1, -1, -1)
        self.assertEqual(display.pointer, start)

        # GPM's absolute positions stop at the console edges, but its deltas continue.
        points = {Point(0, 0)}
        for step in range(2, grid.columns * 4):
            points.add(display.move_pointer(min(step, grid.columns), min(step, grid.rows), 1, 1))
        self.assertEqual({point.x for point in points}, set(range(display.size.columns)))
        self.assertEqual({point.y for point in points}, set(range(display.size.rows)))
        self.assertEqual(display.pointer, Point(display.paint.right - 1, display.paint.bottom - 1))

        grid = Size(rows=25, columns=80)
        display.fit_mouse_grid()
        self.assertEqual(display.size, grid)
        self.assertIsNone(display.pointer)
        self.assertEqual(display.move_pointer(81, 26, 0, 0), Point(79, 24))

    def test_gpm_click_uses_the_painted_pointer(self):
        grid = Size(rows=33, columns=120)
        display = ConsoleDisplay("/dev/tty2", "mpv", Mock(), Mock(), console_size=lambda: grid)
        display.frame_pixels = (1920, 1080)
        display.fit_mouse_grid()
        display.ready = True
        workspace = SimpleNamespace(graphics=display)

        handler = Mock()
        handlers = MouseHandlers()
        handlers.set_mouse_handler_for_range(1, 2, 0, 1, handler)
        mouse = ConsoleMouse.__new__(ConsoleMouse)
        mouse.number, mouse.pointer = 2, True
        mouse.hover = lambda: False
        mouse.project = lambda *coordinates: Workspace.console_point(workspace, *coordinates)
        mouse.app = SimpleNamespace(
            renderer=SimpleNamespace(last_rendered_screen=SimpleNamespace(height=grid.rows), mouse_handlers=handlers),
            output=SimpleNamespace(get_size=lambda: display.size), invalidate=Mock(),
        )
        mouse.dispatch((0, 0, 2, 0, 0, 1, 1, MOVE, 0, 0, 0, 0))
        for x in (2, 3, 4):
            mouse.dispatch((0, 0, 2, 1, 0, x, 1, MOVE, 0, 0, 0, 0))

        handler.assert_not_called()
        mouse.app.invalidate.assert_not_called()
        mouse.dispatch((4, 0, 2, 0, 0, 4, 1, UP, 0, 0, 0, 0))
        handler.assert_called_once()
        released = handler.call_args.args[0]
        self.assertEqual(released.position, Point(1, 0))
        self.assertEqual((released.event_type, released.button), (MouseEventType.MOUSE_UP, MouseButton.LEFT))

    def test_gpm_release_and_wheel_dispatch_mouse_events(self):
        handler = Mock()
        handlers = MouseHandlers()
        handlers.set_mouse_handler_for_range(0, 10, 0, 10, handler)
        mouse = ConsoleMouse.__new__(ConsoleMouse)
        mouse.number, mouse.pointer = 2, False
        mouse.project = lambda x, y, _dx, _dy: (Point(x - 1, y - 1), False)
        mouse.app = SimpleNamespace(renderer=SimpleNamespace(last_rendered_screen=SimpleNamespace(height=10), mouse_handlers=handlers),
                                    output=SimpleNamespace(get_size=lambda: SimpleNamespace(columns=10)), invalidate=Mock())
        mouse.dispatch(EVENT.unpack(EVENT.pack(4, 4, 2, 0, 0, 5, 3, UP, 0, 0, 0, 0)))
        released = handler.call_args.args[0]
        self.assertEqual((released.position.x, released.position.y), (4, 2))
        self.assertEqual((released.event_type, released.button), (MouseEventType.MOUSE_UP, MouseButton.LEFT))
        self.assertIn(MouseModifier.CONTROL, released.modifiers)
        mouse.dispatch(EVENT.unpack(EVENT.pack(0, 0, 2, 0, 0, 5, 3, 0, 0, 0, 0, -1)))
        self.assertEqual(handler.call_args.args[0].event_type, MouseEventType.SCROLL_DOWN)
        self.assertEqual(mouse.app.invalidate.call_count, 2)

    def test_gpm_projects_every_delta_and_dispatches_distinct_drag_cells(self):
        handler = Mock()
        handlers = MouseHandlers()
        handlers.set_mouse_handler_for_range(0, 10, 0, 10, handler)
        mouse = ConsoleMouse.__new__(ConsoleMouse)
        mouse.number, mouse.pointer, mouse.last_motion = 2, True, None
        mouse.project = Mock(side_effect=[(Point(x, 0), True) for x in (0, 0, 1, 1, 1)])
        mouse.app = SimpleNamespace(renderer=SimpleNamespace(last_rendered_screen=SimpleNamespace(height=10), mouse_handlers=handlers),
                                    output=SimpleNamespace(get_size=lambda: Size(rows=10, columns=10)), invalidate=Mock())
        for kind, mods in ((DRAG, 0), (DRAG, 0), (DRAG, 0), (DRAG, 4), (UP, 4)):
            mouse.dispatch((4, mods, 2, 1, 0, 1, 1, kind, 0, 0, 0, 0))

        self.assertEqual(mouse.project.call_count, 5)
        self.assertEqual([call.args[0].position.x for call in handler.call_args_list], [0, 1, 1, 1])
        self.assertEqual(handler.call_args.args[0].event_type, MouseEventType.MOUSE_UP)

    def test_vim_private_rendition_query_does_not_interrupt_the_screen(self):
        terminal = TerminalScreen(80, 24, 100, lambda _: None)
        TerminalStream(terminal).feed(b"before\x1b[?4mafter")
        self.assertEqual(terminal.screen.display[0].strip(), "beforeafter")

    def test_private_cursor_position_query_used_by_tmux(self):
        replies = []
        terminal = TerminalScreen(80, 24, 100, replies.append)
        pyte.ByteStream(terminal).feed(b"\x1b[8;12H\x1b[?6n")
        self.assertEqual(replies, ["\x1b[?8;12R"])

    def test_secondary_attributes_do_not_repeat_the_primary_reply(self):
        replies = []
        stream = TerminalStream(TerminalScreen(80, 24, 100, replies.append))
        stream.feed(b"\x1b[c\x1b[>")
        stream.feed(b"c")
        self.assertEqual(replies, ["\x1b[?6c"])


if __name__ == "__main__":
    unittest.main()
