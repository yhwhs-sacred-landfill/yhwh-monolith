import errno
import os
from pathlib import Path
import pty
import re
import select
import signal
from tempfile import TemporaryDirectory
import termios
import time
import unicodedata
import unittest


LAUNCHER = Path(__file__).resolve().parents[3] / "bin" / "shdi"
ROWS, COLUMNS = 32, 112
CSI = re.compile(r"\x1b\[([0-?]*)([ -/]*)([@-~])")


def screen_from_output(output):
    """Read the absolute cursor moves used by the native renderer."""
    screen = [[" "] * COLUMNS for _ in range(ROWS)]
    x = y = 0
    text = output.decode("utf-8", errors="replace")
    i = 0
    while i < len(text):
        character = text[i]
        if character == "\x1b":
            instruction = CSI.match(text, i)
            if not instruction:
                break
            if instruction[3] == "H":
                row, column = instruction[1].split(";")
                x, y = int(column) - 1, int(row) - 1
            i = instruction.end()
            continue
        if character == "\r":
            x = 0
        elif character == "\n":
            y += 1
        elif character >= " " and not unicodedata.combining(character):
            if 0 <= y < ROWS and 0 <= x < COLUMNS:
                screen[y][x] = character
            x += 2 if unicodedata.east_asian_width(character) in ("F", "W") else 1
        i += 1
    return ["".join(row) for row in screen]


class Terminal:
    def __init__(self, root, startup=""):
        self.output = bytearray()
        home = root / "home"
        home.mkdir()
        (home / ".bshrc").write_text(startup, encoding="utf-8")
        workspace = root / "workspace"
        workspace.mkdir()
        (workspace / "alpha-note.md").write_text("# Alpha\n", encoding="utf-8")
        self.pid, self.fd = pty.fork()
        if not self.pid:
            termios.tcsetwinsize(0, (ROWS, COLUMNS))
            os.chdir(workspace)
            os.execve(LAUNCHER, [LAUNCHER], {
                **os.environ,
                "HOME": str(home),
                "TERM": "xterm-256color",
                "LC_ALL": "C.UTF-8",
                "XDG_CONFIG_HOME": str(home / ".config"),
                "XDG_DATA_HOME": str(home / ".local/share"),
                "XDG_STATE_HOME": str(home / ".local/state"),
                "YHWH_CONFIG_HOME": str(home / ".config/yhwh"),
                "YHWH_SYSTEM_CONFIG": str(root / "system"),
                "YHWH_USER_PREFIX": str(home / ".yhwh"),
            })

    def send(self, data):
        os.write(self.fd, data)

    def wait_for(self, predicate):
        end = time.monotonic() + 5
        rows = screen_from_output(self.output)
        while not predicate(rows):
            timeout = end - time.monotonic()
            if timeout <= 0 or not select.select([self.fd], [], [], timeout)[0]:
                raise AssertionError("\n".join(rows))
            try:
                data = os.read(self.fd, 65536)
            except OSError as error:
                if error.errno != errno.EIO:
                    raise
                raise AssertionError(self.output.decode("utf-8", errors="replace")[-1200:]) from error
            self.output.extend(data)
            rows = screen_from_output(self.output)
        return rows

    def finish(self):
        self.send(b"\x1b[21~")
        end = time.monotonic() + 5
        while time.monotonic() < end:
            pid, status = os.waitpid(self.pid, os.WNOHANG)
            if pid:
                self.pid = None
                if status:
                    raise AssertionError(f"shdi exited with status {status}")
                return
            time.sleep(0.02)
        raise AssertionError("shdi stayed open after F10")

    def close(self):
        if self.pid:
            os.kill(self.pid, signal.SIGTERM)
            os.waitpid(self.pid, 0)
        os.close(self.fd)


def shows(rows, text):
    return any(text in row for row in rows)


def terminal_row(rows):
    return next((index for index, row in enumerate(rows) if "Terminal ▾" in row), -1)


class WorkspaceKeys(unittest.TestCase):
    def launch(self, startup=""):
        directory = TemporaryDirectory(prefix="shdi-test.")
        self.addCleanup(directory.cleanup)
        terminal = Terminal(Path(directory.name), startup)
        self.addCleanup(terminal.close)
        terminal.wait_for(lambda rows: shows(rows, "alpha-note.md") and "logos" in rows[-1])
        return terminal

    def test_resize_focus_and_cycle_terminal(self):
        terminal = self.launch("yhwh_shell=/bin/sh\n")
        rows = terminal.wait_for(lambda rows: "│" in rows[5])
        divider = rows[5].index("│")
        terminal.send(b"\x1b[108;4u")  # Alt+Shift+L
        terminal.wait_for(lambda rows: rows[5].find("│") > divider)

        terminal.send(b"\x1b[17~")  # F6 from the document focuses the terminal.
        split = terminal_row(terminal.wait_for(lambda rows: terminal_row(rows) > 0))
        terminal.send(b"\x02")  # Ctrl+B maximizes the split terminal.
        terminal.wait_for(lambda rows: 0 <= terminal_row(rows) < split)
        terminal.send(b"\x02")
        terminal.wait_for(lambda rows: terminal_row(rows) < 0)
        terminal.finish()

    def test_bash_array_override_is_shared_and_tabs_keep_their_panes(self):
        terminal = self.launch("yhwh_keys=(\n 'f5 toggle-files'\n)\n")
        terminal.send(b"\x14")  # Ctrl+T
        terminal.wait_for(lambda rows: rows[3].count("×") == 2)
        terminal.send(b"\x1b[15~")  # F5 invokes the action from .bshrc.
        terminal.wait_for(lambda rows: not shows(rows, "alpha-note.md"))
        terminal.send(b"\x1b1")
        terminal.wait_for(lambda rows: shows(rows, "alpha-note.md"))
        terminal.send(b"\x1b2")
        terminal.wait_for(lambda rows: not shows(rows, "alpha-note.md"))
        terminal.finish()
