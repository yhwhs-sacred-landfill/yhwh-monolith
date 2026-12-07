"""A pane process owns a PTY and a terminal screen, even when hidden."""

import asyncio
import errno
from functools import lru_cache
from itertools import groupby
import os
import pty
import re
import signal
from shlex import quote
import subprocess
from tempfile import TemporaryDirectory
from pathlib import Path
import termios
from urllib.parse import unquote_to_bytes

import pyte
from pyte import modes
from prompt_toolkit.data_structures import Point
from prompt_toolkit.keys import Keys
from prompt_toolkit.layout.controls import UIContent, UIControl
from prompt_toolkit.mouse_events import MouseButton, MouseEventType, MouseModifier


def quote_fish(value):
    return "'" + value.replace("\\", "\\\\").replace("'", "\\'") + "'"


def running_tasks(shells):
    shell_pids = set()
    for shell in shells:
        if shell.exited or shell.pid is None:
            continue
        if shell.program:
            return True
        shell_pids.add(str(shell.pid))
        try:
            foreground = os.tcgetpgrp(shell.fd)
            if foreground > 0 and foreground != shell.pid:
                return True
        except OSError:
            pass
    if not shell_pids:
        return False
    try:
        # An idle shell can still have background jobs on its PTY.
        processes = subprocess.run(["ps", "-A", "-o", "ppid=", "-o", "stat="],
                                   check=True, capture_output=True, text=True, timeout=0.5)
        for row in processes.stdout.splitlines():
            parent, state = row.split()
            if parent in shell_pids and not state.startswith("Z"):
                return True
    except (OSError, subprocess.SubprocessError, ValueError):
        return True
    return False


class TerminalScreen:
    """Route escape sequences to the normal or alternate screen."""

    def __init__(self, columns, rows, history, reply):
        self.normal = pyte.HistoryScreen(columns, rows, history=history)
        self.alternate = pyte.Screen(columns, rows)
        self.screen = self.normal
        self.used_alternate = False
        self.normal.write_process_input = self.alternate.write_process_input = reply

    def __getattr__(self, event):
        # pyte binds stream events once, so look up the active screen at dispatch.
        if event not in pyte.Stream.events:
            raise AttributeError(event)

        def dispatch(*args, **kwargs):
            # DEC private queries such as Vim's CSI ? 4 m are separate from plain CSI commands.
            if not kwargs.get("private"):
                getattr(self.screen, event)(*args, **kwargs)

        return dispatch

    def set_mode(self, *modes, private=False):
        if private and any(mode in modes for mode in (47, 1047, 1049)):
            if self.screen is self.normal:
                self.alternate.reset()
                self.screen = self.alternate
                self.used_alternate = True
        self.screen.set_mode(*modes, private=private)

    def reset_mode(self, *modes, private=False):
        if private and any(mode in modes for mode in (47, 1047, 1049)):
            self.screen = self.normal
        self.screen.reset_mode(*modes, private=private)

    def reset(self):
        self.screen = self.normal
        self.normal.reset()
        self.alternate.reset()

    def report_device_status(self, mode, *, private=False):
        if not private:
            self.screen.report_device_status(mode)
        elif mode == 6:
            # tmux uses DEC's private cursor-position request during startup.
            screen = self.screen
            row = screen.cursor.y + 1
            if modes.DECOM in screen.mode and screen.margins:
                row -= screen.margins.top
            column = min(screen.cursor.x + 1, screen.columns)
            screen.write_process_input(f"\x1b[?{row};{column}R")


class TerminalStream(pyte.ByteStream):
    # pyte drops the '>' intermediate byte and treats secondary DA as primary.
    # A second primary response can reach the shell after tmux finishes probing.
    secondary_attributes = (b"\x1b[>c", b"\x1b[>0c")
    incomplete = (b"\x1b[>0", b"\x1b[>", b"\x1b[", b"\x1b")

    def __init__(self, screen):
        super().__init__(screen)
        self.tail = b""

    def feed(self, data):
        data = self.tail + data
        self.tail = next((prefix for prefix in self.incomplete if data.endswith(prefix)), b"")
        if self.tail:
            data = data[:-len(self.tail)]
        for request in self.secondary_attributes:
            data = data.replace(request, b"")
        super().feed(data)


class Shell:
    def __init__(self, number, command, directory, history, *, environment=None, interactive=(), startup=None,
                 argv=None, program=None, on_directory=None, on_exit=None):
        self.number, self.command, self.directory, self.history = number, command, directory, history
        self.environment = environment if environment is not None else os.environ
        self.argv = list(argv) if argv else [command, "-i"]
        self.program = program
        self.at_prompt_start = True
        self.startup = None
        name = os.path.basename(command)
        self.prompt_markers = (b"\x1b]133;A\x07",)
        if name == "fish":
            self.prompt_markers += (b"\x1b]133;B\x1b\\", b"\x1b]133;B\x07")
        self.hooked = not program and bool(startup and name in ("bash", "zsh", "fish", "sh", "dash", "ash", "ksh"))
        self.read_line_hook = name in ("bash", "zsh")
        self.quote = quote
        self.navigation_file = None
        if startup and not argv and self.read_line_hook and (anchor := self.environment.get("YHWH_TAB_ANCHOR")):
            self.navigation_file = Path(anchor).with_name(f"cd-{number}")
            self.navigation_key = "\x1b[278~\x1b[279~" if name == "bash" else "\x1b[278~"
            self.environment = {**self.environment, "YHWH_NAVIGATION_FILE": str(self.navigation_file)}
        if startup and name == "bash":
            self.argv[1:1] = ["--rcfile", str(startup / "bashrc")]
            if interactive:
                self.startup = TemporaryDirectory(prefix="shaddai-shell-")
                profile = Path(self.startup.name) / "profile"
                profile.write_text("\n".join(interactive) + "\n")
                self.environment = {**self.environment, "YHWH_SHADDAI_PROFILE": str(profile)}
        elif startup and name == "zsh":
            self.startup = TemporaryDirectory(prefix="shaddai-zsh-")
            rcfile = Path(self.startup.name) / ".zshrc"
            rcfile.write_bytes((startup / "zshrc").read_bytes())
            self.environment = {**self.environment,
                                "YHWH_ZDOTDIR": str(Path.home() / (self.environment.get("ZDOTDIR") or ".")),
                                "ZDOTDIR": self.startup.name}
        elif startup and name == "fish" and not argv:
            self.quote = quote_fish
            self.argv.extend(["--init-command", "source " + self.quote(str(startup / "fishrc"))])
        elif startup and self.hooked and not argv:
            self.environment = {**self.environment, "YHWH_HOST_ENV": self.environment.get("ENV", ""), "ENV": str(startup / "shrc")}
        self.on_directory = on_directory
        self.on_exit = on_exit
        self.cwd = str(directory)
        self.prompt_tail = b""
        self.ready = False
        self.navigation = None
        self.commands = []
        self.anchor_changed = False
        self.loop = self.invalidate = self.terminal = self.stream = None
        self.fd = self.pid = None
        self.size = None
        self.exited = False
        self.returncode = None
        self.pending = bytearray()
        self.error = ""
        self.scroll_offset = 0
        self.selection = None
        self.selecting = False

    @property
    def screen(self):
        return self.terminal.screen if self.terminal else None

    def fit(self, columns, rows, invalidate):
        if columns < 2 or rows < 1 or self.exited:
            return
        size = rows, columns
        if self.fd is None:
            self.start(size, invalidate)
        elif self.size != size:
            for screen in (self.terminal.normal, self.terminal.alternate):
                self.resize_screen(screen, columns, rows)
            try:
                termios.tcsetwinsize(self.fd, size)
            except OSError as error:
                if error.errno not in (errno.EIO, errno.ENOTTY):
                    raise
            self.size = size
            invalidate()

    def resize_screen(self, screen, columns, rows):
        if rows < screen.lines:
            # Trim blank space below the cursor before moving visible rows into scrollback.
            drop = max(0, screen.cursor.y - rows + 1)
            if screen is self.terminal.normal:
                screen.history.top.extend(screen.buffer[y] for y in range(drop))
            for y in range(rows):
                screen.buffer[y] = screen.buffer[y + drop]
            for y in range(rows, screen.lines):
                screen.buffer.pop(y, None)
            screen.cursor.y -= drop
            screen.lines = rows
            screen.set_margins()
        if columns < screen.columns:
            screen.cursor.x = min(screen.cursor.x, columns - 1)
        screen.resize(lines=rows, columns=columns)

    def start(self, size, invalidate):
        self.size = size
        self.loop, self.invalidate = asyncio.get_running_loop(), invalidate
        rows, columns = size
        self.terminal = TerminalScreen(columns, rows, self.history, self.write)
        self.stream = TerminalStream(self.terminal)
        try:
            pid, fd = pty.fork()
        except OSError as error:
            self.error, self.exited = str(error), True
            invalidate()
            return
        if pid == 0:
            try:
                termios.tcsetwinsize(0, size)
                os.chdir(self.directory)
                environment = {**self.environment, "TERM": "xterm-256color", "YHWH_INTERFACE": "tty"}
                environment.pop("LINES", None)
                environment.pop("COLUMNS", None)
                os.execvpe(self.command, self.argv, environment)
            except OSError as error:
                os.write(2, f"{error}\r\n".encode(errors="replace"))
            finally:
                os._exit(127)
        self.pid, self.fd = pid, fd
        os.set_blocking(fd, False)
        self.loop.add_reader(fd, self.read)
        invalidate()

    def read(self):
        try:
            data = os.read(self.fd, 65536)
        except BlockingIOError:
            return
        except OSError:
            data = b""
        if data:
            if self.hooked:
                self.read_prompt(data)
            lines = len(self.terminal.normal.history.top)
            self.stream.feed(data)
            if self.scroll_offset:
                updated = len(self.terminal.normal.history.top)
                self.scroll_offset = min(updated, self.scroll_offset + max(0, updated - lines))
        else:
            self.disconnect()
        self.invalidate()

    def read_prompt(self, data):
        self.prompt_tail = (self.prompt_tail + data)[-32768:]
        end, marker = max((self.prompt_tail.rfind(marker), marker) for marker in self.prompt_markers)
        if end < 0:
            return
        prompt = self.prompt_tail[:end]
        reports = re.findall(rb"\x1b\]7;file://[^/]*([^\x07\x1b]*)(?:\x07|\x1b\\)", prompt)
        self.prompt_tail = self.prompt_tail[end + len(marker):]
        self.ready = True
        if reports:
            cwd = os.fsdecode(unquote_to_bytes(reports[-1]))
            if cwd.startswith("/") and "\0" not in cwd:
                self.cwd = cwd
                if self.navigation is None and self.on_directory:
                    self.on_directory(self, cwd)
        self.push_command()

    def navigate(self, directory):
        if not self.hooked:
            return
        self.navigation = str(directory)
        self.push_command()

    def refresh_anchor(self):
        if self.hooked and self.read_line_hook:
            self.anchor_changed = True
            self.push_command()

    def run_command(self, command):
        self.commands.append(command)
        self.push_command()

    def push_command(self):
        if not self.ready:
            return
        if self.anchor_changed:
            self.anchor_changed = False
            self.write("\x1b[277~")
        if self.navigation == self.cwd:
            self.navigation = None
        if self.navigation is not None:
            directory, self.navigation = self.navigation, None
            if self.navigation_file:
                try:
                    self.navigation_file.write_bytes(os.fsencode(directory) + b"\0")
                except OSError:
                    self.stream.feed(b"\r\nYHWH: could not update the shell directory.\r\n")
                    return
                self.ready = False
                self.write(self.navigation_key)
                return
            command = "cd -- " + self.quote(directory)
        elif self.commands:
            command = self.commands.pop(0)
        else:
            return
        self.ready = False
        self.write("\x15 " + command + "\r")

    def disconnect(self):
        if self.fd is not None:
            if not self.loop.is_closed():
                self.loop.remove_reader(self.fd)
                self.loop.remove_writer(self.fd)
            os.close(self.fd)
            self.fd = None
        self.pending.clear()
        self.exited = True
        self.reap()

    def reap(self):
        if self.pid is not None:
            pid, status = os.waitpid(self.pid, os.WNOHANG)
            if pid:
                self.pid = None
                self.returncode = os.waitstatus_to_exitcode(status)
                if self.on_exit:
                    self.on_exit(self)
                self.invalidate()
            elif not self.loop.is_closed():
                self.loop.call_later(0.1, self.reap)

    def close(self):
        self.on_exit = None
        if self.pid is not None:
            try:
                os.killpg(self.pid, signal.SIGHUP)
            except ProcessLookupError:
                pass
        self.disconnect()
        if self.startup:
            self.startup.cleanup()
        if self.navigation_file:
            self.navigation_file.unlink(missing_ok=True)

    def write(self, data):
        if self.fd is not None:
            if self.program:
                self.at_prompt_start = data in ("\r", b"\r")
            self.pending.extend(data.encode() if isinstance(data, str) else data)
            self.flush()

    def flush(self):
        try:
            del self.pending[:os.write(self.fd, self.pending)]
        except BlockingIOError:
            self.loop.add_writer(self.fd, self.flush)
        except OSError:
            # The reader handles EOF after draining the remaining output.
            self.pending.clear()
        if not self.pending:
            self.loop.remove_writer(self.fd)

    def send_keys(self, sequence):
        if self.fd is None:
            return
        screen = self.screen
        self.scroll_offset = 0
        self.selection = None
        for key in sequence:
            data = key.data
            if key.key == Keys.BracketedPaste:
                if 2004 << 5 in screen.mode:
                    data = "\x1b[200~" + data + "\x1b[201~"
            elif 1 << 5 in screen.mode and data in ("\x1b[A", "\x1b[B", "\x1b[C", "\x1b[D", "\x1b[H", "\x1b[F"):
                data = "\x1bO" + data[-1]
            if "\r" in data or "\n" in data:
                self.ready = False
            self.write(data)

    def scroll(self, up):
        if self.screen is not None and self.screen is self.terminal.normal:
            page = max(1, self.screen.lines // 2)
            self.scroll_offset = min(len(self.screen.history.top),
                                     max(0, self.scroll_offset + (page if up else -page)))

    def send_mouse(self, event):
        if self.fd is None or self.scroll_offset:
            return False
        screen_modes = self.screen.mode
        if not any(mode << 5 in screen_modes for mode in (1000, 1002, 1003)):
            return False

        kind = event.event_type
        button = {MouseButton.LEFT: 0, MouseButton.MIDDLE: 1, MouseButton.RIGHT: 2}.get(event.button, 3)
        release = kind == MouseEventType.MOUSE_UP
        if kind == MouseEventType.SCROLL_UP:
            button = 64
        elif kind == MouseEventType.SCROLL_DOWN:
            button = 65
        elif kind == MouseEventType.MOUSE_MOVE:
            if 1003 << 5 not in screen_modes and (1002 << 5 not in screen_modes or button == 3):
                return False
            button += 32
        elif button == 3 and not release:
            return False

        modifier_bits = {MouseModifier.SHIFT: 4, MouseModifier.ALT: 8, MouseModifier.CONTROL: 16}
        modifiers = sum(modifier_bits[mod] for mod in event.modifiers)
        x, y = event.position.x + 1, event.position.y + 1
        if 1006 << 5 in screen_modes:
            self.write(f"\x1b[<{button + modifiers};{x};{y}{'m' if release else 'M'}")
        elif 1 <= x <= 223 and 1 <= y <= 223:
            self.write(b"\x1b[M" + bytes([32 + (3 if release else button) + modifiers, 32 + x, 32 + y]))
        return True


@lru_cache(maxsize=1024)
def cell_style(fg, bg, bold, italic, underline, strike, reverse, blink):
    colors = {"brown": "yellow", "white": "gray", "brightbrown": "brightyellow", "brightwhite": "white"}
    style = []
    for channel, color in (("fg", fg), ("bg", bg)):
        if color != "default":
            name = colors.get(color, color)
            rgb = len(name) == 6 and all(c in "0123456789abcdef" for c in name)
            style.append(f"{channel}:#{name}" if rgb else f"{channel}:ansi{name}")
    style.extend(attribute for attribute, flag in zip(
        ("bold", "italic", "underline", "strike", "reverse", "blink"),
        (bold, italic, underline, strike, reverse, blink),
    ) if flag)
    return " ".join(style)


class TerminalControl(UIControl):
    def __init__(self, shell, focus, focused, mouse_enabled, *, on_scroll=None):
        self.shell, self.focus, self.focused = shell, focus, focused
        self.mouse_enabled = mouse_enabled
        self.on_scroll = on_scroll
        self.size = None

    def is_focusable(self):
        return True

    def create_content(self, width, height):
        self.size = width, height
        shell = self.shell()
        screen = shell.screen if shell else None
        if screen is None or shell.error:
            message = (shell.error or f"Starting {shell.program or 'shell'}…") if shell else "Starting shell…"
            return UIContent(lambda _: [("class:muted", f" {message}")], line_count=1, show_cursor=False)

        offset = shell.scroll_offset if screen is shell.terminal.normal else 0

        def line(y):
            row = self.row(screen, y - offset)
            first, last = self.selected_columns(shell, y - offset)
            cells = ((cell_style(*row[x][1:]) + (" class:terminal-selection" if first <= x < last else ""), row[x].data)
                     for x in range(min(width, screen.columns)))
            return [(style, "".join(text for _, text in group)) for style, group in groupby(cells, lambda cell: cell[0])]

        cursor = screen.cursor
        x = min(cursor.x, screen.columns - 1)
        column = sum(len(screen.buffer[cursor.y][i].data) for i in range(x))
        return UIContent(line, line_count=min(screen.lines, height),
                         cursor_position=Point(column, min(cursor.y, max(0, height - 1))),
                         show_cursor=self.focused() and not (cursor.hidden or shell.exited or offset))

    def mouse_handler(self, event):
        if not self.mouse_enabled():
            return NotImplemented
        if self.on_scroll and event.event_type in (MouseEventType.SCROLL_UP, MouseEventType.SCROLL_DOWN):
            return self.on_scroll(event.event_type == MouseEventType.SCROLL_UP)
        shell = self.shell()
        if shell and not shell.selecting and MouseModifier.SHIFT not in event.modifiers and shell.send_mouse(event):
            if event.event_type == MouseEventType.MOUSE_DOWN and not self.focused():
                self.focus()
            return
        if not shell or not shell.screen:
            return NotImplemented
        point = (event.position.y - shell.scroll_offset, event.position.x)
        if event.button == MouseButton.LEFT and event.event_type == MouseEventType.MOUSE_DOWN:
            self.focus()
            shell.selection = (point, point)
            shell.selecting = True
        elif shell.selecting and event.event_type in (MouseEventType.MOUSE_MOVE, MouseEventType.MOUSE_UP):
            shell.selection = (shell.selection[0], point)
            shell.selecting = event.event_type == MouseEventType.MOUSE_MOVE
        elif event.event_type == MouseEventType.MOUSE_UP:
            self.focus()
        elif event.event_type in (MouseEventType.SCROLL_UP, MouseEventType.SCROLL_DOWN):
            if shell:
                shell.scroll(event.event_type == MouseEventType.SCROLL_UP)
        else:
            return NotImplemented

    @staticmethod
    def row(screen, index):
        if index < 0 and hasattr(screen, "history") and index >= -len(screen.history.top):
            return screen.history.top[index]
        return screen.buffer[index]

    @staticmethod
    def selected_columns(shell, row):
        if not shell.selection or shell.selection[0] == shell.selection[1]:
            return 0, 0
        (first_row, first_column), (last_row, last_column) = sorted(shell.selection)
        if row < first_row or row > last_row:
            return 0, 0
        return (first_column if row == first_row else 0,
                last_column + 1 if row == last_row else shell.screen.columns)

    def selected_text(self):
        shell = self.shell()
        if not shell or not shell.selection or shell.selection[0] == shell.selection[1]:
            return ""
        start, end = sorted(shell.selection)
        lines = []
        for index in range(start[0], end[0] + 1):
            row = self.row(shell.screen, index)
            first, last = self.selected_columns(shell, index)
            lines.append("".join(row[x].data for x in range(first, min(last, shell.screen.columns))).rstrip())
        return "\n".join(lines)
