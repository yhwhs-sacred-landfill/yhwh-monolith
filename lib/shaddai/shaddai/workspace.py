"""The file browser, document tabs, and shell tabs share one workspace."""

import asyncio
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from functools import partial
import json
import os
from pathlib import Path
from random import choice
import re
import shlex
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
from time import monotonic, time
from urllib.parse import parse_qs, unquote, urlencode, urlsplit
from uuid import uuid4

from prompt_toolkit.application import Application, get_app, in_terminal, run_in_terminal, set_app
from prompt_toolkit.clipboard import ClipboardData
from prompt_toolkit.enums import EditingMode
from prompt_toolkit.completion import Completion, FuzzyCompleter, WordCompleter
from prompt_toolkit.data_structures import Point
from prompt_toolkit.document import Document as BufferDocument
from prompt_toolkit.filters import Condition, vi_navigation_mode
from prompt_toolkit.key_binding import DynamicKeyBindings, KeyBindings
from prompt_toolkit.key_binding.vi_state import InputMode
from prompt_toolkit.keys import Keys
from prompt_toolkit.layout import (
    ConditionalContainer, Dimension, DynamicContainer, Float, FloatContainer,
    HSplit, Layout, VSplit, Window,
)
from prompt_toolkit.layout.controls import FormattedTextControl
from prompt_toolkit.layout.menus import CompletionsMenu
from prompt_toolkit.layout.mouse_handlers import MouseHandlers
from prompt_toolkit.layout.processors import ConditionalProcessor
from prompt_toolkit.lexers import DynamicLexer, Lexer, PygmentsLexer, SimpleLexer
from prompt_toolkit.mouse_events import MouseButton, MouseEventType
from prompt_toolkit.search import start_search
from prompt_toolkit.selection import SelectionState
from prompt_toolkit.styles import DynamicStyle, Style
from prompt_toolkit.utils import get_cwidth
from prompt_toolkit.widgets import RadioList, SearchToolbar, TextArea
from pygments.lexers import get_lexer_by_name, get_lexer_for_filename
from pygments.util import ClassNotFound

from .browser import Browser, clickable, label
from .command_line import CommandCompleter, command_source
from .common import PANELS, SETTINGS, UNIX_BASICS, VALUES, call, runtime_root
from .config import Config, DEFAULTS, EDITOR_MODES, MOUSE_SENSITIVITY_LIMITS, atomic_write
from .console import ConsoleMouse
from .console_display import ConsoleDisplay
from .demos import write_demos
from .files import BinaryFile, Document, fuzzy
from .fonts import ConsoleFonts
from .host_shell import chsh_program, login_choices, login_shell, startup_file
from .key_input import COMPAT_ALIASES, EXTENDED, capture, stroke
from .markdown import HEADING, LivePreview
from .media import (
    EmbeddedVideo, Playback, VIDEO_ACTIONS, VIDEO_BINDINGS, VIDEO_RATES,
    find_player, install_player, media_kind, media_list,
)
from .navigation import serve_paths
from .recording import ConsoleRecording
from .terminal import Shell, TerminalControl, running_tasks
from .services import SENDER, WALK, Services, address_letter, web_link_at, web_links
from .tab_sessions import WindowSession
from .yhwh import FolderRoot, KeyFile, Prefixes, World, home_key_bindings, save_home_key


PANES = ("files", "editor", "terminal")
FOCUS_ORDER = ("files", "terminal", "editor")
DIRECTIONS = ("left", "down", "up", "right")
TAB_CLOSE = "× "
TAB_ACTIONS = {f"tab-{index}" for index in range(1, 10)} | {"next-tab", "previous-tab"}
MOVE_ACTIONS = {"move-" + direction for direction in DIRECTIONS}
VIDEO_KEYS = [
    "Space  Play/pause    n / p  Next/previous file    q  Close player",
    "Left / Right  Seek 10 seconds. Add Shift for 3s, Alt for 10s, Ctrl for 60s, Ctrl+Alt for 5m.",
    "If your terminal limits modifier keys, use h/l for 3s, j/k for 10s, H/L for 60s.",
    "Ctrl+Up/Down  Volume",
    "Mouse wheel  Volume in the video pane",
    "M  Mute    [ / ]  Speed    Backspace  Normal speed    F / Esc  Enter or exit fullscreen",
]
PANEL_KEYS = {
    name: (panel["label"], panel["key"],
           ("up" if panel["step"] > 0 else "down") if panel["panel"] == "terminal" else ("right" if panel["step"] > 0 else "left"),
           panel.get("incremental", False))
    for name, panel in PANELS.items()
}
THEMES = {
    "dark": {
        "": "bg:#1d1d23 #dddbe5",
        "sidebar": "bg:#25252e", "bar": "bg:#2c2b35 #d5d1e1",
        "active": "bg:#423856 #f0e4ff bold", "selected": "bg:#514368 #ffffff bold",
        "heading": "#dac4ff bold", "folder": "#9dbbef", "muted": "#a49eb4",
        "divider": "#534d62", "terminal": "bg:#18181d #dedbe6",
        "attention": "bg:#423036 #ffccae", "line-number": "#777484", "media": "#95d6ba",
    },
    "light": {
        "": "bg:#fcf9ff #262133",
        "sidebar": "bg:#f0ebf7", "bar": "bg:#e6def0 #433551",
        "active": "bg:#daceed #341e54 bold", "selected": "bg:#d1bde9 #261339 bold",
        "heading": "#5b3882 bold", "folder": "#23548a", "muted": "#675b74",
        "divider": "#a398b0", "terminal": "bg:#f6f2fa #282133",
        "attention": "bg:#f3dcd6 #663624", "line-number": "#796d86", "media": "#286755",
    },
    "console": {
        "": "bg:ansiblack ansiwhite", "sidebar": "bg:ansiblack", "terminal": "bg:ansiblack ansiwhite",
        "bar": "bg:ansiblue ansiwhite", "active": "bg:ansimagenta ansiwhite bold",
        "selected": "bg:ansicyan ansiblack bold", "heading": "ansibrightyellow bold",
        "folder": "ansibrightcyan", "media": "ansibrightgreen", "muted": "ansigray",
        "divider": "ansiblue", "attention": "bg:ansired ansiwhite bold", "line-number": "ansigray",
    },
    "mono": {
        "bar": "reverse", "active": "bold underline", "selected": "reverse bold",
        "heading": "bold", "folder": "bold", "muted": "italic", "attention": "reverse",
    },
}
for theme, rules in THEMES.items():
    headings = {
        "dark": ("#e06666", "#6d9eeb", "#ffe599", "#93c47d", "#eeeeee", "#adadad"),
        "light": ("#a6313c", "#305f9d", "#785518", "#4b682d", "#414d55", "#606b69"),
        "console": ("ansibrightred", "ansibrightblue", "ansibrightyellow", "ansibrightgreen", "ansiwhite", "ansigray"),
        "mono": ("",) * 6,
    }
    rules.update({f"h{index}": f"{color} bold".strip() for index, color in enumerate(headings[theme], 1)})
    rules.update({"terminal-selection": "reverse", "md-code": "reverse", "md-link": "underline"})
STYLES = {name: Style.from_dict(rules) for name, rules in THEMES.items()}


def key_label(stroke):
    if combo := COMPAT_ALIASES.get(stroke):
        return combo_label(combo)
    names = {"enter": "Enter", "space": "Space", "tab": "Tab", "pageup": "Page Up", "pagedown": "Page Down",
             "backspace": "Backspace", "escape": "Esc", "home": "Home", "end": "End"}
    parts = stroke.split()
    alt = len(parts) == 2 and parts[0] == "escape"
    if len(parts) > 1 and not alt:
        return " ".join(map(key_label, parts))
    key = parts[-1] if parts else "space"
    modifiers = ["Alt"] if alt else []
    while key.startswith(("c-", "s-")):
        modifiers.append("Ctrl" if key.startswith("c-") else "Shift")
        key = key[2:]
    if alt and len(key) == 1 and key.isupper():
        modifiers.append("Shift")
    if len(key) == 1 and not modifiers:
        name = key
    else:
        name = names.get(key, key.upper() if len(key) == 1 or re.fullmatch(r"f\d+", key) else key.capitalize())
    return "+".join([*modifiers, name])


def combo_label(combo):
    names = {"pageup": "Page Up", "pagedown": "Page Down", "escape": "Esc", "slash": "/", "backtick": "`", "comma": ","}
    return "+".join(names.get(part, part.upper() if re.fullmatch(r"(?:f\d+|[a-z])", part) else part.capitalize()) for part in combo.split("/"))


LEGACY_ACTIONS = {
    "quick_open": "open-file", "new": "new-file", "close": "close-tab", "preview": "view-mode", "rename": "files-rename",
    "trash": "files-trash", "toggle_tree": "toggle-files", "maximize_files": "expand-files",
    "reload": "refresh", "app_next": "next-tab", "app_previous": "previous-tab",
}


class MarkdownLexer(Lexer):
    def lex_document(self, document):
        other = PygmentsLexer(type(get_lexer_for_filename("file.md"))).lex_document(document)

        def line(index):
            text = document.lines[index]
            if match := HEADING.match(text):
                return [(f"class:h{len(match[2])}", text)]
            return other(index)

        return line


def lexer(suffix):
    if suffix in (".md", ".markdown"):
        return MarkdownLexer()
    try:
        return PygmentsLexer(type(get_lexer_for_filename(f"file{suffix}")))
    except ClassNotFound:
        return SimpleLexer()


class SongPicker(RadioList):
    def __init__(self, tracks, select, close):
        super().__init__([(track, label(track["label"])) for track in tracks], selected_style="class:selected",
                         open_character=" ", select_character="›", close_character="")
        self.select = select
        self.control.key_bindings.add("escape")(lambda event: close())

    def _handle_enter(self):
        super()._handle_enter()
        self.select(self.current_value)


@dataclass
class Tab:
    document: Document
    editor: TextArea
    view: tuple
    tree_visible: bool
    terminal_visible: bool
    identifier: str = field(default_factory=lambda: uuid4().hex)
    shells: list[Shell] = field(default_factory=list)
    programs: dict[str, Shell] = field(default_factory=dict)
    terminal_mode: str = "terminal"
    shell_index: int = 0
    pending_save: asyncio.TimerHandle | None = None
    save_paused: bool = False
    autosave: bool = False
    anchor: Path | None = None
    shell_state: TemporaryDirectory | None = None
    language: str = "plain"
    document_type: dict = field(default_factory=dict)
    markdown_mode: str = "live"
    pane_path: list[str] = field(default_factory=list)
    splits: tuple | None = None
    focus_area_restore: tuple[bool, bool, set[str]] | None = None
    video: EmbeddedVideo | None = None
    song_picker: SongPicker | None = None

    @property
    def dirty(self):
        return self.editor.text != self.document.saved


@dataclass
class TabDrag:
    source: str
    origin: Point
    moved: bool = False
    cancelled: bool = False
    target_gap: int | None = None


class Workspace:
    @property
    def zoom(self):
        if "editor" in self.expanded_panes:
            return "editor"
        if self.tree_visible and "files" in self.expanded_panes:
            return "files"
        if self.terminal_visible and "terminal" in self.expanded_panes:
            return "terminal"

    @zoom.setter
    def zoom(self, pane):
        self.expanded_panes = {pane} if pane else set()

    def __init__(self, root: Path, config: Config, file: Path | None = None):
        self.config = config
        self.library = config.library
        self.services = Services(config)
        self.developer_mode = self.services.state("developer-mode").get("enabled", False)
        self.mail_sampled_at = monotonic()
        self.mail_active_until = 0
        self.mail_pane_used = {}
        self.fonts = ConsoleFonts()
        self.console_mouse = None
        self.graphics = None
        self.recording = None
        self.recording_task = None
        self.recording_paint = None
        self.last_record_key = 0
        self.open_socket = ""
        self.window_session = None
        self.startup_media = None
        self.startup_pdf = None
        self.playback = None
        self.video_install = asyncio.Lock()
        self.key_history = []
        document = Document()
        if file:
            kind = media_kind(file)
            if file.suffix.lower() == ".pdf":
                self.startup_pdf = file
            elif not kind:
                try:
                    document = self.load(file)
                except (BinaryFile, UnicodeDecodeError):
                    kind = media_kind(file, inspect_contents=True)
                    if not kind:
                        raise
            if kind:
                self.startup_media = (file, kind)
        self.browser = Browser(root, config["files"], self)
        self.tree_width = config["ui"]["tree_width"]
        self.terminal_height = config["ui"]["terminal_height"]
        self.tree_visible = config["ui"]["tree_visible"]
        self.terminal_visible = config["ui"]["terminal_visible"]
        self.zoom = None
        self.upper_pane = "editor" if document.path or not self.tree_visible else "files"
        self.pane = "terminal" if self.terminal_visible and not file and config.yhwh.values.get("shell_first") == "true" else self.upper_pane
        self.columns, self.rows = 80, 24
        self.editor_keys = {}
        if config.yhwh.bridge:
            try:
                self.editor_keys = call(config.yhwh.bridge, "editor:keys")
            except (OSError, ValueError, subprocess.TimeoutExpired):
                pass  # The Python-only installation still has its native editing keys.
        self.message = next(iter(config.yhwh.warnings), "")
        self.question = ""
        self.vi_buffer = None
        self.answer_back = None
        self.answer_action = None
        self.answer_change = None
        self.capturing_key = False
        self.return_focus = None
        self.quoted = False
        self.tabs, self.tab_index = [], 0
        self.tab_drag = None
        self.closed = []
        self.shell_number = 0
        self.search = SearchToolbar()
        self.reader_title = ""
        self.reader_links = {}
        self.reader_return = None
        self.reader_wrap = True
        self.reader_fold = None
        self.level_aside_positions = {}
        self.reading = False
        self.reader = TextArea(read_only=True, wrap_lines=Condition(lambda: self.reader_wrap), search_field=self.search,
                               scrollbar=True, lexer=MarkdownLexer())
        self.reader.control.mouse_handler = partial(self.reader_mouse, self.reader.control.mouse_handler)
        self.help_return = None
        self.help_title = "Help & keys"
        self.help_page = TextArea(read_only=True, scrollbar=True, wrap_lines=True)
        self.add_tab(document)
        self.tab.pane_path = [self.pane]
        if file:
            self.browser.tree.reveal(file)
        self.answer = TextArea(height=1, multiline=False, name="shaddai-prompt",
                               prompt=lambda: " :" if self.question == ":" else f" {self.question} › ",
                               accept_handler=self.accept_answer, style="class:bar")
        self.answer.buffer.on_text_changed += self.answer_changed
        mouse_enabled = lambda: self.answer_action is None
        self.terminal = TerminalControl(lambda: self.shell, lambda: self.focus("terminal"),
                                        lambda: self.layout.current_control is self.terminal, mouse_enabled)
        self.video_control = TerminalControl(lambda: self.tab.video.shell if self.tab.video else None,
                                             partial(self.focus, "editor"),
                                             lambda: False, mouse_enabled,
                                             on_scroll=lambda up: self.video_action(
                                                 "video-volume-up" if up else "video-volume-down"))
        self.program_controls = {
            pane: TerminalControl(lambda pane=pane: self.pane_program(pane), partial(self.focus, pane),
                                  lambda pane=pane: self.layout.current_control is self.program_controls[pane], mouse_enabled)
            for pane in PANES
        }
        self.layout = Layout(self.containers(), focused_element=self.control(self.pane))
        self.commands = self.workspace_commands()
        self.keys = self.workspace_keys()

    @property
    def tab(self):
        return self.tabs[self.tab_index]

    @property
    def shell(self):
        return self.shells[self.shell_index] if self.shells else None

    @property
    def shells(self):
        return self.tab.shells

    @property
    def shell_index(self):
        return self.tab.shell_index

    @shell_index.setter
    def shell_index(self, index):
        self.tab.shell_index = index

    @staticmethod
    def program_slot(pane, tab):
        return tab.terminal_mode if pane == "terminal" else pane

    def pane_program(self, pane):
        return self.tab.programs.get(self.program_slot(pane, self.tab))

    def control(self, pane):
        if pane == "editor" and self.tab.song_picker:
            return self.tab.song_picker.control
        if pane == "editor" and self.tab.video:
            return self.video_control
        if self.pane_program(pane):
            return self.program_controls[pane]
        if pane == "editor" and self.reading:
            return self.reader.control
        return {"files": self.browser.control, "editor": self.tab.editor.control,
                "terminal": self.terminal}[pane]

    def file_width(self):
        if self.zoom == "files":
            return max(30, self.columns * 2 // 5) if self.columns >= 66 else self.columns
        return min(self.tree_width, self.columns - 30) if self.columns >= 56 else self.columns

    def containers(self):
        def when(container, predicate):
            return ConditionalContainer(container, filter=Condition(predicate))

        def divider():
            return Window(char="│", width=1, style="class:divider")

        def bar(content, *, style="class:bar", **options):
            return Window(FormattedTextControl(content), height=1, style=style,
                          wrap_lines=False, always_hide_cursor=True, **options)

        def tab_strip(content, create):
            tabs = bar(content, style="", dont_extend_width=True)
            add = bar(lambda: [("class:heading", " + ", clickable(create))], style="", width=3)
            # Let the pane set the width even when the tabs only occupy a few cells.
            return tabs, VSplit([tabs, add], width=Dimension(), style="class:sidebar")

        def with_program(pane, normal, **size):
            program = HSplit([bar(partial(self.program_bar, pane)),
                              Window(self.program_controls[pane], style="class:terminal", wrap_lines=False)], **size)
            return DynamicContainer(lambda: program if self.pane_program(pane) else normal)

        def file_columns():
            return Dimension.exact(self.file_width())

        places_visible = lambda: self.zoom == "files" and self.columns >= 96
        preview_visible = lambda: self.zoom == "files" and self.columns >= 66
        files = HSplit([
            bar(self.file_bar),
            VSplit([
                when(Window(FormattedTextControl(self.places), width=18, style="class:sidebar"),
                     places_visible),
                when(divider(), places_visible),
                VSplit([
                    Window(self.browser.control, width=file_columns, style="class:sidebar",
                           always_hide_cursor=True),
                    when(divider(), preview_visible),
                    when(Window(FormattedTextControl(self.browser.preview), wrap_lines=True),
                         preview_visible),
                ]),
            ]),
            bar(self.directory_bar),
            bar(partial(self.directory_bar, names=True)),
        ])
        files = with_program("files", files, width=lambda: None if self.zoom == "files" else file_columns())
        document = HSplit([
            DynamicContainer(lambda: self.tab.editor),
            self.search,
        ])
        reader = HSplit([bar(self.reader_bar), self.reader, self.search])
        editor = DynamicContainer(lambda: reader if self.reading else document)
        editor_contents = with_program("editor", editor)
        video = HSplit([
            when(bar(lambda: [("class:heading", f" {label(self.tab.video.title)} ")]),
                 lambda: bool(self.tab.video and self.tab.video.title)),
            Window(self.video_control, style="class:terminal", wrap_lines=False),
            bar(self.video_bar),
        ])
        song_picker = HSplit([
            bar(lambda: [("class:heading", " YHWH songs "), ("", " Back ", clickable(self.close_song_picker))]),
            DynamicContainer(lambda: self.tab.song_picker.window),
        ])
        editor = HSplit([
            when(bar(self.editor_bar), lambda: self.tab.video is None),
            DynamicContainer(lambda: song_picker if self.tab.song_picker else video if self.tab.video else editor_contents),
        ])
        _, shell_tabs = tab_strip(self.shell_bar, self.new_shell)
        shell = HSplit([
            shell_tabs,
            Window(self.terminal, style="class:terminal", wrap_lines=False),
        ])
        terminal = HSplit([bar(self.terminal_bar), with_program("terminal", shell)],
                          height=lambda: None if self.zoom == "terminal" or self.rows < 15
                          else Dimension.exact(min(self.terminal_height, max(3, self.rows - 6))))
        files_visible = lambda: self.visible("files")
        center_visible = lambda: self.visible("editor") or self.visible("terminal")
        in_workspace = lambda: self.help_return is None
        self.document_tab_bar, document_tabs = tab_strip(self.document_bar, self.new_tab)
        base = HSplit([
            bar(self.workspace_bar),
            when(document_tabs, in_workspace),
            when(VSplit([
                when(files, files_visible),
                when(divider(), lambda: files_visible() and center_visible()),
                when(HSplit([
                    when(editor, lambda: self.visible("editor")),
                    when(terminal, lambda: self.visible("terminal")),
                ]), center_visible),
            ]), in_workspace),
            when(self.help_page, lambda: self.help_return is not None),
            when(self.answer, lambda: self.answer_action is not None),
            Window(FormattedTextControl(self.status_bar), height=1,
                   style=lambda: "class:attention" if self.message else "class:bar", wrap_lines=False),
        ])
        return FloatContainer(base, [Float(xcursor=True, ycursor=True,
                                           content=CompletionsMenu(max_height=9, scroll_offset=1))])

    def visible(self, pane):
        if self.zoom == "terminal":
            return pane == "terminal" or (pane == "files" and self.tree_visible and self.columns >= 56)
        if self.zoom:
            return pane == self.zoom
        if self.rows < 15 and self.terminal_visible and (self.pane == "terminal" or pane == "terminal"):
            return self.pane == pane
        if pane == "terminal":
            return self.terminal_visible
        if not self.tree_visible:
            return pane == "editor"
        return self.columns >= 56 or pane == self.upper_pane

    def run(self, *, graphics=True):
        mouse = Condition(lambda: self.config["ui"]["mouse"])
        app = Application(layout=self.layout, key_bindings=DynamicKeyBindings(lambda: self.keys), full_screen=True,
                          mouse_support=mouse & ~Condition(lambda: self.fonts.console), min_redraw_interval=1 / 60,
                          style=DynamicStyle(self.style),
                          before_render=self.before_render, after_render=self.after_render)
        if graphics and self.fonts.console:
            program = find_player(self.config.yhwh.environment, self.config.prefix / "var/mpv-profile")
            text_size = app.output.get_size
            self.graphics = ConsoleDisplay(self.fonts.device, program, self.display_error, self.record_frame,
                                           console_size=text_size, capture=lambda: self.recording is not None,
                                           mouse_sensitivity=lambda: self.config["ui"]["mouse_sensitivity"])
            app.output.get_size = lambda: self.graphics.size or text_size()
        app.timeoutlen, app.ttimeoutlen = 0.25, 0.08
        if self.fonts.console and self.config["fonts"]["apply_on_start"]:
            self.attempt(self.fonts.apply, self.config["fonts"]["default"], self.config["fonts"])

        async def interface(address):
            self.open_socket = address
            self.window_session = self.attempt(WindowSession)
            app.key_processor.before_key_press += self.mail_input
            app.create_background_task(self.watch_mail(app))
            if self.fonts.console:
                self.console_mouse = ConsoleMouse(app, self.fonts.device, mouse, self.console_point,
                                                  hover=self.console_hover)
            try:
                if self.graphics:
                    try:
                        await self.graphics.start()
                    except (ImportError, OSError, ValueError) as error:
                        self.display_error(error)
                if self.window_session:
                    app.create_background_task(self.watch_registered_tabs(app))
                def open_initial():
                    self.sync_editor_keys(app)
                    if self.startup_media:
                        self.attempt(self.open_media, *self.startup_media)
                    if self.startup_pdf:
                        self.attempt(self.open_pdf, self.startup_pdf)

                await app.run_async(pre_run=open_initial)
            finally:
                self.flush_mail_use()
                await self.stop_recording()
                if self.graphics:
                    await self.graphics.stop()
                if self.console_mouse:
                    self.console_mouse.close()

        try:
            with set_app(app):
                asyncio.run(serve_paths(interface, self.open_request, self.play_request, self.console_lease))
        finally:
            self.flush_edits()
            if self.window_session:
                self.window_session.close()
            for tab in self.tabs:
                if tab.video:
                    tab.video.close()
                for shell in (*tab.shells, *tab.programs.values()):
                    shell.close()
                if tab.shell_state:
                    tab.shell_state.cleanup()
            self.fonts.close()

    def display_error(self, error):
        if self.recording:
            self.recording.stopping.set()
        self.message = f"Console graphics unavailable ({error})"

    @asynccontextmanager
    async def pause_display(self):
        await self.stop_recording()
        if self.graphics:
            async with self.graphics.suspend(get_app()):
                yield
        else:
            yield

    @asynccontextmanager
    async def console_lease(self, identifier):
        if not any(tab.identifier == identifier for tab in self.tabs):
            raise ValueError("This shell is no longer attached to a workspace tab.")
        if self.graphics and self.graphics.paused.locked():
            raise OSError("The console display is already in use.")
        async with self.pause_display():
            if self.console_mouse:
                self.console_mouse.sync(False)
            yield
        get_app().invalidate()

    @asynccontextmanager
    async def host_terminal(self):
        async with self.pause_display(), in_terminal():
            if self.console_mouse:
                self.console_mouse.sync(False)
            yield

    def console_point(self, x, y, dx, dy):
        if not self.graphics or not self.graphics.ready:
            return Point(x - 1, y - 1), False
        return self.graphics.move_pointer(x, y, dx, dy), True

    def console_hover(self):
        # The workspace uses buttonless motion only for an active selection or
        # a visible PTY that requested any-event mouse tracking (DEC mode 1003).
        if self.tab_drag:
            return True
        for control in (self.terminal, self.video_control, *self.program_controls.values()):
            if control.size and (shell := control.shell()):
                if shell.selecting or (shell.screen and 1003 << 5 in shell.screen.mode):
                    return True
        return False

    def style(self):
        theme = self.config["ui"]["theme"]
        if theme == "auto":
            theme = "console" if self.fonts.console or os.environ.get("TERM") in ("linux", "fbterm") else "dark"
        return STYLES[theme]

    def sync_editor_keys(self, app):
        editor = self.tab.editor.control
        document_focused = self.layout.current_control is editor
        vim = self.config.preferred_editor == "vim"
        if not vim:
            self.vi_buffer = None
        elif document_focused and self.vi_buffer is not editor.buffer:
            app.vi_state.reset()
            app.vi_state.input_mode = InputMode.NAVIGATION
            self.vi_buffer = editor.buffer
        in_editor = document_focused or self.layout.search_target_buffer_control is editor
        app.editing_mode = EditingMode.VI if vim and in_editor else EditingMode.EMACS

    def before_render(self, app):
        if self.graphics and self.graphics.ready:
            self.graphics.fit_mouse_grid()
        self.rows, self.columns = app.output.get_size()
        self.terminal.size = None
        self.video_control.size = None
        for control in self.program_controls.values():
            control.size = None
        if self.console_mouse:
            self.console_mouse.sync(self.config["ui"]["mouse"] and not (self.graphics and self.graphics.paused.locked()))
        self.sync_editor_keys(app)
        if self.layout.current_control is self.tab.editor.control and self.pane != "editor":
            self.pane = self.upper_pane = "editor"
            self.quoted = False

    def after_render(self, app):
        self.route_tab_mouse(app)
        if self.graphics:
            self.graphics.present(app, palette=self.config["ui"]["theme"] == "auto")
        if self.recording and self.recording_paint:
            self.record_frame(self.paint_recording(app))
        if self.window_session:
            self.attempt(self.publish_tab_session)
        for tab in self.tabs:
            if tab.video:
                visible = tab is self.tab and self.video_control.size is not None
                tab.video.set_visible(visible)
                if visible:
                    tab.video.fit(*self.video_control.size, app)
        if self.terminal.size:
            if self.shell is None:
                self.add_shell(self.browser.cwd)
            self.shell.fit(*self.terminal.size, app.invalidate)
        for pane, control in self.program_controls.items():
            if control.size and (shell := self.pane_program(pane)):
                shell.fit(*control.size, app.invalidate)

    def paint_recording(self, app):
        from .console_paint import ConsolePaint

        size = app.output.get_size()
        paint = self.recording_paint
        if paint is None:
            dimensions = min(1920, max(320, size.columns * 12)), min(1200, max(180, size.rows * 20))
            paint = ConsolePaint(*dimensions, grid=size)
        elif paint.size != size:
            paint = ConsolePaint(paint.width, paint.height, grid=size)
        self.recording_paint = paint
        return paint.paint(app, palette=False)

    def record_frame(self, frame):
        if self.recording and frame.size == self.recording.frame.size:
            self.recording.frame = frame

    def toggle_screen_recording(self):
        if self.recording:
            self.recording.stopping.set()
            return
        if not (program := shutil.which("ffmpeg")):
            raise OSError("Install FFmpeg with PulseAudio input to record the console.")
        app = get_app()
        if self.graphics and self.graphics.ready:
            frame = self.graphics.paint.paint(app, self.graphics.pointer, palette=self.config["ui"]["theme"] == "auto")
        else:
            frame = self.paint_recording(app)
        self.message = "Starting screen recording…"

        def recording_started():
            if self.message == "Starting screen recording…":
                self.message = ""
            app.invalidate()

        self.recording = ConsoleRecording(program, frame, recording_started)
        self.recording_task = asyncio.create_task(self.write_recording(app))

    async def write_recording(self, app):
        try:
            path = await self.recording.run()
            self.message = f"Recording saved to {path}" if path else "Screen recording canceled."
        except OSError as error:
            self.message = f"Screen recording failed: {error}"
        finally:
            self.recording = self.recording_task = self.recording_paint = None
            app.invalidate()

    async def stop_recording(self):
        if self.recording:
            self.recording.stopping.set()
            await self.recording_task

    def publish_tab_session(self):
        rows = []
        for tab in self.tabs:
            tree = self.browser.tree if tab is self.tab else tab.view[0]
            rows.append({"id": tab.identifier, "cwd": str(tree.root), "anchor": str(self.anchor_file(tab))})
        try:
            self.window_session.update(rows, self.tab.identifier)
        except OSError as error:
            self.window_session = None
            self.message = f"Could not publish tabs: {error}"

    async def watch_registered_tabs(self, app):
        while self.window_session:
            changed = False
            for tab in self.tabs:
                changed = self.sync_anchor(tab) or changed
            if changed:
                app.invalidate()
            await asyncio.sleep(0.2)

    def hint(self, action):
        return next(iter(self.key_labels(action)), "")

    def key_labels(self, action):
        if not action:
            return []
        native = map(key_label, self.config["keys"].get(action, []))
        command = LEGACY_ACTIONS.get(action, action.replace("_", "-"))
        return list(dict.fromkeys([*native, *self.shared_hints.get(command, [])]))

    def workspace_bar(self):
        parts = [("class:heading", " Shaddai ")]
        if self.help_return is not None:
            parts.extend([("class:active", f" {self.help_title} "),
                          ("", " Esc Back ", clickable(self.close_help)),
                          ("", " Commands ", clickable(self.palette)),
                          ("", " Quit ", clickable(self.quit))])
            if self.help_title == "Video":
                parts.extend([("", " Play… ", clickable(self.media_prompt)),
                              ("", " Demos ", clickable(self.pixel_demos))])
            if self.help_title == "Help & keys":
                parts.append(("", " NSH guide ", clickable(self.nsh_guide)))
                parts.append(("", " Rebind recent keys… ", clickable(self.recent_keys)))
            if self.help_title == "NSH · YHWH":
                parts.append(("", " Word… ", clickable(self.nsh_word)))
            return parts
        help_label = f"{self.hint('help')} Help".strip() if self.columns >= 56 else "Help"
        commands_label = "Commands" if self.columns >= 56 else "Cmd"
        if self.columns >= 70:
            commands_label = f"{self.hint('shell_palette')} Commands".strip()
        parts.extend([
            ("", f" {help_label} ", clickable(self.show_help)),
            ("", f" {commands_label} ", clickable(self.palette)),
            ("", " Video ", clickable(self.video_help)),
            ("", " Quit ", clickable(self.quit)),
        ])
        panes = FOCUS_ORDER if self.columns >= 56 else (self.pane, *(pane for pane in FOCUS_ORDER if pane != self.pane))
        for pane in panes:
            style = "class:active" if self.pane == pane else "" if self.visible(pane) else "class:muted"
            name = ("Main" if pane == "editor" else pane.capitalize())
            if self.columns < 56 and self.pane != pane:
                name = str(FOCUS_ORDER.index(pane) + 1)
            parts.append((style, f" {name} ", clickable(partial(self.focus, pane))))
        if world := self.browser.tree.world:
            parts.append(("class:heading", f" [{world.name}] ", clickable(self.leave_world)))
        if self.services.current_level().get("song"):
            parts.append(("class:muted", " ▶ ", clickable(partial(self.attempt, self.play_mode_song))))
        if self.config.library.etc:
            parts.append(("class:active" if self.tab.song_picker else "class:muted", " ▾ ", clickable(self.song_links)))
        parts.extend([
            ("", " Run ", clickable(self.program_prompt)),
            ("", " Settings ", clickable(self.settings)),
            ("", " Inbox ", clickable(self.inbox)),
            ("class:muted", " Need Some Help? ", clickable(self.help_worlds)),
        ])
        mode = " [x] ιχ " if self.developer_mode else " [ ] χρ "
        remaining = self.columns - get_cwidth(mode)
        if remaining < 0:
            return []
        for index, (_, text, *_) in enumerate(parts):
            width = get_cwidth(text)
            if width > remaining:
                del parts[index:]
                break
            remaining -= width
        parts.extend([("", " " * remaining), ("", mode, clickable(self.toggle_developer_mode))])
        return parts

    def reader_bar(self):
        return [
            ("class:heading", f" {label(self.reader_title)} "),
            ("", " Back ", clickable(self.close_reader)),
            ("", " Links ", clickable(self.follow_link)),
            *(("class:media", f" {label(name)} ", clickable(partial(self.attempt, action)))
              for name, action in self.reader_links.items() if callable(action)),
        ]

    def file_bar(self):
        expanded = self.zoom == "files"
        return [
            ("class:active" if self.pane == "files" else "", " Files ", clickable(lambda: self.focus("files"))),
            ("", " ‹ ", clickable(lambda: self.browser.step_history(-1))),
            ("", " › ", clickable(lambda: self.browser.step_history(1))),
            ("class:heading", " ↙ " if expanded else " ↗ ", clickable(lambda: self.maximize("files"))),
            ("class:muted", f" {self.path_label(self.browser.cwd) if expanded else label(self.browser.cwd.name or '/')} ",
             clickable(self.browser.location)),
        ]

    @property
    def shell_root(self):
        world = self.browser.tree.world
        return world.root if world else Path("/")

    def shell_paths(self):
        return f". {self.path_label(self.browser.cwd)}  @  /"

    @property
    def shell_home(self):
        world = self.browser.tree.world
        home = Path.home()
        if world and world.name == "God":
            home = world.root / "home/yhwh"
        elif world:
            home = world.directory(home)
        return home

    def path_spelling(self, path):
        if path == self.shell_root:
            return "/"
        home = self.shell_home
        anchor = self.tab.anchor
        for prefix, base in sorted((("@", anchor), ("~", home)), key=lambda item: len(item[1].parts), reverse=True):
            if path.is_relative_to(base):
                return prefix if path == base else f"{prefix}/{path.relative_to(base)}"
        if self.shell_root != Path("/") and path.is_relative_to(self.shell_root):
            return "/" + str(path.relative_to(self.shell_root))
        return str(path)

    def path_label(self, path):
        spelling = self.path_spelling(path)
        prefix = spelling[:2] if spelling.startswith(("@/", "~/")) else ""
        if len(spelling) > 30 and path.name and spelling[len(prefix):] != path.name:
            spelling = f"{prefix}…/{path.name}"
        return label(spelling)

    def location_path(self):
        cwd = self.browser.cwd
        spelling = self.path_spelling(cwd)
        return "." if spelling == str(cwd) and len(spelling) > 30 else spelling

    def directory_bar(self, names=False):
        width = self.columns if self.zoom == "files" or self.columns < 56 else min(self.tree_width, self.columns - 30)
        cell = max(1, min(14, (width - 13) // 3))
        parts = []
        for symbol, path in (("~", self.shell_home), ("@", self.tab.anchor), ("/", self.shell_root)):
            text = label(path.name or path) if names else symbol
            if get_cwidth(text) > cell:
                while get_cwidth(text) >= cell:
                    text = text[:-1]
                text += "…"
            text = text.center(cell + len(text) - get_cwidth(text))
            parts.append(("class:muted" if names else "class:heading", text, clickable(partial(self.browser.navigate, path))))
        if not names:
            parts.extend([("class:muted", " … ", clickable(self.directory_actions)),
                          ("class:heading", " Add name ", clickable(self.add_name))])
        return parts

    def directory_actions(self):
        self.pick("Shell directory actions", {
            "cd · Enter selected directory": lambda: self.browser.navigate(self.selected_directory()),
            "cwat · Set @ to selected directory": lambda: self.attempt(self.set_anchor, self.selected_directory()),
            "Open folder as /": self.open_folder_root,
            "Places": self.places_menu,
            "--prefix · bin lib etc": self.prefix_menu,
        })

    def places(self):
        places = [("Workspace", self.browser.root), ("Home", Path.home())]
        return [("class:heading", " Places\n\n", clickable(partial(self.attempt, self.places_menu)))] + [
            ("class:active" if directory == self.browser.cwd else "", f" {name}\n",
             clickable(partial(self.browser.navigate, directory))) for name, directory in places
        ]

    def document_tab_labels(self):
        labels = []
        for tab in self.tabs:
            name = label(tab.document.name)
            labels.append(f" {name[:27]}{'…' if len(name) > 27 else ''}{' •' if tab.dirty else ''} ")
        return labels

    def document_bar(self):
        parts = []
        drag = self.tab_drag
        gap = drag.target_gap if drag else None
        for index, (tab, title) in enumerate(zip(self.tabs, self.document_tab_labels())):
            style = "class:active" if tab is self.tab else "class:muted"
            if drag and drag.moved and not drag.cancelled and tab.identifier == drag.source:
                style += " italic underline"
            if index == gap:
                parts.append(("class:heading", "┃"))
                title = title[1:]
            parts.append((style, title))
            if tab is self.tab:
                parts.append(("[SetCursorPosition]", ""))
            if gap == len(self.tabs) and index == gap - 1:
                parts.extend([(style, TAB_CLOSE.rstrip()), ("class:heading", "┃")])
            else:
                parts.append((style, TAB_CLOSE))
        return parts

    def editor_bar(self):
        parts = [("class:heading", " ↙ " if self.zoom == "editor" else " ↗ ",
                  clickable(lambda: self.maximize("editor")))]
        path = self.tab.document.path
        if path:
            parent = path.parent
            if parent.is_relative_to(self.browser.root):
                parent = parent.relative_to(self.browser.root)
            if str(parent) != ".":
                parts.append(("class:muted", f"  {label(parent)}"))
        return parts

    def route_tab_mouse(self, app):
        screen = app.renderer.last_rendered_screen
        area = screen and screen.visible_windows_to_write_positions.get(self.document_tab_bar)
        if not area or self.answer_action is not None or self.help_return is not None or not self.config["ui"]["mouse"]:
            self.tab_drag = None
            return

        handlers = app.renderer.mouse_handlers
        right = area.xpos + area.width

        def capture():
            drag_handlers = MouseHandlers()
            drag_handlers.set_mouse_handler_for_range(0, self.columns, 0, screen.height, route)
            app.renderer.mouse_handlers = drag_handlers

        def route(event):
            point, action, button = event.position, event.event_type, event.button
            in_bar = point.y == area.ypos and area.xpos <= point.x < right
            down = action == MouseEventType.MOUSE_DOWN and button == MouseButton.LEFT
            up = action == MouseEventType.MOUSE_UP and button in {MouseButton.LEFT, MouseButton.NONE}
            column = point.x - area.xpos + self.document_tab_bar.horizontal_scroll
            index, gap, close = self.document_tab_hit(column) if in_bar else (None, None, False)
            drag = self.tab_drag
            if down:
                self.tab_drag = None
                app.renderer.mouse_handlers = handlers
                if index is not None and not close:
                    self.tab_drag = TabDrag(self.tabs[index].identifier, point)
                    capture()
                    return None
            elif drag and up:
                self.tab_drag = None
                app.renderer.mouse_handlers = handlers
                source = next((i for i, tab in enumerate(self.tabs) if tab.identifier == drag.source), None)
                if source is not None and not drag.cancelled:
                    if not drag.moved and point == drag.origin:
                        self.switch_tab(source)
                    elif gap is not None:
                        self.reorder_tab(source, gap - (source < gap))
                return None
            elif drag:
                if action == MouseEventType.MOUSE_MOVE and not drag.cancelled:
                    drag.moved |= point != drag.origin
                    source = next((i for i, tab in enumerate(self.tabs) if tab.identifier == drag.source), None)
                    drag.target_gap = gap if drag.moved and source is not None and gap not in (source, source + 1) else None
                return None
            elif index is not None and action == MouseEventType.MOUSE_UP:
                if button == MouseButton.MIDDLE or (up and close):
                    self.close_document(self.tabs[index])
                elif up:
                    self.switch_tab(index)
                else:
                    return NotImplemented
                return None
            return NotImplemented

        handlers.set_mouse_handler_for_range(area.xpos, right, area.ypos, area.ypos + 1, route)
        if self.tab_drag:
            capture()

    def document_tab_hit(self, column):
        start = 0
        for index, title in enumerate(self.document_tab_labels()):
            title_width = get_cwidth(title)
            width = title_width + get_cwidth(TAB_CLOSE)
            if column < start + width:
                offset = column - start
                return index, index + (2 * offset >= width), offset >= title_width
            start += width
        return None, len(self.tabs), False

    def terminal_bar(self):
        bridge = self.config.yhwh.bridge
        current = self.tab.terminal_mode.capitalize()
        modes = {"Terminal": self.show_terminal}
        if bridge:
            modes["Initial"] = partial(self.attempt, self.initial_prompt)
        modes["Eternal"] = partial(self.attempt, self.eternal_terminal)
        mode_buttons = [("class:heading" if name == current else "", f" {name} ", clickable(action))
                        for name, action in modes.items()]
        controls = [
            ("class:muted", " ↙ " if self.zoom == "terminal" else " ↗ ",
             clickable(lambda: self.maximize("terminal"))),
            ("class:muted", " × ", clickable(self.toggle_terminal)),
        ]
        width = self.columns - (self.file_width() + 1 if self.visible("files") else 0)
        if sum(get_cwidth(text) for _, text, _ in mode_buttons + controls) > width:
            mode_buttons = [("class:heading", f" {current} ▾ ",
                             clickable(partial(self.pick, "Terminal interface", modes)))]
        return mode_buttons + controls

    def video_bar(self):
        video = self.tab.video
        state = video.state

        def clock(seconds):
            seconds = int(max(0, seconds or 0))
            hours, minutes = divmod(seconds // 60, 60)
            short = f"{minutes}:{seconds % 60:02}"
            return f"{hours}:{short.zfill(5)}" if hours else short

        def interact(action):
            self.focus("editor")
            action()

        def control(text, action):
            return ("class:heading", f" {text} ", clickable(partial(interact, partial(self.video_action, action))))

        now = state.get("time-pos") or 0
        duration = state.get("duration") or 0
        time_label = f" {clock(now)} / {clock(duration)} "
        parts = [control("▶" if state.get("pause") else "Ⅱ", "video-toggle-playback"),
                 ("", time_label),
                 control("Mute" if state.get("mute") else f"{state.get('volume') or 0:.0f}%", "video-toggle-mute"),
                 ("class:heading", f" {state.get('speed') or 1:g}× ", clickable(partial(interact, self.video_speed))),
                 control("↙" if self.zoom == "editor" else "↗", "video-toggle-fullscreen"),
                 control("×", "video-close")]
        width = self.columns - (self.file_width() + 1 if self.visible("files") else 0)
        room = min(64, width - sum(get_cwidth(part[1]) for part in parts))
        if duration and room >= 3:
            for index in range(room):
                fraction = (index + 1) / room
                seek = partial(video.send, ["seek", fraction * 100, "absolute-percent+exact"])
                parts.insert(1 + index, ("class:media", "━" if fraction <= now / duration else "─",
                                        clickable(partial(interact, seek))))
        return parts

    def shell_bar(self):
        parts = []
        for index, shell in enumerate(self.shells):
            style = "class:active" if shell is self.shell else "class:muted"
            mark = " (exited)" if shell.exited else ""
            parts.append((style, f" Shell {shell.number}{mark} ", clickable(partial(self.switch_shell, index))))
            if shell is self.shell:
                parts.append(("[SetCursorPosition]", ""))
            parts.append((style, TAB_CLOSE, clickable(partial(self.close_shell, index))))
        return parts

    def program_bar(self, pane):
        shell = self.pane_program(pane)
        code = f" · Exit {shell.returncode}" if shell.returncode is not None else ""
        return [
            ("class:heading", " × ", clickable(partial(self.close_program, pane))),
            ("class:active" if self.pane == pane else "", f" {label(shell.program)}{code} ",
             clickable(partial(self.focus, pane))),
        ]

    def status(self):
        if self.help_return is not None:
            return " Up/Down or j/k Scroll   Page Up/Down   Esc Back"
        if self.answer_action is not None:
            if isinstance(self.answer.buffer.completer, CommandCompleter):
                return " Tab Complete   Shift+Tab Previous   Enter Run   Esc Cancel"
            return " Up/Down Choose   Enter Confirm   Esc Cancel" if self.answer.buffer.completer else " Enter Confirm   Esc Cancel"
        if self.message:
            return " " + label(self.message)
        if self.quoted:
            return " Next key goes directly to the pane"
        program = self.pane_program(self.pane)
        if self.pane == "editor" and self.tab.song_picker:
            return " Up/Down or j/k Choose   Enter Play   Esc Back"
        if self.pane == "editor" and self.tab.video:
            return " Space Play/Pause   ←/→ Seek   F Fullscreen   ? Keys   q Close"
        if program:
            if program.exited:
                result = f"Exit {program.returncode}   " if program.returncode is not None else ""
                details = f"{result}Enter Back   q Back"
            elif self.pane == "terminal" and self.tab.terminal_mode == "eternal":
                return " Eternal   F1 Help   " + f"{self.hint('focus_up')} Focus up   {self.hint('tab-1')} Tab 1"
            else:
                details = f"{self.hint('close_shell') or '×'} Close program   {self.hint('focus_left')} Focus left"
        elif self.reading and self.pane == "editor":
            details = "Reading   Esc Back   Alt+G Links"
        elif self.pane == "files":
            details = "j/k Move  Enter Open  / Filter  : Command line  q Quit"
            if self.columns < 56:
                details = "j/k Move  Enter Open  / Filter  : Cmd  q Quit"
        elif self.pane == "terminal":
            details = ("Shell exited   Enter Restart" if self.shell and self.shell.exited
                       else f"{self.hint('new_shell')} New shell   │   {self.shell_paths()}")
        else:
            cursor = self.tab.editor.document
            mode = self.config.preferred_editor
            label_mode = mode.capitalize()
            if mode == "vim":
                input_mode = get_app().vi_state.input_mode
                if self.tab.editor.buffer.selection_state:
                    label_mode = "Vim visual"
                else:
                    label_mode = "Vim normal" if input_mode == InputMode.NAVIGATION else "Vim " + input_mode.name.lower()
            if mode == "nano":
                label_mode = "Nano   Ctrl+O Write Out   Ctrl+W Where Is   Ctrl+X Close"
            details = f"Ln {cursor.cursor_position_row + 1}, Col {cursor.cursor_position_col + 1}   {label_mode}"
        parts = [details]
        if self.pane == "editor" and not self.reading and not program:
            mode = self.config.preferred_editor
            save = {"vim": ":w", "emacs": "Ctrl+X Ctrl+S", "nano": "Ctrl+O"}.get(mode) or self.hint("save")
            if save and mode != "nano":
                parts.append(f"{save} Save")
        direction = {"files": "right", "editor": "left", "terminal": "up"}[self.pane]
        if key := self.hint(f"focus_{direction}"):
            parts.append(f"{key} Focus {direction}")
        if key := self.hint("maximize"):
            parts.append(f"{key} Maximize")
        if self.pane == "files":
            parts.append(self.shell_paths())
        status = " " + parts[0]
        for part in parts[1:]:
            candidate = f"{status}   │   {part}"
            if get_cwidth(candidate) <= self.columns:
                status = candidate
        return status

    def status_bar(self):
        status = self.status()
        if self.recording and self.recording.active:
            return [("ansibrightred bg:ansiblack", " ● "), ("", status.lstrip())]
        return status

    def focus(self, pane, *, keep_expanded=False):
        self.close_help()
        if not keep_expanded and self.zoom and self.zoom != pane:
            self.zoom = None
        if pane == "files":
            self.tree_visible = True
        elif pane == "terminal":
            self.terminal_visible = True
        if pane != "terminal":
            self.upper_pane = pane
        self.pane = pane
        if pane in self.tab.pane_path:
            self.tab.pane_path.remove(pane)
        self.tab.pane_path.insert(0, pane)
        self.message = ""
        self.quoted = False
        self.layout.focus(self.control(pane))
        self.sync_editor_keys(get_app())

    def toggle_files(self):
        self.tree_visible = not self.tree_visible
        self.expanded_panes.discard("editor")
        if self.tree_visible and (self.zoom != "terminal" or self.visible("files")):
            self.mail_use("files")
            self.focus("files", keep_expanded=True)
        elif self.pane == "files":
            self.restore_pane(keep_expanded=True)

    def toggle_terminal(self):
        shown = self.visible("terminal")
        self.expanded_panes.difference_update(("terminal", "editor"))
        if shown:
            self.terminal_visible = False
            if self.pane == "terminal":
                self.restore_pane()
        else:
            self.mail_use("terminal")
            self.focus("terminal")

    def toggle_maximized_terminal(self):
        self.expanded_panes.discard("editor")
        if self.terminal_visible and "terminal" in self.expanded_panes:
            self.terminal_visible = False
            if self.pane == "terminal":
                self.restore_pane(keep_expanded=True)
        else:
            self.expanded_panes.add("terminal")
            self.terminal_visible = True
            if self.visible("terminal"):
                self.focus("terminal", keep_expanded=True)

    def cycle_terminal(self):
        if self.zoom == "terminal" or not self.visible("terminal"):
            self.toggle_terminal()
        else:
            self.maximize("terminal")

    def show_terminal(self):
        self.mail_use("terminal")
        self.tab.terminal_mode = "terminal"
        self.focus("terminal")

    def restore_pane(self, *, keep_expanded=False):
        for pane in (*self.tab.pane_path, "editor", "files", "terminal"):
            if self.visible(pane):
                self.focus(pane, keep_expanded=keep_expanded)
                return
        self.focus("editor", keep_expanded=keep_expanded)

    def toggle_focus_area(self):
        self.expanded_panes.discard("editor")
        if self.tree_visible or self.terminal_visible:
            self.tab.focus_area_restore = self.tree_visible, self.terminal_visible, self.expanded_panes.copy()
            self.tree_visible = self.terminal_visible = False
            self.focus("editor", keep_expanded=True)
        else:
            self.tree_visible, self.terminal_visible, self.expanded_panes = (
                self.tab.focus_area_restore or (True, True, self.expanded_panes))
            self.tab.focus_area_restore = None
            self.restore_pane(keep_expanded=True)

    def toggle_navigation(self):
        shown = self.tree_visible or self.terminal_visible
        self.zoom = None
        self.tree_visible = self.terminal_visible = not shown
        self.focus("editor" if shown else "terminal")

    def clear_terminal(self):
        if self.visible("terminal"):
            if shell := self.pane_program("terminal") or self.shell:
                shell.write("\x0c")
        else:
            self.browser.location()

    def terminal_clipboard(self, paste):
        if paste:
            if self.shell:
                data = get_app().clipboard.get_data().text
                if data:
                    from prompt_toolkit.key_binding.key_processor import KeyPress
                    self.shell.send_keys([KeyPress(Keys.BracketedPaste, data)])
        elif text := self.terminal.selected_text():
            get_app().clipboard.set_data(ClipboardData(text))
            self.message = "Copied terminal selection"

    def maximize(self, pane=None):
        pane = pane or self.pane
        self.zoom = None if self.zoom == pane else pane
        self.focus(pane)

    def cycle_maximize(self):
        if self.zoom is None:
            self.maximize("files")
        elif self.zoom == "terminal":
            self.zoom = None
            self.focus("editor")
        else:
            self.maximize(PANES[PANES.index(self.zoom) + 1])

    def cycle_focus(self, step=1, reveal=True):
        panes = [pane for pane in (FOCUS_ORDER if reveal else PANES) if reveal or pane == "editor"
                 or pane == "files" and self.tree_visible or pane == "terminal" and self.terminal_visible]
        index = panes.index(self.pane) if self.pane in panes else panes.index("editor")
        self.focus(panes[(index + step) % len(panes)])

    def direction(self, direction):
        match direction, self.pane:
            case "left", "editor" | "terminal":
                self.focus("files")
            case "right", "files":
                self.focus("editor")
            case "down", pane if pane != "terminal":
                self.focus("terminal")
            case "up", "terminal":
                self.focus(self.upper_pane)

    def move_within_pane(self, direction):
        if self.help_return is None and self.pane == "files":
            if direction == "left":
                self.browser.left_arrow()
            elif direction == "right":
                if self.browser.tree.view == "icons":
                    self.browser.right()
                else:
                    self.browser.open()
            else:
                step = -1 if direction == "up" else 1
                self.browser.select(self.browser.tree.selected + step * self.browser.columns)
            return
        if self.help_return is not None:
            buffer = self.help_page.buffer
        elif self.pane == "editor":
            buffer = self.reader.buffer if self.reading else self.tab.editor.buffer
        else:
            return
        getattr(buffer, "cursor_" + direction)()

    def resize(self, direction):
        values = self.config.yhwh.values
        try:
            pixels = max(1, min(500, int(values.get("panel_resize_pixels", 24))))
        except ValueError:
            pixels = 24

        def delta(key, fallback):
            try:
                return min(50, max(1, int(values.get(key, fallback))))
            except ValueError:
                return fallback

        if direction in ("left", "right"):
            if self.tree_visible and self.columns >= 56 and self.zoom != "files":
                width = min(self.tree_width, self.columns - 30)
                step = delta("panel_resize_columns", max(1, round(pixels / 9)))
                self.tree_width = min(self.columns - 30, max(12, width + (step if direction == "right" else -step)))
        elif self.terminal_visible and self.zoom is None:
            limit = max(3, self.rows - 6)
            height = min(self.terminal_height, limit)
            step = delta("panel_resize_rows", max(1, round(pixels / 24)))
            self.terminal_height = min(limit, max(3, height + (step if direction == "up" else -step)))

    def move_split(self, direction, incremental=False):
        files = direction in ("left", "right")
        pane, attribute = ("files", "tree_visible") if files else ("terminal", "terminal_visible")
        step = 1 if direction in ("up", "right") else -1
        current = 2 if self.zoom == pane else int(getattr(self, attribute))
        if incremental:
            if current == 1 and self.visible(pane):
                self.resize(direction)
            return
        next_size = min(2, max(0, current + step))
        if current == next_size:
            return
        if next_size == 2:
            self.zoom = pane
        elif self.zoom == pane or (not files and step > 0):
            self.zoom = None
        setattr(self, attribute, next_size > 0)
        if next_size == 2 or (next_size == 1 and not self.visible(pane)):
            self.focus(pane)
        elif next_size == 0 and self.pane == pane:
            self.focus(self.upper_pane if not files else "editor")

    def load(self, path):
        return Document.load(path, self.config["editor"]["max_file_bytes"])

    def editor(self, tab):
        config = self.config["editor"]
        editor = TextArea(text=tab.document.text, focus_on_click=Condition(lambda: self.answer_action is None), search_field=self.search,
                        wrap_lines=Condition(lambda: self.config["editor"]["wrap"]),
                        line_numbers=config["line_numbers"],
                        lexer=DynamicLexer(lambda: self.editor_lexer(tab)))
        editor.control.input_processors.append(ConditionalProcessor(LivePreview(),
            Condition(lambda: tab.language == "markdown" and tab.markdown_mode == "live")))
        return editor

    def editor_lexer(self, tab):
        if tab.language == "markdown":
            return lexer(".md")
        if tab.language == "plain":
            return lexer("")
        aliases = {"shell": "bash", "properties files": "ini", "c++": "cpp", "objective-c": "objective-c"}
        try:
            return PygmentsLexer(type(get_lexer_by_name(aliases.get(tab.language, tab.language))))
        except ClassNotFound:
            return lexer(tab.document.path.suffix.lower() if tab.document.path else "")

    def document_type(self, document):
        if not document.path:
            return {"language": "plain", "mime": "text/plain"}
        if self.config.yhwh.bridge:
            try:
                return call(self.config.yhwh.bridge, "editor:detect", document.path, data=document.text[:8192].encode())
            except (OSError, ValueError, subprocess.TimeoutExpired):
                pass
        try:
            language = get_lexer_for_filename(document.name, document.text[:8192]).aliases[0]
        except ClassNotFound:
            language = "plain"
        return {"language": language, "mime": "text/plain"}

    def add_tab(self, document):
        tab = Tab(document, None, self.browser.snapshot(clone=True),
                  self.config["ui"]["tree_visible"], self.config["ui"]["terminal_visible"],
                  autosave=self.autosave_for(document), anchor=self.browser.cwd)
        tab.document_type = self.document_type(document)
        tab.language = tab.document_type["language"]
        tab.editor = self.editor(tab)
        tab.editor.buffer.on_text_changed += lambda _: self.schedule_save(tab)
        self.tabs.append(tab)

    def autosave_for(self, document):
        if document.path and document.path.parent != self.config.cwd:
            return Config(document.path.parent, self.config.prefix)["editor"]["autosave"]
        return self.config["editor"]["autosave"]

    def replace_document(self, document):
        tab = self.tab
        self.close_embedded_video(tab)
        tab.document = document
        tab.document_type = self.document_type(document)
        tab.language = tab.document_type["language"]
        tab.editor = self.editor(tab)
        tab.autosave, tab.save_paused = self.autosave_for(document), False
        tab.pending_save = None
        editor = tab.editor
        editor.buffer.on_text_changed += lambda _: self.schedule_save(tab)

    def new_document(self):
        directory = self.browser.cwd
        self.flush_edits()
        suffix = 0
        while True:
            path = directory / (f"Nameless {suffix}" if suffix else "Nameless")
            try:
                with self.browser.write_path(path).open("x"):
                    pass
            except FileExistsError:
                suffix += 1
                continue
            break
        self.browser.refresh()
        return self.open(path, reuse=not self.tab.dirty)

    def new_tab(self):
        self.add_tab(Document())
        self.switch_tab(len(self.tabs) - 1)
        self.progress_walk("covenant")

    def open(self, path, *, reuse=True):
        path = Path(os.path.abspath(path))
        physical = self.browser.physical(path)
        if physical.is_dir():
            return self.browser.navigate(path)
        if physical.is_file():
            if kind := media_kind(physical):
                return self.open_media(physical, kind)
            if physical.suffix.lower() == ".pdf":
                return self.open_pdf(physical)
            if physical.suffix.lower() in {".csv", ".tsv", ".mp3", ".wav", ".ods", ".xlsx", ".docx", ".odt"}:
                self.attempt(self.external, physical)
                return True
        for index, tab in enumerate(self.tabs):
            if tab.document.path == physical:
                self.switch_tab(index)
                return True
        try:
            document = self.load(physical)
        except (UnicodeDecodeError, BinaryFile):
            if kind := media_kind(physical, inspect_contents=True):
                return self.open_media(physical, kind)
            self.attempt(self.external, physical)
            return True
        except (OSError, ValueError) as error:
            self.message = str(error)
            return False
        self.flush_edits()
        def opened():
            if reuse:
                self.replace_document(document)
            else:
                self.add_tab(document)
                self.switch_tab(len(self.tabs) - 1)
            self.reading = False
            self.browser.tree.reveal(path)
            self.focus("editor")
            self.mail_use("editor")
            self.progress_walk("house")

        if reuse:
            self.confirm_discard([self.tab], opened)
        else:
            opened()
        return True

    def open_selected_tab(self, path):
        if self.browser.physical(path).is_dir():
            self.new_tab()
            self.browser.navigate(path)
            self.focus("files")
        else:
            self.open(path, reuse=False)

    def open_request(self, path, identifier):
        directory = path.is_dir()
        if not directory and not path.is_file():
            raise FileNotFoundError(path)
        if self.answer_action is not None:
            raise ValueError("Finish the open workspace prompt and retry.")
        if self.playback and not self.playback.finished:
            raise OSError("Close the media player before opening another path.")
        self.close_help()
        index = next((i for i, tab in enumerate(self.tabs) if tab.identifier == identifier), None)
        if index is None:
            self.new_tab()
        elif index != self.tab_index:
            self.switch_tab(index)
        if directory:
            if not self.browser.navigate(path):
                raise OSError(self.message)
            self.focus("files")
        elif not self.open(path, reuse=True):
            raise OSError(self.message)
        get_app().invalidate()

    def switch_tab(self, index):
        self.mail_use("tabs")
        index %= len(self.tabs)
        if index == self.tab_index:
            return
        if self.answer_action is not None:
            self.finish_answer()
        self.flush_edits()
        self.tab.view = self.browser.snapshot()
        self.tab.tree_visible, self.tab.terminal_visible = self.tree_visible, self.terminal_visible
        self.tab.splits = self.tree_width, self.terminal_height, self.expanded_panes, self.upper_pane
        self.activate_tab(index)

    def focus_tab(self, number):
        index = number - 1
        if 0 <= index < len(self.tabs):
            self.switch_tab(index)

    def move_tab(self, step):
        position = min(len(self.tabs) - 1, max(0, self.tab_index + step))
        self.reorder_tab(self.tab_index, position)

    def reorder_tab(self, source, position):
        if source == position:
            return
        selected = self.tab
        self.tabs.insert(position, self.tabs.pop(source))
        self.tab_index = next(i for i, tab in enumerate(self.tabs) if tab is selected)
        if self.window_session:
            self.publish_tab_session()

    def activate_tab(self, index):
        self.reading = False
        self.tab_index = index
        self.browser.restore(self.tab.view)
        self.sync_anchor(self.tab)
        self.browser.refresh()
        self.attempt(self.refresh_config, self.browser.cwd)
        self.tree_visible, self.terminal_visible = self.tab.tree_visible, self.tab.terminal_visible
        self.tree_width, self.terminal_height, self.expanded_panes, self.upper_pane = self.tab.splits or (
            self.config["ui"]["tree_width"], self.config["ui"]["terminal_height"], set(), "editor")
        if path := self.tab.document.path:
            if world := self.browser.tree.world:
                path = world.directory(path) if path.is_relative_to(world.shared) else path
            self.browser.tree.reveal(path)
        self.restore_pane(keep_expanded=True)

    def close_document(self, tab=None):
        tab = tab or self.tab

        def close():
            selected = self.tab
            if tab.pending_save:
                tab.pending_save.cancel()
            if tab.video:
                tab.video.close()
            for shell in (*tab.shells, *tab.programs.values()):
                shell.close()
            if tab.shell_state:
                tab.shell_state.cleanup()
            if tab.document.path:
                view = self.browser.snapshot(clone=True) if tab is selected else tab.view
                self.closed.append((tab.document.path, view))
                del self.closed[:-20]
            index = self.tabs.index(tab)
            self.tabs.pop(index)
            if tab is selected:
                if not self.tabs:
                    self.add_tab(Document())
                self.activate_tab(min(index, len(self.tabs) - 1))
            elif index < self.tab_index:
                self.tab_index -= 1

        self.flush_edits()
        self.confirm_discard([tab], close)

    def reopen_tab(self):
        if not self.closed:
            self.message = "No closed document tabs"
            return
        path, view = self.closed[-1]
        document = self.load(path)
        self.add_tab(document)
        self.tabs[-1].view = view
        self.switch_tab(len(self.tabs) - 1)
        self.closed.pop()

    def has_open_file(self, path):
        physical = None if path.is_symlink() else path.resolve()
        return any(doc.path and (doc.path.is_relative_to(path)
                                 or physical is not None and doc.target and doc.target.is_relative_to(physical))
                   for doc in (tab.document for tab in self.tabs))

    def file_moved(self, source, destination, physical):
        for doc in (tab.document for tab in self.tabs):
            if doc.path and doc.path.is_relative_to(source):
                doc.path = destination / doc.path.relative_to(source)
            if physical is not None and doc.target and doc.target.is_relative_to(physical):
                doc.target = destination.resolve() / doc.target.relative_to(physical)

    def save(self, as_new=False, after=None):
        tab = self.tab

        def write(path=None):
            tab.document.text = tab.editor.text
            tab.document.save(path)
            tab.save_paused = False
            tab.autosave = self.autosave_for(tab.document)
            self.browser.refresh()
            self.browser.tree.reveal(tab.document.path)
            self.message = f"Saved {tab.document.name}"
            self.mail_use("save")
            self.progress_walk("bread")
            if after:
                after()

        if as_new or tab.document.path is None:
            def named(name):
                if name.strip():
                    path = Path(os.path.abspath(self.browser.cwd / Path(name).expanduser()))
                    write(self.browser.write_path(path))
            self.ask("Save as", named)
        else:
            self.attempt(write)

    def reload_document(self):
        path = self.tab.document.path
        if path:
            def reload():
                if self.tab.pending_save:
                    self.tab.pending_save.cancel()
                self.replace_document(self.load(path))
                self.reading = False
                self.focus("editor")
            self.confirm_discard([self.tab], reload)

    def schedule_save(self, tab):
        if tab.pending_save:
            tab.pending_save.cancel()
            tab.pending_save = None
        if tab.document.path and tab.autosave and not tab.save_paused:
            tab.pending_save = asyncio.get_running_loop().call_later(0.7, self.autosave, tab)

    def autosave(self, tab):
        if tab.pending_save:
            tab.pending_save.cancel()
            tab.pending_save = None
        if tab.document.path and tab.autosave and tab.dirty and not tab.save_paused:
            try:
                tab.document.text = tab.editor.text
                tab.document.save()
                self.progress_walk("bread")
            except (OSError, ValueError) as error:
                tab.save_paused = True
                self.message = f"{tab.document.name}: {error}"
            get_app().invalidate()

    def flush_edits(self):
        for tab in self.tabs:
            self.autosave(tab)

    def shell_command(self):
        return (self.config["terminal"]["shell"] or os.environ.get("YHWH_SHELL") or os.environ.get("YHWH_BASH")
                or login_shell() or shutil.which("bash", path=self.config.yhwh.environment.get("PATH")) or "/bin/bash")

    def shell_settings(self):
        command = self.shell_command()
        library = self.config.library if self.config.library.etc else self.library
        anchor = self.anchor_file(self.tab)
        env = {**self.config.yhwh.environment,
               "YHWH_TAB": self.tab.identifier, "YHWH_INTERFACE": "tty", "YHWH_TTY_SOCKET": self.open_socket,
               "YHWH_TAB_ANCHOR": str(anchor), "YHWH_CWAT": str(self.tab.anchor), "YHWH_ROOT": "/",
               "YHWH_USER_PREFIX": str(self.config.yhwh.user)}
        if account_shell := login_shell():
            env["SHELL"] = account_shell
        env.pop("YHWH_CONSOLE_LAUNCHER", None)
        if self.graphics:
            launcher = runtime_root() / "bin/shaddai"
            if launcher.is_file():
                env["YHWH_CONSOLE_LAUNCHER"] = str(launcher)
            elif launcher := shutil.which("shaddai"):
                env["YHWH_CONSOLE_LAUNCHER"] = launcher
        if self.window_session:
            env["YHWH_WINDOW"] = self.window_session.id
        if (yhwh := library.command) and Path(yhwh).name == "yhwh" and Path(yhwh).is_absolute():
            env["PATH"] = os.pathsep.join((str(Path(yhwh).parent), env.get("PATH", os.defpath)))
        startup = library.etc / "shell" if library.etc else None
        if startup:
            prefix = library.etc.parent
            session = prefix / "lib/yhwh/session"
            shell_type = "zsh" if Path(command).name == "zsh" else "bash"
            completion = f"{shell_type}/completions/yhwh.{shell_type}"
            if session.is_file():
                env.update(YHWH_SHELL_LIB=str(session),
                           YHWH_PREFIX_SHELL=str(prefix / "src/tools/prefix-shell.cjs"),
                           YHWH_BUNDLED_COMPLETION=str(prefix / "lib" / completion))
            elif (startup / "session").is_file():
                env.update(YHWH_SHELL_LIB=str(startup / "session"),
                           YHWH_PREFIX_SHELL=str(prefix / "bin/prefix-shell.cjs"),
                           YHWH_BUNDLED_COMPLETION=str(library.etc / f"completions/yhwh.{shell_type}"))
            else:
                startup = None
        interactive = ()
        if startup is None:
            startup = DEFAULTS
            env["YHWH_SHELL_LIB"] = str(DEFAULTS / "session")
            if Path(command).name == "bash":
                interactive = self.config.yhwh.interactive()
        return command, env, startup, interactive

    def add_shell(self, directory):
        command, env, startup, interactive = self.shell_settings()
        tab = self.tab
        self.shell_number += 1
        self.shells.append(Shell(self.shell_number, command, self.browser.physical(directory),
                                 self.config["terminal"]["scrollback"], environment=env, interactive=interactive,
                                 startup=startup, on_directory=lambda shell, cwd: self.shell_directory(tab, shell, cwd)))
        self.shell_index = len(self.shells) - 1
        self.progress_walk("inspect")

    def anchor_file(self, tab):
        if tab.shell_state is None:
            tab.shell_state = TemporaryDirectory(prefix="shaddai-tab-")
            (Path(tab.shell_state.name) / "@").write_bytes(os.fsencode(tab.anchor))
        return Path(tab.shell_state.name) / "@"

    def shell_directory(self, tab, shell, cwd):
        self.sync_anchor(tab)
        if self.tab is tab and self.shell is shell:
            directory = Path(cwd)
            if isinstance(self.browser.tree.world, FolderRoot) and not directory.is_relative_to(self.shell_root):
                return
            if directory != self.browser.cwd and self.browser.physical(directory).is_dir():
                self.browser.navigate(directory, from_shell=True)

    def write_anchor(self, tab, path):
        if tab.anchor == path:
            return
        state = self.anchor_file(tab)
        tmp = state.with_name(uuid4().hex)
        try:
            tmp.write_bytes(os.fsencode(path))
            tmp.replace(state)
        finally:
            tmp.unlink(missing_ok=True)
        self.sync_anchor(tab)

    def sync_anchor(self, tab):
        if tab.shell_state:
            try:
                anchor = Path(os.fsdecode(self.anchor_file(tab).read_bytes()))
                if anchor.is_absolute() and anchor != tab.anchor and anchor.is_dir():
                    tab.anchor = anchor
                    for shell in tab.shells:
                        shell.refresh_anchor()
                    return True
            except (OSError, ValueError):
                pass
        return False

    def sync_shell_directory(self):
        if self.tabs and self.shell and not self.shell.exited:
            self.shell.navigate(self.browser.physical(self.browser.cwd))

    def new_shell(self):
        self.add_shell(self.browser.cwd)
        self.show_terminal()

    def switch_shell(self, index):
        self.shell_index = index % len(self.shells)
        shell = self.shell
        if shell.hooked:
            self.shell_directory(self.tab, shell, shell.cwd)
        self.show_terminal()

    def close_shell(self, index=None):
        if self.shells:
            selected = self.shell_index
            index = selected if index is None else index
            self.shells.pop(index).close()
            self.shell_index = min(selected - (index < selected), max(0, len(self.shells) - 1))
            if index == selected and (shell := self.shell) and shell.hooked:
                self.shell_directory(self.tab, shell, shell.cwd)
        if not self.shells and self.terminal_visible:
            self.toggle_terminal()

    def close_pane_session(self):
        if self.pane_program(self.pane):
            self.close_program()
        else:
            self.close_shell()

    def program_prompt(self):
        pane = self.pane
        self.ask(f"Run in {pane.capitalize()}", partial(self.start_program, pane=pane))

    def start_program(self, source, *, pane=None, title=None):
        if not source.strip():
            return
        command, env, startup, interactive = self.shell_settings()
        self.open_program([command, "-ic", source], env, title or source, pane=pane,
                          startup=startup, interactive=interactive)

    def open_program(self, argv, env, title, *, pane=None, startup=None, interactive=(), eternal=False):
        pane, tab = pane or self.pane, self.tab
        slot = "eternal" if eternal else pane
        if previous := tab.programs.get(slot):
            if not previous.exited:
                raise ValueError(f"Close the running program with {self.hint('close_shell') or '×'} first.")
            previous.close()

        def finished(shell):
            if shell.returncode == 0 and shell.terminal.used_alternate and tab.programs.get(slot) is shell:
                self.close_program(pane, tab, slot=slot)

        tab.programs[slot] = Shell(0, argv[0], self.browser.physical(self.browser.cwd),
                                  self.config["terminal"]["scrollback"], environment=env, startup=startup,
                                  interactive=interactive, argv=argv, program=title, on_exit=finished)
        if pane == "terminal":
            tab.terminal_mode = slot
        self.focus(pane)

    def close_program(self, pane=None, tab=None, *, slot=None):
        pane, tab = pane or self.pane, tab or self.tab
        active_slot = self.program_slot(pane, tab)
        slot = slot or active_slot
        if shell := tab.programs.pop(slot, None):
            shell.close()
        if slot == "eternal" and slot == active_slot:
            tab.terminal_mode = "terminal"
        if tab is self.tab and slot == active_slot:
            self.browser.refresh()
            control = self.program_controls[pane]
            if self.return_focus is control:
                self.return_focus = self.control(pane)
            if self.help_return is control:
                self.help_return = self.control(pane)
            if self.layout.current_control is control:
                self.focus(pane)

    def edit_in_vim(self):
        if self.pane == "editor" and self.tab.document.path:
            path = self.tab.document.path
        else:
            selected = self.browser.selected
            if not selected or not self.browser.physical(selected).is_file():
                raise ValueError("Select a file to edit in Vim.")
            path = self.browser.physical(selected)
        self.start_program(shlex.join(["vim", "--", str(path)]), title=f"Vim · {path.name}")

    def step_tab(self, step):
        if self.pane == "terminal" and self.shells:
            self.switch_shell(self.shell_index + step)
        else:
            self.switch_tab(self.tab_index + step)

    def confirm_discard(self, tabs, action):
        count = sum(tab.dirty for tab in tabs)
        if count:
            prompt = "Discard unsaved edits" + (f" in {count} documents" if count > 1 else "") + "? [y/N]"
            self.ask(prompt, lambda answer: action() if answer.strip().lower() in ("y", "yes") else None)
        else:
            action()

    def quit(self):
        if self.answer_action is not None:
            self.finish_answer()
        self.flush_edits()
        self.confirm_discard(self.tabs, self.confirm_quit)

    def confirm_quit(self):
        exit_workspace = get_app().exit
        if running_tasks(shell for tab in self.tabs for shell in (*tab.shells, *tab.programs.values())):
            self.ask("Quit and stop running terminal tasks? [y/N]",
                     lambda answer: exit_workspace() if answer.strip().lower() in ("y", "yes") else None)
        else:
            exit_workspace()

    def ask(self, question, action, initial="", *, choices=None, hints=None, completer=None, on_change=None, back=None):
        self.question = question
        self.answer_back = back
        self.return_focus = self.layout.current_control
        self.answer_change = None
        if choices:
            words = WordCompleter(choices, ignore_case=True, sentence=True, meta_dict=hints)
            completer = FuzzyCompleter(words, pattern=r"^.*")
        self.answer.buffer.completer = completer
        self.answer.complete_while_typing = bool(choices)
        self.answer.buffer.reset()
        self.answer.text = initial
        self.answer.buffer.cursor_position = len(initial)
        self.answer_action, self.answer_change = action, on_change
        self.layout.focus(self.answer)
        self.sync_editor_keys(get_app())
        if choices:
            self.answer.buffer.start_completion(select_first=False)

    def answer_changed(self, buffer):
        if self.answer_change:
            self.answer_change(buffer.text)

    def finish_answer(self):
        self.answer_action = self.answer_change = self.answer_back = None
        self.capturing_key = False
        self.layout.focus(self.return_focus)
        self.sync_editor_keys(get_app())

    def accept_answer(self, buffer):
        action = self.answer_action
        self.finish_answer()
        self.attempt(action, buffer.text)
        return False

    def attempt(self, action, *args):
        try:
            return action(*args)
        except (OSError, ValueError, subprocess.SubprocessError, RuntimeError) as error:
            self.message = str(error)

    def quick_open(self):
        config = self.config["files"]
        paths = self.browser.tree.paths("", config["search_limit"])
        relative = [str(path.relative_to(self.browser.cwd)) for path in paths]
        # Completions may be displayed by a terminal, so escape control characters in filenames.
        names = {label(path): path for path in relative}

        def choose(name):
            if name.strip():
                path = self.browser.cwd / Path(names.get(name, name)).expanduser()
                if not self.browser.physical(path).exists():
                    matches = [real for display, real in names.items() if fuzzy(name, display)]
                    if len(matches) == 1:
                        path = self.browser.cwd / matches[0]
                self.open(path)

        self.ask("Quick open", choose, choices=list(names))

    def palette(self, title="Commands", commands=None, *, back=None):
        if commands is None:
            self.mail_use("palette")
        self.close_help()
        commands = self.commands if commands is None else commands
        names = {name.casefold(): action for _, name, action, _ in commands}
        hints = {name: self.hint(key) for key, name, _, _ in commands}

        def execute(name):
            query = name.strip().casefold()
            action = names.get(query)
            if not action and query:
                matches = [run for option, run in names.items() if fuzzy(query, option)]
                if len(matches) == 1:
                    action = matches[0]
            if action:
                action()
            elif name.strip():
                self.message = f"Unknown command: {name}"

        self.ask(title, execute, choices=[name for _, name, _, _ in commands], hints=hints, back=back)

    def pick(self, title, choices, *, back=None):
        self.palette(title, [(None, name, action, False) for name, action in choices.items()], back=back)

    def show_help(self):
        self.mail_use("hotkeys")
        if self.help_return is not None and self.help_title == "Help & keys":
            self.close_help()
            return

        lines = []

        def shortcut(action, description):
            strokes = self.key_labels(action)
            if strokes:
                lines.append(f"{', '.join(strokes)}  {description}")

        lines.append("Get around")
        for pane in PANES:
            shortcut(f"focus_{pane}", f"Focus {pane.capitalize()}")
        for direction in DIRECTIONS:
            shortcut(f"move-{direction}", f"Move {direction} within pane")
            shortcut(f"focus-{direction}", f"Focus pane {direction}")
        shortcut("tab-1", "Tab 1 (each number selects its tab)")
        shortcut("tab-2", "Tab 2")
        shortcut("focus_next", "Next pane (Tab from Files)")
        shortcut("focus_previous", "Previous pane")
        shortcut("toggle-files", "Show or hide Files")
        shortcut("toggle-maximized-terminal", "Show or hide the maximized terminal")
        shortcut("toggle-focus-area", "Expand or restore focus area")
        shortcut("shell_palette", "Search workspace commands from any pane")
        shortcut("slash-commands", "Show /name and /place")
        shortcut("shortcut-guide", "Show keyboard shortcuts")
        shortcut("hotkeys", "Find and edit hotkeys")
        shortcut("run_program", "Run a program in the focused pane")
        shortcut("close_shell", "Close the program or shell tab")
        shortcut("toggle-screen-recording", "Start or stop screen recording")
        shortcut("settings", "Open Settings")
        shortcut("quit", "Quit Shaddai")
        lines += ["", "Files · arrows or h/j/k/l", ""]
        for strokes, description, _ in self.browser.shortcuts():
            lines.append(f"{', '.join(map(key_label, strokes.split()))}  {description}")
        lines += ["", "Command line from Files",
                  "Tab  Complete a command or path    Shift+Tab  Previous match",
                  ":help or :keys   Open this guide", ":commands   Search workspace commands",
                  ":nsh [WORD]   Read the NSH guide or follow a word",
                  ":dict   Read about dictionary scopes",
                  ":settings   Open Settings", ":quit or :q   Quit Shaddai",
                  ":cd PATH   Change folder", ":open PATH   Open a file",
                  ":add-name   Create a place or thing", ":places   Browse or enable prefixes",
                  ":run COMMAND   Run a program in Files", ":!COMMAND   Run in the live shell",
                  ":eternal   Open Eternal here", "Eternal · at an empty prompt, ? shows keys and / opens slash commands",
                  ":terminal   Return to the shell",
                  ":play FILE [FILE ...]   Play a list of videos", ":demo   Open the pixel demos",
                  ":record   Start or stop screen recording",
                  "", "Panes and tabs"]
        for action, description, _, _ in self.commands:
            if action in {"toggle_tree", "toggle_terminal", "maximize", "maximize_files", "cycle_maximize",
                          "previous_tab", "next_tab", "app_next", "app_previous", "new_shell"}:
                shortcut(action, description)
        for name, (title, _, _, _) in PANEL_KEYS.items():
            shortcut(name, title)
        lines += ["", "Editor and shell"]
        if self.config.preferred_editor == "vim":
            lines += ["Vim · i Insert   Esc Normal   v Visual   / Search   u Undo   Ctrl+R Redo",
                      ":w Save   :q Close tab   :wq Save and close   :e PATH Open"]
        for action, description, _, _ in self.commands:
            if action in {"quick_open", "new", "save", "save_as", "close", "find", "undo", "redo", "preview",
                          "follow_link", "clear_terminal", "location", "reload"}:
                shortcut(action, description)
        lines.append("Tab completes in the shell and command line and indents while inserting text.")
        lines.append("Shift+Page Up / Down   Scroll shell history")
        shortcut("terminal_quote", "Send the next key directly to the pane program or shell")
        shortcut("font_smaller", "Smaller Linux console font")
        shortcut("font_larger", "Larger Linux console font")
        lines.append("On a Linux console with FbTerm, shaddai --smooth --font-size 18 uses antialiased fonts.")
        lines += ["", "Video (open the Video button for examples)", *VIDEO_KEYS]
        lines += ["", "Settings → Hotkeys edits bindings. Pane sizing sets the resize step.",
                  "Settings → Configuration paths shows where to edit other bindings.",
                  "Commands → YHWH keyboard files lists prefix overrides."]

        self.show_guide("Help & keys", lines)

    def nsh_guide(self, word=""):
        try:
            path = Path(__file__).resolve().parents[3] / "etc/nsh.json"
            source = path.read_text() if path.is_file() else self.library.data("nsh.json").read_text()
            guide = json.loads(source)
        except (OSError, ValueError):
            self.show_guide("NSH · YHWH", ["Install the YHWH data files to open the NSH guide."])
            return

        terms = guide["terms"]

        def line(ids):
            return " ".join(terms[id]["label"] for id in ids)

        if word:
            id = word if word in terms else next(
                (id for id, term in terms.items() if term["label"].casefold() == word.casefold()), "")
            if not id:
                self.show_guide("NSH · YHWH", [f"Unknown NSH word: {word}", "", "Choose Word… to look again."])
                return
            term = terms[id]
            senses = term.get("definitions") or [{"body": term["body"]}]
            lines = [f"{term['label']} [{id}]"]
            for sense in senses:
                body, scope = sense["body"], sense.get("scope")
                lines.append((line(body) if body else "Primitive") + (f" @ [{scope}]" if scope else ""))
            lines.append("")
            dependencies = dict.fromkeys(word for sense in senses for word in sense["body"])
            lines.extend(f"{terms[item]['label']} [{item}]" for item in dependencies)
        else:
            lines = ["Choose Word… to follow a word to its definition.", ""]
            for chapter in guide["chapters"]:
                lines.extend([chapter["title"], *(line(ids) for ids in chapter["lines"]), ""])
        self.show_guide("NSH · YHWH", lines)

    def nsh_word(self):
        self.ask("Word (empty for guide)", lambda word: self.nsh_guide(word.strip()))

    def dictionary_help(self):
        self.mail_use("dictionary")
        try:
            guide = self.library.data("dictionary.md").read_text(encoding="utf-8")
        except OSError as error:
            guide = str(error)
        self.show_guide("Dictionary scopes", guide.splitlines())

    def video_help(self):
        self.show_guide("Video", [
            "In Files, select a video and press Enter, or type :play followed by its paths.",
            '    :play "first clip.mp4" second.mkv',
            "",
            "From any shell with shaddai on PATH", "    shaddai play -- first.mp4 second.mp4",
            "    find . -name '*.mp4' -print0 | xargs -0 -r shaddai play --",
            "Inside Shaddai, another play command adds files to the current playlist.",
            "",
            *VIDEO_KEYS,
            "",
            "The Linux console uses DRM pixels when available and terminal colors otherwise.",
            "Try the Pixel demos in Commands or type :demo in Files.",
        ])

    def show_guide(self, title, lines):
        self.help_title = title
        self.help_page.text = "\n".join(lines)
        self.help_page.buffer.cursor_position = 0
        self.help_page.window.vertical_scroll = 0
        if self.help_return is None:
            self.help_return = self.layout.current_control
        self.layout.focus(self.help_page)
        self.sync_editor_keys(get_app())

    def close_help(self):
        if self.help_return is not None:
            previous = self.help_return
            self.help_return = None
            self.layout.focus(previous)
            self.sync_editor_keys(get_app())

    def show(self, title, text, links=None, *, back=None, wrap=True, fold=None):
        self.reader_title = title
        self.reader_links = links if links is not None else web_links(text)
        self.reader_return = back
        self.reader_wrap = wrap
        self.reader_fold = fold
        if fold:
            self.reader_fold_row = text.count("\n") + 2
            self.reader_base_links = self.reader_links
            text += f"\n\n{fold[0]}"
        self.reader.text = "\n".join(label(line.expandtabs(4)) for line in text.split("\n"))
        self.reader.buffer.cursor_position = 0
        self.reading = True
        self.focus("editor")

    def reader_mouse(self, fallback, event):
        if (self.reader_fold and event.event_type == MouseEventType.MOUSE_UP
                and event.button == MouseButton.LEFT and event.position.y == self.reader_fold_row
                and self.answer_action is None):
            self.toggle_reader_fold()
            return None
        if (event.button == MouseButton.MIDDLE and event.event_type == MouseEventType.MOUSE_UP
                and self.reader_links and self.answer_action is None):
            column, row = event.position
            lines = self.reader.document.lines
            if 0 <= row < len(lines) and (url := web_link_at(lines[row], column)):
                self.attempt(self.external, url)
                return None
        return fallback(event)

    def toggle_reader_fold(self):
        heading, sources, links = self.reader_fold
        document = self.reader.document
        start = document.translate_row_col_to_index(self.reader_fold_row, 0)
        end = start + len(heading)
        collapsed = document.text[:end]
        if len(document.text) == end:
            self.reader.text = collapsed + "\n\n" + "\n".join(label(line.expandtabs(4)) for line in sources.split("\n"))
            self.reader_links = {**self.reader_base_links, **links}
        else:
            self.reader.text = collapsed
            self.reader_links = self.reader_base_links
        self.reader.buffer.cursor_position = start

    def close_reader(self):
        back = self.reader_return
        self.reader_return = None
        self.reading = False
        self.focus("editor")
        if back:
            back()

    def preview(self):
        if self.reading:
            self.close_reader()
        else:
            text = self.tab.editor.text
            links = self.document_links()
            if self.tab.language == "markdown":
                text = re.sub(r"\[([^\]\n]+)\]\([^\n)]+\)", r"\1", text)
                text = re.sub(r"\[\[([^|\]\n]+)(?:\|([^\]\n]+))?\]\]", lambda item: item[2] or item[1], text)
            self.show(f"{self.tab.document.name} · Reading", text, links)

    def view_mode(self):
        if self.reading or self.tab.language == "markdown":
            self.preview()
        elif self.tab.language in ("json", "html"):
            self.edit_with_shared_editor("format")

    def markdown_source(self):
        if self.tab.language != "markdown":
            return
        self.tab.markdown_mode = "live" if self.tab.markdown_mode == "source" else "source"
        if self.reading:
            self.close_reader()
        self.message = "Markdown Source" if self.tab.markdown_mode == "source" else "Markdown Live Preview"

    def edit_with_shared_editor(self, key):
        bridge = self.config.yhwh.bridge
        if not bridge or not self.editor_keys:
            raise ValueError("The shared CodeMirror commands need the YHWH JavaScript runtime.")
        buffer = self.tab.editor.buffer
        anchor = buffer.selection_state.original_cursor_position if buffer.selection_state else buffer.cursor_position
        request = {"text": buffer.text, "anchor": anchor, "head": buffer.cursor_position,
                   "key": key, "language": self.tab.language}
        result = call(bridge, "editor:edit", data=json.dumps(request).encode())
        head, anchor = (min(result[part], len(result["text"])) for part in ("head", "anchor"))
        if result["text"] != buffer.text:
            buffer.save_to_undo_stack()
        buffer.document = BufferDocument(result["text"], head)
        buffer.selection_state = SelectionState(anchor) if anchor != head else None

    def choose_language(self):
        tab = self.tab
        def choose(language):
            tab.language = tab.document_type["language"] if language == "auto" else language
            self.message = f"Syntax highlighting: {tab.language}"

        bridge = self.config.yhwh.bridge
        if bridge and self.editor_keys:
            languages = call(bridge, "editor:languages")
        else:
            from pygments.lexers import get_all_lexers
            languages = {aliases[0]: name for name, aliases, _, _ in get_all_lexers() if aliases}
        self.pick("Syntax highlighting", {"Auto": partial(choose, "auto"), "Plain Text": partial(choose, "plain"),
                  **{name: partial(choose, key) for key, name in sorted(languages.items(), key=lambda item: item[1])}})

    def follow_cursor_link(self):
        line = self.tab.editor.document.current_line
        column = self.tab.editor.document.cursor_position_col
        links = self.document_links()
        for match in re.finditer(r"\[([^\]\n]+)\]\(([^\n)]+)\)|\[\[([^|\]\n]+)(?:\|([^\]\n]+))?\]\]|https?://[^\s<>]+", line):
            if match.start() <= column <= match.end():
                target = links.get(match[4] or match[3] or match[1] or match[0], match[2] or match[0])
                return self.open(target) if isinstance(target, Path) else self.external(target)
        self.message = "Place the cursor on a Markdown link."

    def document_links(self):
        text = self.tab.editor.text
        path = self.tab.document.path
        links = web_links(text)
        if path:
            for match in re.finditer(r"\[([^\]\n]+)\]\(([^\n)]+)\)|\[\[([^|\]\n]+)(?:\|([^\]\n]+))?\]\]", text):
                name, target = (match[4] or match[3], match[3]) if match[3] else (match[1], match[2])
                uri = urlsplit(target.strip("<>"))
                if uri.scheme == "mailto":
                    links[name] = target
                elif not uri.scheme and not uri.netloc:
                    location = path.parent / unquote(uri.path) if uri.path else path
                    if match[3] and not location.exists() and not location.suffix:
                        location = location.with_suffix(".md")
                    links[name] = location
        return links

    def follow_link(self):
        links = self.reader_links if self.reading else self.document_links()
        if not links:
            self.message = "No web links on this page"
            return
        self.pick("Open link", {label(name): url if callable(url) else partial(self.open if isinstance(url, Path) else self.external, url)
                                for name, url in links.items()})

    def tty_command(self, argv, *, pause=False, directory=None, finished=None):
        def run():
            try:
                result = subprocess.run(argv, cwd=directory or self.browser.physical(self.browser.cwd),
                                        env=self.config.yhwh.environment)
                if not result.returncode and finished:
                    finished()
                if result.returncode or pause:
                    print(f"\n{Path(argv[0]).name} exited with status {result.returncode}. Press Enter to return.",
                          file=sys.stderr)
                    sys.stdin.readline()
            except (OSError, KeyboardInterrupt) as error:
                self.message = str(error) or "Cancelled"

        async def launch():
            async with self.pause_display():
                if self.console_mouse:
                    self.console_mouse.sync(False)
                await run_in_terminal(run)

        get_app().create_background_task(launch())

    def open_media(self, path, kind):
        return self.open_embedded_video([path]) if kind == "video" else self.open_playlist([path], video=False)

    def open_embedded_video(self, paths, *, stream_start=None, title=None):
        tab = self.tab
        environment = self.config.yhwh.environment
        profile = self.config.prefix / "var/mpv-profile"
        directory = self.browser.physical(self.browser.cwd)

        def ended(shell):
            if tab.video and tab.video.shell is shell:
                self.close_embedded_video(tab)
                if shell.returncode and tab is self.tab:
                    self.message = f"Could not play video (mpv exited {shell.returncode})."

        def start(program):
            if tab not in self.tabs:
                return
            self.close_embedded_video(tab)
            tab.song_picker = None
            tab.video = EmbeddedVideo(program, paths, environment, directory, ended, stream_start=stream_start, title=title)
            tab.terminal_visible = False
            if tab is self.tab:
                self.terminal_visible = False
                self.focus("editor")

        if program := find_player(environment, profile):
            start(program)
        else:
            async def install():
                try:
                    async with self.video_install:
                        program = find_player(environment, profile)
                        if not program:
                            async with self.host_terminal():
                                program = await install_player(environment, profile)
                    start(program)
                except OSError as error:
                    self.message = str(error)
                finally:
                    get_app().invalidate()

            get_app().create_background_task(install())
        return True

    def close_embedded_video(self, tab=None):
        tab = tab or self.tab
        if not tab.video:
            return
        video, tab.video = tab.video, None
        video.close()
        if tab is self.tab:
            control = self.control("editor")
            if self.return_focus is self.video_control:
                self.return_focus = control
            if self.help_return is self.video_control:
                self.help_return = control
            if self.layout.current_control is self.video_control:
                self.layout.focus(control)

    def video_action(self, action):
        if not (video := self.tab.video):
            return
        self.message = ""
        if action == "video-exit-fullscreen" and self.zoom == "editor":
            self.maximize("editor")
        elif action == "video-close":
            self.close_embedded_video()
        elif action == "video-toggle-fullscreen":
            self.maximize("editor")
        elif action in {"video-speed-down", "video-speed-up"}:
            current = video.state.get("speed") or 1
            if action == "video-speed-up":
                rate = next((rate for rate in VIDEO_RATES if rate > current), current)
            else:
                rate = next((rate for rate in reversed(VIDEO_RATES) if rate < current), current)
            video.send(["set", "speed", rate])
        elif command := VIDEO_ACTIONS.get(action):
            if action in {"video-volume-up", "video-volume-down"}:
                video.send(["set", "mute", False])
            video.send(command)

    def video_speed(self):
        if video := self.tab.video:
            self.pick("Video speed", {f"{rate:g}×": partial(video.send, ["set", "speed", rate]) for rate in VIDEO_RATES})

    def open_pdf(self, path):
        other = partial(self.external, path)

        def preview():
            if program := shutil.which("pdftotext"):
                result = subprocess.run([program, "-layout", str(path), "-"], stdin=subprocess.DEVNULL,
                                        capture_output=True, timeout=10)
                if result.returncode:
                    raise ValueError(result.stderr.decode(errors="replace").strip() or "Could not read PDF.")
                pages = result.stdout.decode(errors="replace").rstrip("\f").split("\f")
                text = "\n\n".join(f"Page {index}\n\n{page.strip()}" for index, page in enumerate(pages, 1))
                if not any(page.strip() for page in pages):
                    text = "This PDF has no selectable text. Open it in a PDF viewer to see the pages."
            else:
                text = "Install pdftotext (Poppler) to read PDF text here."
            self.show(path.name, text, links={"Open in system app": other}, wrap=False)

        preference = self.config.yhwh.values.get("pdf_open", "preview")
        if preference == "ask":
            self.pick("Open PDF", {"Preview here": preview, "System app": other})
        elif preference == "external":
            other()
        else:
            preview()
        return True

    def open_playlist(self, paths, *, video, cleanup=None):
        if self.playback and not self.playback.finished:
            self.message = "Close the media player before opening another file."
            return False
        app = get_app()
        self.playback = playback = Playback(paths, video=video)
        environment, prefix = self.config.yhwh.environment, self.config.prefix

        async def play():
            try:
                if self.tab.video:
                    self.tab.video.set_visible(False)
                async with self.host_terminal():
                    await playback.run(environment, prefix, console=self.fonts.console, remote=bool(self.open_socket))
            except OSError as error:
                self.message = str(error)
            finally:
                if self.playback is playback:
                    self.playback = None
                if cleanup:
                    cleanup()
                app.invalidate()

        app.create_background_task(play())
        return True

    async def play_request(self, paths, _identifier):
        video = media_list(paths)
        if self.playback and not self.playback.finished:
            await self.playback.append(paths, video=video)
        elif player := self.tab.video:
            for path in paths:
                player.send(["loadfile", str(path), "append-play"])
        elif self.answer_action is not None:
            raise ValueError("Finish the open workspace prompt and retry.")
        else:
            self.open_playlist(paths, video=video)

    def play_command(self, source):
        paths = [self.browser.physical(self.shell_path(value)) for value in shlex.split(source)]
        if paths:
            if media_list(paths):
                self.open_embedded_video(paths)
            else:
                self.open_playlist(paths, video=False)
        else:
            self.video_help()

    def media_prompt(self):
        self.close_help()
        self.ask("Media files (shell quoting)", self.play_command)

    def pixel_demos(self):
        directory = TemporaryDirectory(prefix="shaddai-demos-")
        paths = write_demos(Path(directory.name))
        if not self.open_playlist(paths, video=False, cleanup=directory.cleanup):
            directory.cleanup()

    def yhwh_command(self, *args):
        executable = self.config.library.command or self.library.command
        if not executable:
            raise ValueError(f"Install yhwh on PATH to run yhwh {args[0]}.")
        return [executable, *args]

    def add_name(self, initial_kind=None, directory=None):
        directory = directory or self.browser.cwd

        def create(kind, type, name, language=None, description=None):
            args = [self.browser.physical(directory), kind, type, name]
            if language is not None:
                args.append(language)
            if description is not None:
                args.append(description)
            result = call(self.yhwh_command("name", "create", "--json"), *args)
            self.browser.refresh()
            path = Path(result["path"])
            if result["directory"]:
                self.browser.navigate(path)
            else:
                self.open(path)

        def name_for(kind, type, language=None):
            self.ask(f"Name in {self.path_label(directory)}",
                     lambda name: create(kind, type, name, language))

        def skill():
            agent = self.config.yhwh.values.get("backend_agent")
            default = "claude" if agent == "claude" and not self.services.samuel else "codex"

            def describe(name):
                self.ask("When to use this skill", lambda description: create("thing", "skill", name, default, description))

            self.ask(f"Name for the skill in {self.path_label(directory)}", describe)

        def named_type(type):
            type = type.strip() or "etc"
            if type == "skill":
                skill()
            elif type == "lib":
                self.ask("Import language", lambda language: name_for("thing", type, language.strip() or "bash"), "bash")
            else:
                name_for("thing", type)

        def place():
            options = {"civ": "Civilized · bin, lib, etc", "none": "Anarchic · ordinary directory"}
            self.ask("Place type", lambda type: name_for("place", type.strip() or "none"),
                     "none", choices=list(options), hints=options, back=self.add_name)

        def named_thing():
            options = {"bin": "Executable", "lib": "Importable", "etc": "Text", "all": "Shell", "skill": "Agent instructions"}
            self.ask("Name type", named_type, "etc", choices=list(options), hints=options, back=thing)

        def thing():
            self.pick("Thing", {"Name": named_thing, "Plain": partial(name_for, "thing", "plain")},
                      back=self.add_name)

        if initial_kind == "skill":
            skill()
        elif initial_kind == "place":
            place()
        else:
            self.pick("Add name", {"Place": place, "Thing": thing})

    def slash_commands(self, *, from_prompt=False):
        shell = self.tab.programs.get("eternal") if self.tab.terminal_mode == "eternal" else None
        directory = Path(shell.cwd) if shell else self.browser.cwd
        actions = {"/name": partial(self.add_name, "skill", directory),
                   "/place": partial(self.add_name, "place", directory)}

        def run(query):
            if action := actions.get(query.strip().lower()):
                action()
            elif shell and not shell.exited and query.startswith("/"):
                shell.write(query + ("\r" if query != "/" else ""))
            else:
                self.message = "Choose /name or /place."

        self.ask("Slash commands", run, "/" if from_prompt else "", choices=list(actions),
                 hints={"/name": "Add a skill", "/place": "Make a directory or a Unix prefix"})

    def selected_directory(self):
        selected = self.browser.selected
        if selected and selected != self.browser.cwd.parent and self.browser.physical(selected).is_dir():
            return selected
        return self.browser.cwd

    def open_folder_root(self, target=None):
        directory = self.browser.physical(target or self.selected_directory())
        if not directory.is_dir():
            raise ValueError("Choose an existing directory for /.")
        self.add_tab(Document())
        self.switch_tab(len(self.tabs) - 1)
        self.write_anchor(self.tab, directory)
        self.browser.change_world(FolderRoot(directory))
        self.focus("files")

    def places_menu(self):
        self.mail_use("places")
        env = self.config.yhwh.environment.copy()
        try:
            records = self.anchor_file(self.tab).with_name("shell").read_bytes().split(b"\0")
        except FileNotFoundError:
            records = []
        live = dict(record.split(b"=", 1) for record in records[6:] if b"=" in record)
        for variable, record in (("PREFIX", b"__yhwh_prefix"), ("PREFIX_FILE", b"__yhwh_prefix_file")):
            if record in live:
                env[variable] = os.fsdecode(live[record])
        cwd = self.browser.physical(self.browser.cwd)
        prefixes = call(self.yhwh_command("name", "prefixes", "--json"), cwd=cwd, env=env)
        home = Path.home()

        def place_label(directory, base=home):
            path = Path(directory)
            if path == base:
                return "~"
            if path.is_relative_to(base):
                return label(f"~/{path.relative_to(base)}")
            return label(path)

        def set_prefix(path, enabled):
            call(self.yhwh_command("name", "enable" if enabled else "disable", "--json"), path, cwd=cwd, env=env)
            for tab in self.tabs:
                for shell in tab.shells:
                    if not shell.exited:
                        shell.refresh_anchor()
            self.message = f"{'Enabled' if enabled else 'Disabled'} {place_label(path)}"

        def browse(directory):
            path = Path(directory)
            options = {kind: partial(self.browser.navigate, path / kind) for kind in ("bin", "lib", "etc")
                       if (path / kind).is_dir()}
            self.pick(place_label(directory), {"Open place": partial(self.browser.navigate, path), **options,
                      "Disable prefix": partial(set_prefix, path, False)}, back=self.places_menu)

        self.pick("Places", {
            "Enable prefix…": lambda: self.ask("Place with bin, lib, and etc",
                                              lambda directory: set_prefix(self.browser.physical(self.shell_path(directory)), True),
                                              place_label(self.selected_directory(), self.shell_home), back=self.places_menu),
            **{place_label(directory): partial(browse, directory) for directory in prefixes},
        })

    def shell_path(self, value):
        if value == "@" or value.startswith("@/"):
            path = self.tab.anchor / value[2:]
        elif value == "~" or value.startswith("~/"):
            path = self.shell_home / value[2:]
        elif value.startswith("/") and self.shell_root != Path("/") and not Path(value).is_relative_to(self.shell_root):
            path = self.shell_root / value.lstrip("/")
        else:
            path = self.browser.cwd / Path(value).expanduser()
        return Path(os.path.abspath(path))

    def set_anchor(self, path, *, after=None):
        if not self.browser.physical(path).is_dir() or not path.is_relative_to(self.shell_root):
            raise ValueError("Choose an existing directory for @.")

        def set_current():
            self.write_anchor(self.tab, path)
            if after:
                after()

        if self.config.yhwh.values.get("ask_at") == "true" and path != self.tab.anchor:
            self.ask(f"Set @ to {self.path_label(path)}? [y/N]",
                     lambda answer: set_current() if answer.strip().lower() in ("y", "yes") else None)
        else:
            set_current()

    def installation_prefix(self):
        command = self.config.library.command or self.library.command
        if command:
            result = subprocess.run([command, "prefix", "--json"], capture_output=True, text=True, check=False)
            if result.returncode == 0:
                return Path(json.loads(result.stdout)["prefix"])
        return Path(os.environ.get("PREFIX") or "~/.global").expanduser().resolve()

    def prefix_menu(self):
        prefix = self.installation_prefix()

        def folder(name):
            path = prefix / name
            self.browser.physical(path).mkdir(parents=True, exist_ok=True)
            self.browser.navigate(path)

        def profile():
            path = self.config.yhwh.user / "etc/profile"
            path = self.browser.physical(path)
            path.parent.mkdir(parents=True, exist_ok=True)
            try:
                source = (self.config.library if self.config.library.etc else self.library).data("profile").read_text()
                with path.open("x") as file:
                    file.write(source)
            except FileExistsError:
                pass
            self.open(path)

        self.pick(f"--prefix {label(prefix)}", {
            **{name: partial(folder, name) for name in ("bin", "lib", "etc")},
            "etc/profile": profile,
            "Manage ~/.bshrc": self.manage_bshrc,
            "PATH": lambda: self.run_shell('printf "%s\\n" "$PATH"'),
        })

    def manage_bshrc(self):
        path = Path.home() / ".bshrc"
        command = self.config.library.command or self.library.command

        def edit():
            try:
                atomic_write(path, (DEFAULTS / "bshrc").read_bytes(), replace=False)
            except FileExistsError:
                pass
            self.open(path)

        def setup(*options):
            result = subprocess.run([command, "rc", *options], capture_output=True, text=True, check=False)
            if result.returncode:
                raise ValueError(result.stderr.strip() or "YHWH shell setup failed.")
            self.show("YHWH shell setup", result.stdout + '\nSource . "$HOME/.bshrc" in Bash or Zsh.')

        def installation_paths():
            result = subprocess.run([command, "prefix", "--json"], capture_output=True, text=True, check=False)
            if result.returncode:
                raise ValueError(result.stderr.strip() or "Could not resolve PREFIX.")
            return json.loads(result.stdout)

        def installation():
            if not command:
                self.run_shell('printf "PREFIX  %s\nbin  %s/bin\nlib  %s/lib\netc  %s/etc\nman  %s/usr/share/man\nApp log  %s/var/log/yhwh\n" '
                               '"$PREFIX" "$PREFIX" "$PREFIX" "$PREFIX" "$PREFIX" "$PREFIX"')
                return
            layout = installation_paths()
            directories = "\n".join(f"{name}  {directory}" for name, directory in layout["dirs"].items())
            self.show("Installation paths", f'PREFIX  {layout["prefix"]} ({layout["source"]})\n{directories}\n'
                      f'App log  {layout["log"]}\n\nSet PREFIX under Settings → Terminal for new launches.\n'
                      'make install copies files. make develop links to the checkout.')

        def open_log():
            layout = installation_paths()
            if not layout["logExists"]:
                raise ValueError("The app log has not been created yet.")
            self.open(Path(layout["log"]))

        choices = {"Edit ~/.bshrc": edit, "Installation paths": installation, "Keyboard bindings": self.capture_binding}
        if command:
            choices.update({"Open app log": open_log, "Install or refresh shell setup": partial(setup, "--bshrc-only"),
                            "Connect shell startup": setup})
        if path.is_file():
            choices["Load in this shell"] = lambda: self.run_shell('. "$HOME/.bshrc"')
        self.pick("Manage ~/.bshrc", choices)

    def external(self, target, *, graphical=False):
        if isinstance(target, Path):
            uri = target.as_uri()
        else:
            uri = target
            if urlsplit(uri).scheme not in ("https", "http", "mailto"):
                raise ValueError("Open an HTTP, HTTPS, or mailto link.")
        scheme = urlsplit(uri).scheme
        variable = {"http": "YHWH_BROWSER", "https": "YHWH_BROWSER", "mailto": "YHWH_MAILER",
                    "file": "YHWH_OPENER"}[scheme]
        if configured := self.config.yhwh.environment.get(variable):
            self.tty_command([*shlex.split(configured), uri])
            return
        if scheme in ("https", "http") and not graphical:
            for name in ("lynx", "links", "elinks", "w3m"):
                if program := shutil.which(name, path=self.config.yhwh.environment.get("PATH")):
                    self.tty_command([program, uri])
                    return
        if (os.environ.get("DISPLAY") or os.environ.get("WAYLAND_DISPLAY")) and (program := shutil.which("xdg-open")):
            async def launch():
                try:
                    process = await asyncio.create_subprocess_exec(
                        program, uri, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
                    _, errors = await process.communicate()
                    if process.returncode:
                        raise OSError(errors.decode(errors="replace").strip() or f"xdg-open exited {process.returncode}")
                except OSError as error:
                    self.message = str(error)
                get_app().invalidate()
            get_app().create_background_task(launch())
        else:
            self.show("Open externally", uri + f"\n\nSet {variable} to a command that accepts this URI.",
                      links={})

    def refresh_config(self, directory=None):
        previous = self.config.library
        self.config.reload(directory)
        if previous != self.config.library:
            self.services.__dict__.pop("verses", None)
        self.keys = self.workspace_keys()
        self.browser.tree.hidden = self.config["files"]["hidden"]
        self.browser.tree.ignore = self.config["files"]["ignore"]

    def refresh(self):
        self.refresh_config()
        self.browser.refresh()
        policies = {self.config.cwd: self.config["editor"]["autosave"]}
        for tab in self.tabs:
            directory = tab.document.path.parent if tab.document.path else (self.browser.cwd if tab is self.tab else tab.view[0].root)
            if directory not in policies:
                policies[directory] = Config(directory, self.config.prefix)["editor"]["autosave"]
            tab.autosave = policies[directory]
            if tab.dirty or tab.pending_save:
                self.schedule_save(tab)
        if self.config.yhwh.warnings:
            self.message = self.config.yhwh.warnings[0]

    def edit_rc(self):
        path = self.config.yhwh.user / "rc"
        self.show("YHWH configuration",
                  f"{path}\n\nUse an unindented path for each scope. Indent Bash assignments beneath it.\n"
                  "F5 reloads the configuration after editing.")
        if path.is_file():
            self.open(path)

    def shared_setting(self, key, title, default, choices=None, *, validate=None):
        def select(value):
            value = value.strip()
            if not value:
                return
            if choices and value not in choices:
                raise ValueError(f"Choose {' or '.join(choices)}.")
            if key == "energy" and (not value.isdecimal() or not 0 <= int(value) <= 100):
                raise ValueError("Enter a number from 0 to 100.")
            if validate:
                value = validate(value)
            self.apply_shared_setting(key, value)

        current = self.config.yhwh.values.get(key, default)
        self.ask(title, select, current, choices=choices)

    def apply_shared_setting(self, key, value):
        def apply(scope):
            self.config.yhwh.save(scope, key, value)
            self.refresh()
            if not self.message:
                self.message = f"Saved {key}"

        self.pick("Apply settings to", {
            label(self.browser.cwd): partial(apply, self.browser.cwd),
            "Everywhere (/)": partial(apply, Path("/")),
        })

    def configuration_paths(self):
        shared = "\n".join(f"{prefix}  (etc/profile, rc)" for prefix, _ in self.config.yhwh.locations)
        sources = "\n".join(map(str, self.config.yhwh.files))
        local = "\n".join(str(path) for path in self.config.paths)
        warnings = "\n".join(self.config.yhwh.warnings)
        self.show("Configuration paths", f"YHWH prefixes\n{shared}\n\nActive shell settings\n{sources}\n\nShaddai overlays\n{local}\n\n{warnings}")

    def console_fonts(self):
        if not self.fonts.console:
            self.show("Console fonts", f"Terminal device: {self.fonts.device or 'unavailable'}\n\n"
                      "Set the font in your terminal emulator for /dev/pts devices. "
                      "Run Shaddai from a Linux virtual console such as /dev/tty2 to preview bitmap fonts. "
                      "With FbTerm installed, shaddai --smooth --font-size 18 uses antialiased fonts.")
            return
        candidates = (Path(__file__).resolve().parents[2] / "bin/shaddai-fonts",
                      Path(sys.executable).with_name("shaddai-fonts"))
        helper = next((path for path in candidates if path.is_file()), shutil.which("shaddai-fonts"))
        if not helper:
            raise FileNotFoundError("Install the shaddai-fonts helper with make install.")
        self.fonts.snapshot(self.config["fonts"])
        argv = [str(helper), "--initial", self.config["fonts"]["default"]]
        argv.extend(str(Path(directory).expanduser().absolute()) for directory in self.config["fonts"]["directories"])
        self.tty_command(argv)

    def font_settings(self):
        def choose(name):
            if name:
                self.config.save("fonts", "default", name)
                self.message = f"Preferred console font set to {name}"

        def toggle(setting):
            self.config.save("fonts", setting, not self.config["fonts"][setting])
            self.message = f"{setting} is {'on' if self.config['fonts'][setting] else 'off'}"

        def choose_default():
            fonts = self.fonts.available(self.config["fonts"])
            self.ask("Preferred console font", choose, self.config["fonts"]["default"],
                     choices=sorted({path.name for path in fonts}))

        self.pick("Console fonts", {
            "Browse and preview": self.console_fonts,
            "Preferred console font": choose_default,
            "Toggle applying preferred font on start": partial(toggle, "apply_on_start"),
            "Toggle restoring original font on exit": partial(toggle, "restore_on_exit"),
        })

    def default_directory(self):
        def save(value):
            if value and not (Path.home() / Path(value).expanduser()).is_dir():
                raise ValueError("Choose an existing default directory.")
            self.config.yhwh.save(Path("/"), "default_directory", value)
            self.refresh()
            self.message = "Saved default directory for launcher starts."

        current = Prefixes(Path("/"), global_only=True).values.get("default_directory", "")
        self.ask("Default directory for launcher starts (blank for home)", save, current)

    def panel_key_settings(self):
        options = {
            "Help & keys": self.show_help,
            **self.common_settings("keys"),
        }
        for name, (title, default, _, _) in PANEL_KEYS.items():
            options[title] = partial(self.shared_setting, "key_" + name, f"{title} (e.g. Alt+Shift+L or off)", default,
                                     validate=partial(self.validate_panel_key, name))
        self.pick("Pane sizing", options)

    def common_settings(self, group):
        def action(key, spec):
            if choices := spec.get("choices"):
                return partial(self.pick, spec["label"], {
                    label: partial(self.apply_shared_setting, key, value) for value, label in choices.items()})
            if spec.get("type") == "boolean":
                return partial(self.shared_setting, key, spec["label"], VALUES[key], ("true", "false"))
            if spec.get("type") == "text":
                return partial(self.shared_setting, key, spec["label"], VALUES[key])
            def validate(value):
                if not value.isdecimal() or not spec["min"] <= int(value) <= spec["max"]:
                    raise ValueError(f'Enter a whole number from {spec["min"]} to {spec["max"]}.')
                return value
            return partial(self.shared_setting, key, spec["label"], VALUES[key], validate=validate)

        return {spec["label"]: action(key, spec) for key, spec in SETTINGS[group].items()}

    def validate_panel_key(self, name, value):
        value = value.lower().replace(" ", "").replace("+", "/") or PANEL_KEYS[name][1]
        if value == "off":
            return value
        if self.config.yhwh.bridge:
            combo = call(self.config.yhwh.bridge, "key:canonical", value)
        else:
            *mods, key = value.split("/")
            key = key.removeprefix("arrow") if key in ("arrowup", "arrowdown", "arrowleft", "arrowright") else key
            modifiers = ("ctrl", "alt", "shift", "meta")
            if len(set(mods)) != len(mods) or set(mods) - set(modifiers) or key in modifiers or not re.fullmatch(r"[a-z0-9][a-z0-9_-]*", key):
                raise ValueError("Enter a key combination such as Ctrl+Up.")
            combo = "/".join([*(mod for mod in modifiers if mod in mods), key])
        values = self.config.yhwh.values
        if any(other != name and combo == (values.get("key_" + other) or default)
               for other, (_, default, _, _) in PANEL_KEYS.items()):
            raise ValueError("That combination is already assigned to a panel shortcut.")
        return combo

    def terminal_settings(self):
        bridge = self.config.yhwh.bridge
        shell = self.shell_command()
        login = login_shell()

        def request(operation, value=None):
            return call(bridge, "shell:settings", operation, shell, data=json.dumps(value).encode())

        def change_shell():
            def choose(candidate):
                if bridge:
                    argv = request("change", candidate)
                else:
                    program = chsh_program()
                    if not program or candidate not in login_choices():
                        raise ValueError("Choose an executable login shell listed in /etc/shells.")
                    argv = [program, "-s", candidate]
                self.tty_command(argv, pause=True, directory=Path.home())

            if not shells:
                raise ValueError("Install another shell listed in /etc/shells and make chsh available.")
            self.pick("Choose a login shell for chsh", {name: partial(choose, name) for name in shells},
                      back=self.terminal_settings)

        options = {
            "Change login shell…": change_shell,
            "Current PATH": lambda: self.run_shell('echo "$PATH"'),
            "Shell & installation": self.manage_bshrc,
            "Places": self.places_menu,
            **self.common_settings("terminal"),
        }
        if bridge:
            state = request("read")
            shells = [name for name in state["shells"] if state["changeable"] and name != login]
            startup = state["startup"]
            if startup:
                target = startup["filename"]
                options["Edit startup file"] = lambda: self.open(Path(request("edit", {"filename": target})), reuse=False)
                if values := startup.get("values"):
                    def edit(key, prompt, multiple=False):
                        def save(value):
                            data = {**values, key: value.split(":") if multiple else value,
                                    "filename": target, "version": startup["version"]}
                            request("save", data)
                            self.message = f"Saved {target}. Open a new shell to load the changes."
                        self.ask(prompt, save, ":".join(values[key]) if multiple else values[key],
                                 back=self.terminal_settings)
                    options.update({
                        "Installation prefix · PREFIX": partial(edit, "prefix", "Installation prefix (blank for default)"),
                        "Additional prefixes": partial(edit, "prefixes", "Prefixes separated by colons. Each adds its bin directory.", True),
                        "PATH directories": partial(edit, "paths", "Directories separated by colons, in search order", True),
                    })
                elif problem := startup.get("problem"):
                    options["Startup file details"] = lambda: self.show("Startup file", problem, back=self.terminal_settings)
        else:
            shells = [name for name in login_choices() if chsh_program() and name != login]
            if target := startup_file(shell):
                def open_startup():
                    if not target.exists():
                        atomic_write(target, b"", replace=False)
                    self.open(target, reuse=False)
                options["Edit startup file"] = open_startup
        self.pick(f"Terminal · Login shell {label(login or 'unavailable')}", options, back=self.settings)

    def initial_settings(self):
        self.pick("Initial", {
            "Open Initial": self.initial_prompt,
            "Unix basics": self.unix_basics,
            **self.common_settings("initial"),
        }, back=self.settings)

    def unix_basics(self):
        def lesson(topic):
            example = topic.get("example")
            text = topic["description"] + (f"\n\n{example}" if example else "")
            text += f'\n\nAsk Eternal “{topic["agent"]}”'
            options = {"Read lesson": lambda: self.show(topic["title"], text, back=partial(lesson, topic))}
            if topic.get("initial") and self.config.yhwh.bridge and self.editor_keys:
                options["Try in Initial"] = partial(self.initial_prompt, example)
            if example:
                options["Run in Terminal"] = partial(self.run_shell, example)
            else:
                options["Terminal settings"] = self.terminal_settings
            self.pick(topic["title"], options, back=self.unix_basics)

        self.pick("Unix basics", {topic["title"]: partial(lesson, topic) for topic in UNIX_BASICS},
                  back=self.initial_settings)

    def settings(self):
        self.mail_use("settings")
        def set_theme(theme):
            self.config.save("ui", "theme", theme)
            self.message = f"Theme set to {theme}"

        def toggle_mouse():
            enabled = not self.config["ui"]["mouse"]
            self.config.save("ui", "mouse", enabled)
            self.message = "Mouse on" if enabled else "Mouse off"

        self.pick("Settings", {
            "Appearance": lambda: self.pick("Appearance", {
                "Console fonts": self.font_settings,
                "TTY colors": lambda: self.pick("TTY colors", {theme: partial(set_theme, theme) for theme in ("auto", *THEMES)}),
                "Toggle mouse": toggle_mouse,
                "Mouse sensitivity": self.mouse_sensitivity,
            }),
            "YHWH-ness": self.levels,
            "Files and editor": lambda: self.pick("Files and editor", {
                "Default directory": self.default_directory,
                **self.common_settings("files"),
                "Editor keys": self.editor_modes,
            }),
            "Hotkeys": self.hotkeys,
            "Pane sizing": self.panel_key_settings,
            "Terminal": self.terminal_settings,
            "Initial": self.initial_settings,
            "Eternal": lambda: self.pick("Eternal", self.common_settings("eternal")),
            "Presence": lambda: self.pick("Presence", {
                "Amount of YHWH (0–100)": partial(self.shared_setting, "energy", "Amount of YHWH", "100"),
                **self.common_settings("presence"),
                "Continue the walk": self.walk,
            }),
            "Browse console fonts": self.console_fonts,
            "Configuration paths": self.configuration_paths,
            "Edit YHWH rc": self.edit_rc,
        })

    def mouse_sensitivity(self):
        current = self.config["ui"]["mouse_sensitivity"]
        low, high = MOUSE_SENSITIVITY_LIMITS

        def save(value):
            value = value.strip()
            if not value:
                return
            percent = value.removesuffix("%").rstrip()
            if not percent.isdecimal() or len(percent) > len(str(high)) or not low <= int(percent) <= high:
                raise ValueError(f"Enter a whole percentage from {low}% to {high}%.")
            self.config.save("ui", "mouse_sensitivity", int(percent))
            self.message = f"Mouse sensitivity set to {self.config['ui']['mouse_sensitivity']}%"

        self.ask(f"Mouse sensitivity · {current}%", save,
                 choices=[f"{percent}%" for percent in range(low, high + 1, 50)])

    def editor_modes(self):
        def set_mode(mode):
            self.config.save("editor", "mode", mode)
            self.vi_buffer = None
            self.sync_editor_keys(get_app())
            self.message = f"Editor keys: {self.config['editor']['mode']}"

        self.pick("Editor keys", {mode: partial(set_mode, mode) for mode in EDITOR_MODES})

    def help_worlds(self):
        self.pick("Need Some Help?", {name: partial(self.enter_world, name) for name in ("God", "Man")})

    def enter_world(self, name):
        mount = self.config.library.mount
        if not mount:
            raise FileNotFoundError("YHWH mnt/ is unavailable. Set YHWH_HOME to the directory containing it.")
        if self.browser.change_world(World(name, mount / {"God": "sinai", "Man": "roots"}[name], mount / "we")):
            self.focus("files")
            self.mail_use("files")
            self.progress_walk("seed")

    def leave_world(self):
        self.browser.change_world(None)
        self.focus("files")

    def books(self, name):
        source, items = self.config.library.books(name)
        unavailable = "Coming soon"
        if self.config.library.etc:
            unavailable = self.services.words.get("booksUnavailable", unavailable)
        options = {label(title): (partial(self.external, url) if url else
                                 partial(self.show, title, unavailable))
                   for title, url in items}
        options["Open library source"] = partial(self.open, source)
        self.pick(f"Books · {name}", options)

    def progress_walk(self, key):
        self.attempt(self.services.walk, key)

    def walk(self):
        seen = self.services.state("walk").get("steps", [])
        rows = [f"[{'x' if key in seen else ' '}] {step}" for key, step in WALK.items()]
        if self.config.yhwh.values.get("narrative") != "true":
            rows.extend(["", "Enable the walk in Settings → Presence."])
        self.show("Take a walk", "\n".join(rows))

    def toggle_developer_mode(self):
        enabled = not self.developer_mode

        def change(state):
            state["enabled"] = enabled
            return True

        self.services.update("developer-mode", change)
        self.developer_mode = enabled

        back = self.reader_return
        if not enabled and self.reading and getattr(back, "func", back) in (self.mail_preview, self.mail_preview_levels):
            self.reader_return = self.inbox
            self.close_reader()

    def mail_previewing(self):
        back = getattr(self.reader_return, "func", self.reader_return)
        return ((self.reading and back in (self.mail_preview, self.mail_preview_levels))
                or (self.answer_action is not None and self.question.startswith("All emails")))

    def mail_input(self, processor):
        if self.mail_previewing():
            self.mail_active_until = 0
            return
        now = monotonic()
        if now > self.mail_active_until:
            self.flush_mail_use()
        self.mail_active_until = now + 60
        if self.answer_action is None and self.help_return is None:
            control = self.layout.current_control
            feature = None
            if control is self.browser.control:
                feature = "files"
            elif control is self.tab.editor.control:
                feature = "editor"
            elif control is self.terminal:
                feature = "terminal"
            elif control is self.program_controls["terminal"] and self.tab.terminal_mode == "eternal":
                feature = "eternal"
            if feature and now - self.mail_pane_used.get(feature, float("-inf")) >= 3:
                self.mail_pane_used[feature] = now
                self.mail_use(feature)

    def mail_use(self, feature):
        if monotonic() < self.mail_active_until and not self.mail_previewing():
            self.attempt(self.services.delivery, feature)

    def flush_mail_use(self):
        now = monotonic()
        previous = self.mail_sampled_at
        self.mail_sampled_at = now
        elapsed = max(0, min(now, self.mail_active_until) - previous)
        if elapsed and now - previous <= 30 and not self.mail_previewing():
            return self.attempt(lambda: self.services.delivery(active_ms=round(elapsed * 1000)))
        return False

    async def watch_mail(self, app):
        while True:
            await asyncio.sleep(15)
            delivered = self.flush_mail_use()
            if delivered or (not self.mail_previewing() and self.attempt(self.services.delivery)):
                if (self.answer_action is not None and self.question in ("Inbox", "Inbox · no letters yet")
                        and not self.answer.text):
                    self.finish_answer()
                    self.inbox(track=False)
                self.message = "YHWH sent you a letter."
                app.invalidate()

    def inbox(self, *, track=True):
        if track:
            self.mail_use("inbox")
        state = self.services.state("inbox")
        letters = state.get("letters", {})
        commands = {"Back to workspace": partial(self.focus, "editor")}
        if self.developer_mode:
            commands["All emails"] = self.mail_preview_levels
        for key, message in sorted(letters.items(), key=lambda item: item[1]["at"], reverse=True):
            if letter := self.services.inbox_letter(key):
                marker = "* " if not message["read"] else ""
                title = address_letter(letter, message, letter["title"])
                if sequence := key.partition(":")[2]:
                    title += f" ({int(sequence) + 1})"
                commands[marker + title] = partial(self.read_letter, key)
        commands["Mail settings"] = self.mail_settings
        self.pick("Inbox" if letters else "Inbox · no letters yet", commands, back=commands["Back to workspace"])

    def mail_settings(self):
        blocked = self.services.state("inbox").get("blocked", False)
        toggle = ("Unblock " if blocked else "Block ") + SENDER

        def change():
            self.services.block(not blocked)
            self.inbox()

        self.pick("Mail settings", {toggle: change, "Back to Inbox": self.inbox}, back=self.inbox)

    def mail_preview_levels(self):
        self.flush_mail_use()
        self.mail_active_until = 0
        if not self.config.library.etc:
            self.show("All emails", "Bundled correspondence is unavailable.", back=self.inbox)
            return
        choices = {"Back to Inbox": self.inbox}
        choices.update({level["label"]: partial(self.mail_preview, level) for level in self.services.levels["levels"]})
        self.pick("All emails · YHWH-ness", choices, back=self.inbox)

    def mail_preview(self, level):
        choices = {"Back to YHWH-ness": self.mail_preview_levels}
        for index, key in enumerate(self.services.preview_mail(level), 1):
            letter = self.services.letters[key]
            envelope = self.services.mail_envelope(letter, level["id"], 0)
            title = address_letter(letter, envelope, letter["title"])
            choices[f"{index}. {title}"] = partial(self.read_letter, key, level)
        title = f"All emails · {level['label']}"
        if len(choices) == 1:
            self.show(title, "No letters in this mode.", back=self.mail_preview_levels)
        else:
            self.pick(title, choices, back=self.mail_preview_levels)

    def read_letter(self, key, preview_level=None):
        letter = self.services.inbox_letter(key)
        if preview_level:
            envelope = self.services.mail_envelope(letter, preview_level["id"], 0)
            title, text, citation = self.services.letter_details(key, envelope)
            back = partial(self.mail_preview, preview_level)
        else:
            title, text, citation = self.services.letter(key)
            back = self.inbox
        if letter.get("source") and letter.get("level"):
            text += f"\n\n{letter['source']['label']} · {letter['source']['url']}"
        if letter.get("attachment"):
            text += f"\n\nAttachment: {self.config.library.shared_file('assets/mail') / letter['attachment']}"
        for attachment in letter.get("attachments", []):
            filename = self.config.library.shared_file("assets/mail") / attachment["name"]
            text += f"\n\n{attachment['alt']}\n{filename}"
        links = {}
        if song_id := letter.get("songId"):
            track = next((track for track in self.services.song_playlist() if track["id"] == song_id), None)
            if track:
                links[f"Watch {track['label']}"] = partial(self.play_song, track)
        fold = None
        if citation:
            copy = self.config.library.json("default/text-verses.json")
            passages = []
            for verse in self.services.cited_verses(citation):
                passages.extend([verse["english"], self.services.mail_original(verse), verse["commentary"]])
            book = copy["mail-attribution-title"]
            prefix = copy["mail-attribution-prefix"].replace("{{0}}", citation)
            passages.append(f"{prefix}{book}.")
            fold = (copy["mail-sources"], "\n\n".join(filter(None, passages)), {book: copy["mail-attribution-url"]})
        self.show(title, text, {**web_links(text), **links}, back=back, fold=fold)

    def fan_mail(self):
        rows = self.config.library.json("default/fan-mail.json")
        self.pick("Fan mail", {
            row["author"]: partial(self.show, row["author"], f'{row["work"]}\n\n{row["quote"]}',
                                   {"Source": row["url"]}, back=self.fan_mail)
            for row in rows
        })

    def piece_offering(self):
        def draft(filename):
            path = self.browser.physical(Path(os.path.abspath(self.browser.cwd / Path(filename).expanduser())))
            if not path.is_file():
                raise FileNotFoundError(path)
            subject = "Piece offering"
            body = f"I'd like to share {path.name} as a piece offering. I'll attach it before sending."
            url = f"mailto:{SENDER}?" + urlencode({"subject": subject, "body": body})
            self.show("Email draft", f"To: {SENDER}\nSubject: {subject}\n\n{body}\n\nFile to attach: {path}",
                      {"Open draft in mail client": url})

        selected = self.browser.selected
        self.ask("File to offer", draft, str(selected) if selected else "")

    def authored(self, title, *keys):
        words = self.services.words
        self.show(title, "\n\n".join(self.services.address(words[key], 2) for key in keys))

    def about(self):
        self.mail_use("about")
        body = self.services.address(self.services.words["aboutBody"], 2)
        notes = self.services.current_level().get("about", [])
        self.show("About YHWH", "\n\n".join([body, *notes]))

    def play_mode_song(self):
        self.mail_use("songs")
        level = self.services.current_level()
        if level.get("song"):
            self.play_song(level)
        else:
            self.message = "No YHWH song is set for this mode."

    def play_song(self, track):
        if asset := track.get("asset"):
            path = self.config.library.shared_file("assets/songs") / asset
            if not path.is_file():
                raise FileNotFoundError(path)
            return self.open_embedded_video([path], title=track["label"])
        song = track["song"]
        offset = parse_qs(urlsplit(song).query).get("t", ["0"])[0].removesuffix("s")
        return self.open_embedded_video([song], stream_start=int(offset) if offset.isdecimal() else 0, title=track["label"])

    def close_song_picker(self):
        self.tab.song_picker = None
        self.focus("editor")

    def song_links(self):
        self.mail_use("songs")
        if self.tab.song_picker:
            return self.close_song_picker()
        songs = self.services.song_playlist()
        if not songs:
            self.message = "YHWH songs are unavailable."
            return

        def select(track):
            self.close_song_picker()
            self.attempt(self.play_song, track)

        self.tab.song_picker = SongPicker(songs, select, self.close_song_picker)
        self.focus("editor")

    def levels(self):
        self.mail_use("modes")
        current = self.services.current_level()
        if self.services.samuel:
            self.show_level(current)
            return
        options = self.services.level_options()
        commands = {
            level["label"] + (f" · {level['edition']}" if level.get("edition") else ""):
                partial(self.choose_level, level) for level in options
        }
        target = next((level for level in self.services.levels["levels"] if "offer" in level and level not in options), None)
        if target:
            commands[f"{target.get('glyph', target['label'])} · {target['offer']['title']}"] = partial(self.upgrade, target)
        if "offer" in options[-1]:
            commands["Unsteal Upgrade"] = partial(self.unsteal_upgrade, options[-1])
        self.pick(f"YHWH-ness · {current['label']}", commands)

    def choose_level(self, level, *, unlock=False):
        self.flush_mail_use()
        self.services.select_level(level, unlock=unlock)
        self.show_level(level)

    def unsteal_upgrade(self, level):
        self.services.unsteal_upgrade(level)
        self.show_level(self.services.current_level())

    def show_level(self, level):
        title = self.services.levels["welcomeHeading"]
        lines = [level.get("welcome"), *level.get("lines", [])]
        poems = [level.get("welcomePoem"), level.get("poem")]
        asides = level.get("asides", [])
        if asides:
            position = self.level_aside_positions.get(level["id"])
            if position is None:
                position = choice(range(len(asides)))
            lines.append(asides[position])
            self.level_aside_positions[level["id"]] = (position + 1) % len(asides)
        if level["id"] == "genesis":
            words = self.services.words
            lines[:0] = [words["welcomeTitle"], words["welcomeBody"]]
        if level.get("names"):
            lines.insert(1, self.services.address("Hey Abe, take a look around."))
        links = {"Nietzsche Family Circus": "https://www.nietzschefamilycircus.com/"} if level["id"] == "nietzsche" else None
        copy = [*lines, *poems]
        if link := level.get("welcomeLink"):
            copy.append(link["label"])
            links = {**(links or {}), link["label"]: link["url"]}
        copy.append(level.get("closingQuote"))
        self.show(title, "\n\n".join(filter(None, copy)), links, wrap=not any(poems))

    def upgrade(self, target):
        guide = self.services.levels["stripe"]
        offer = target["offer"]
        self.show(offer["title"], "\n".join([*offer["lines"], "", guide["status"]]))
        self.pick(offer["title"], {
            "Steal Upgrade": partial(self.choose_level, target, unlock=True),
            guide["title"]: lambda: self.show(guide["title"], "\n\n".join(guide["steps"]), guide["links"],
                                              back=partial(self.upgrade, target)),
        })

    def offerings(self):
        self.mail_use("offerings")
        self.pick("Offerings", {
            "About offerings": partial(self.authored, "Offerings", "offeringsBody", "pieceBody", "burntBody"),
            "Piece offering · compose email": self.piece_offering,
            "Seed funding": self.seed_funding,
        })

    def seed_funding(self):
        url = self.config.yhwh.values.get("stripe_payment_link", "")
        words = self.services.words
        links = {"Open payment page": url} if url.startswith("https://buy.stripe.com/") else {}
        self.show(words["seedTitle"], "\n\n".join(self.services.address(words[key], 1) for key in ("seedBody", "seedQuote", "seedAttribution")), links)

    def verses(self):
        self.mail_use("verses")
        books = self.services.verses
        def chapter(name):
            self.pick(name, {f"Chapter {number}": partial(self.verse_list, name, number) for number in books[name]})

        def random_verse():
            chapters = choice(list(books.values()))
            self.read_verse(choice(choice(list(chapters.values()))))

        options = {name: partial(chapter, name) for name in books}
        options["Random verse"] = random_verse
        self.pick("We The Nameless", options)

    def verse_list(self, book, number):
        self.pick(f"{book} {number}", {verse["reference"]: partial(self.read_verse, verse)
                                      for verse in self.services.verses[book][number]})

    def read_verse(self, verse):
        self.show(verse["reference"], "\n\n".join((verse["english"], verse["original"], self.services.commentary(verse))),
                  back=partial(self.verse_list, verse["book"], verse["chapter"]))

    def eternal_terminal(self):
        self.mail_use("eternal")
        if (program := self.tab.programs.get("eternal")) and not program.exited:
            self.tab.terminal_mode = "eternal"
            self.focus("terminal")
            return
        cwd = self.browser.physical(self.browser.cwd)
        _, env, _, _ = self.shell_settings()
        values = self.config.yhwh.values
        options = {key: values.get(f"backend_{key}", VALUES[f"backend_{key}"])
                   for key in ("agent", "permissions", "reasoning")}
        options["confined"] = self.services.confined
        launch_env = {"PATH": env.get("PATH", os.defpath),
                      "YHWH_CODEX": os.path.expanduser(env.get("YHWH_CODEX") or self.config["agent"]["codex"]),
                      "YHWH_CLAUDE": os.path.expanduser(env.get("YHWH_CLAUDE") or "claude")}
        if bridge := self.config.yhwh.bridge:
            request = json.dumps({"cwd": str(cwd), "env": launch_env, "options": options}).encode()
            command = call(bridge, "eternal", data=request)
        else:
            command = self.standalone_eternal_command(cwd, launch_env, options)
        env.update(command.get("env", {}))
        session = command["session"]
        if session["mode"] == "samuel":
            for key in ("YHWH_APP_CONTROL", "YHWH_APP_MAILBOX", "YHWH_MAILBOX", "YHWH_TTY_SOCKET", "YHWH_WINDOW",
                        "YHWH_TAB", "YHWH_TAB_ANCHOR", "YHWH_CWAT", "YHWH_NAVIGATION_FILE"):
                env.pop(key, None)
        backend = {"codex": "Codex", "claude": "Claude Code"}.get(session["agent"], Path(session["agent"]).name)
        title = f"{session['mode'].title()} · {backend} · {session['permissions'].upper() if session['permissions'] == 'yolo' else session['permissions']} · EUID {session['uid']}"
        self.open_program([command["file"], *command["args"]], env, title, pane="terminal", eternal=True)

    @staticmethod
    def standalone_eternal_command(cwd, env, options):
        """Keep the Eternal launcher available in the Python-only package."""
        agent, permissions, reasoning = (options[key] for key in ("agent", "permissions", "reasoning"))
        uid = os.geteuid()
        if options["confined"]:
            permissions = "read-only"
        mode = "samuel" if permissions != "yolo" else "exodus" if uid == 0 else "genesis"
        if mode == "samuel":
            agent = "codex"
        access = {
            "read-only": ["--sandbox", "read-only", "--ask-for-approval", "never"],
            "workspace-write": ["--sandbox", "workspace-write", "--ask-for-approval", "on-request"],
            "yolo": ["--dangerously-bypass-approvals-and-sandbox"],
        }
        if permissions not in access:
            raise ValueError("Invalid backend permissions.")
        if reasoning not in ("low", "medium", "high", "maximum"):
            raise ValueError("Invalid backend reasoning.")
        if not agent.strip():
            raise ValueError("Enter a backend agent executable.")
        if agent == "claude" and mode == "exodus":
            raise ValueError("Claude Code requires a non-root account for YOLO. Choose Codex for Exodus.")
        name = {"codex": env["YHWH_CODEX"], "claude": env["YHWH_CLAUDE"]}.get(agent, agent)
        search = os.pathsep.join(str(cwd / entry) for entry in env["PATH"].split(os.pathsep))
        executable = shutil.which(str(cwd / name) if os.path.dirname(name) else name, path=search)
        if not executable:
            raise ValueError(f"Install the Eternal backend {name} on PATH or set Backend agent to its executable path.")
        instruction_file = runtime_root() / "etc/chat/AGENTS.md"
        mode_file = instruction_file.with_name(mode + ".md")
        session = {"mode": mode, "uid": uid, "agent": agent, "permissions": permissions, "reasoning": reasoning}
        if agent not in ("codex", "claude"):
            return {"file": executable, "args": [], "session": session, "env": {
                "YHWH_MODE": mode,
                "YHWH_BACKEND_PERMISSIONS": permissions, "YHWH_BACKEND_REASONING": reasoning,
                "YHWH_AGENT_INSTRUCTIONS": str(instruction_file),
                "YHWH_MODE_INSTRUCTIONS": str(mode_file),
            }}
        instructions = instruction_file.read_text(encoding="utf-8").rstrip() + "\n\n" + mode_file.read_text(encoding="utf-8")
        effort = "max" if reasoning == "maximum" else reasoning
        if agent == "claude":
            args = ["--append-system-prompt", instructions, "--effort", effort, "--permission-mode", "bypassPermissions",
                    "--settings", json.dumps({"sandbox": {"enabled": False}})]
        else:
            args = ["-c", "developer_instructions=" + json.dumps(instructions, ensure_ascii=False),
                    "-c", "model_reasoning_effort=" + json.dumps(effort), *access[permissions]]
        return {"file": executable, "args": args, "session": session}

    def saved_conversations(self):
        directory = self.browser.physical(self.browser.cwd)
        state = self.services.conversation(directory)
        text = "\n\n".join(f'## {item["role"].capitalize()}\n{item["content"]}'
                            for item in state.get("messages", []))
        if draft := state.get("draft"):
            text += f"\n\n## Draft\n{draft}"
        self.show("Saved conversations", text or "No archived messages in this directory. Open Eternal for a live session.")

    def workflow(self, name):
        if not self.config.library.command:
            raise FileNotFoundError("Install the yhwh command or set YHWH_COMMAND.")
        self.tty_command([self.config.library.command, name], pause=True)

    def run_shell(self, source):
        if "terminal" in self.tab.programs:
            raise ValueError("Close the Terminal program before sending a command to its shell.")
        self.show_terminal()
        if self.shell and self.shell.exited:
            self.close_shell()
            self.focus("terminal")
        if not self.shell:
            self.add_shell(self.browser.cwd)
        if not self.shell.hooked:
            self.tty_command([self.shell.command, "-c", source], pause=True)
            return
        self.shell.run_command(source)

    def initial_prompt(self, starter=""):
        world = self.browser.tree.world
        bridge = self.config.yhwh.bridge
        if not bridge or not self.editor_keys:
            raise ValueError("The Initial needs the YHWH JavaScript runtime.")
        if isinstance(world, World):
            raise ValueError("Open the Initial from an ordinary host or folder tab.")

        def invoke(source=None):
            request = {"home": str(Path.home()), "cwd": str(self.browser.cwd), "root": str(self.shell_root) if self.shell_root != Path("/") else None,
                       "anchor": str(self.tab.anchor), "commands": [command for command in self.key_actions() if command not in ("initial", "chat")]}
            if source is not None:
                request["source"] = source
            return call(bridge, "initial", data=json.dumps(request).encode())

        def execute(source):
            if not source.strip():
                return
            if source.strip() == "unix-basics":
                self.unix_basics()
                return
            result = invoke(source)
            self.browser.refresh()
            for event in result.get("events", []):
                action, value = event["action"], event.get("value")
                if action == "navigate":
                    self.browser.navigate(Path(value))
                elif action == "open":
                    self.open(Path(value))
                elif action == "view":
                    if value["kind"] == "live":
                        self.open_selected_tab(Path(value["path"]))
                    else:
                        self.initial_output(value)
                elif action == "anchor":
                    self.set_anchor(Path(value))
                elif action == "root":
                    self.browser.change_world(FolderRoot(Path(value)) if value else None)
                elif action == "reload-shell":
                    self.run_shell("cwat --reload")
                elif action == "move":
                    source, target = map(Path, value)
                    self.file_moved(source, target, source)
                elif action == "command":
                    self.attempt(self.key_actions()[value])
            if error := result.get("error"):
                raise ValueError(error)
            self.initial_output(result["output"])

        catalog = invoke()["catalog"]
        hints = {item["name"]: item["kind"] + " · " + item["label"] for item in catalog}
        if self.config.yhwh.values.get("initial_hints", "true") == "true":
            hints = {"unix-basics": "Learn paths, shell startup and pipes", **hints}
        self.ask("Initial", execute, starter, choices=list(hints), hints=hints)

    def initial_output(self, output):
        if "entries" in output:
            entries = output["entries"]
            self.show("Initial · Files", "\n".join(entry["path"] for entry in entries),
                      links={entry["path"]: Path(entry["path"]) for entry in entries})
        elif text := output.get("text"):
            self.show("Initial · Output", text)

    def complete_command_path(self, argument, *, directories_only):
        if argument in {"~", "@"}:
            yield Completion("/", display=argument + "/")
            return
        parent, _, prefix = argument.rpartition("/")
        try:
            directory = self.shell_path(parent + "/" if "/" in argument else ".")
            world = self.browser.tree.world
            entries = world.entries(directory) if world and directory.is_relative_to(world.root) else directory.iterdir()
            for entry in sorted(entries, key=lambda path: path.name):
                name = entry.name
                if not name.startswith(prefix) or not name.isprintable():
                    continue
                if name.startswith(".") and not (prefix.startswith(".") or self.browser.tree.hidden):
                    continue
                is_dir = self.browser.physical(directory / name).is_dir()
                if is_dir:
                    name += "/"
                elif directories_only or name != name.rstrip():
                    continue
                yield Completion(name, start_position=-len(prefix), display=name)
        except (OSError, RuntimeError, ValueError):
            return

    def command_line(self, *, editor=False):
        def make_directory(argument):
            self.browser.write_path(Path(os.path.abspath(self.browser.cwd / argument))).mkdir()
            self.browser.refresh()

        def set_option(argument):
            key, value = argument.split("=", 1)
            self.config.yhwh.save(self.browser.cwd, key.strip(), value.strip())
            self.refresh()

        def print_anchor():
            self.message = f"@ · {label(self.tab.anchor.name or '/')}"

        commands = {
            "help": self.show_help, "keys": self.show_help, "dict": self.dictionary_help,
            "commands": self.palette, "settings": self.settings,
            "eternal": self.eternal_terminal, "chat": self.eternal_terminal, "terminal": self.show_terminal,
            "record": self.toggle_screen_recording,
            "/name": partial(self.add_name, "skill"), "/place": partial(self.add_name, "place"),
            "q": self.quit, "quit": self.quit, "demo": self.pixel_demos, "add name": self.add_name,
            "cd": lambda: self.browser.navigate(self.shell_path("~")), "cwat": print_anchor,
            "@-set": lambda: self.set_anchor(self.browser.cwd), "chroot": self.open_folder_root,
        }
        ignore_arguments = {"--prefix": self.prefix_menu, "initial": self.initial_prompt,
                            "add-name": self.add_name, "places": self.places_menu}
        def program(argument):
            self.start_program(argument) if argument else self.program_prompt()

        arguments = {"nsh": self.nsh_guide, "run": program, "exec": program, "play": self.play_command}
        paths = {"cd": (self.browser.navigate, True), "cwat": (self.set_anchor, True),
                 "@-set": (self.set_anchor, True), "chroot": (self.open_folder_root, True),
                 "open": (self.open, False)}

        if editor:
            def save_and_close():
                self.save(after=self.close_document)

            def exit_editor():
                save_and_close() if self.tab.dirty else self.close_document()

            commands.update({"w": self.save, "write": self.save, "q": self.close_document,
                             "quit": self.close_document, "wq": save_and_close, "x": exit_editor,
                             "e": self.reload_document, "edit": self.reload_document})
            paths.update({"e": paths["open"], "edit": paths["open"]})

        def run(line):
            source = command_source(line)
            typed = source.strip()
            command, _, argument = typed.partition(" ")
            if typed in commands:
                commands[typed]()
            elif command in ignore_arguments:
                ignore_arguments[command]()
            elif command in arguments:
                arguments[command](argument)
            elif command == "chroot" and argument == "--leave":
                self.leave_world()
            elif command in paths and argument:
                paths[command][0](self.shell_path(argument))
            elif command == "mkdir" and argument:
                make_directory(argument)
            elif command == "set" and "=" in argument:
                set_option(argument)
            elif command.startswith("!"):
                self.run_shell(source.lstrip()[1:])
            elif command:
                if editor:
                    self.message = f"Unknown command: {command}. Use :help for keys."
                else:
                    self.run_shell(source)

        def complete_argument(command, argument):
            if command == "chroot" and argument.startswith("-") and "--leave".startswith(argument):
                yield Completion("--leave", start_position=-len(argument))
            if command in paths:
                yield from self.complete_command_path(argument, directories_only=paths[command][1])

        argument_commands = arguments.keys() | paths.keys() | {"mkdir", "set"}
        names = commands.keys() | ignore_arguments.keys() | argument_commands | {"!"}
        self.ask(":" if editor else "Command (help for keys)", run,
                 completer=CommandCompleter(names, argument_commands, complete_argument))

    def key_actions(self):
        aliases = {
            "help": self.show_help,
            "shortcut-guide": self.keyboard_help, "slash-commands": self.slash_commands,
            "nsh-guide": self.nsh_guide,
            "dictionary-help": self.dictionary_help,
            "palette": self.palette, "settings": self.settings, "refresh": self.refresh,
            "initial": self.initial_prompt, "language": self.choose_language,
            "add-name": self.add_name, "places": self.places_menu, "eternal": self.eternal_terminal,
            "chat": self.eternal_terminal,
            "save": self.save, "save-as": partial(self.save, as_new=True), "view-mode": self.view_mode,
            "markdown-source": self.markdown_source, "follow-editor-link": self.follow_cursor_link,
            "markdown-link": lambda: self.edit_with_shared_editor("ctrl/k") if self.tab.language == "markdown" and not self.reading else None,
            "new-tab": self.new_tab, "close-tab": self.close_document, "reopen-tab": self.reopen_tab,
            "open-file": self.quick_open,
            "new-file": self.new_document, "open-directory": self.browser.location,
            "home": self.go_home,
            "focus-editor": partial(self.focus, "editor"), "focus-files": partial(self.focus, "files"),
            "focus-terminal": partial(self.focus, "terminal"), "toggle-terminal": self.toggle_terminal,
            "cycle-terminal": self.cycle_terminal,
            "toggle-maximized-terminal": self.toggle_maximized_terminal, "toggle-focus-area": self.toggle_focus_area,
            "expand-files": partial(self.maximize, "files"), "expand-terminal": partial(self.maximize, "terminal"),
            "toggle-navigation": self.toggle_navigation,
            "toggle-files": self.toggle_files, "toggle-hidden": self.browser.toggle_hidden,
            "location": self.browser.location, "clear-terminal": self.clear_terminal,
            "parent": lambda: self.browser.navigate(self.browser.cwd.parent),
            "back": self.back, "forward": partial(self.browser.step_history, 1),
            "previous-tab": lambda: self.switch_tab(self.tab_index - 1),
            "next-tab": lambda: self.switch_tab(self.tab_index + 1),
            "move-tab-left": partial(self.move_tab, -1), "move-tab-right": partial(self.move_tab, 1),
            "files-select-all": self.browser.select_all,
            "files-view-icons": partial(self.browser.set_view, "icons"),
            "files-view-list": partial(self.browser.set_view, "list"),
            "files-rename": self.browser.rename, "files-trash": self.browser.trash,
            "files-copy": partial(self.browser.copy, cut=False), "files-cut": partial(self.browser.copy, cut=True),
            "files-paste": self.browser.paste, "hotkeys": self.hotkeys,
            "terminal-copy": partial(self.terminal_clipboard, False), "terminal-paste": partial(self.terminal_clipboard, True),
        }
        for index in range(1, 10):
            aliases[f"tab-{index}"] = partial(self.focus_tab, index)
        for direction in DIRECTIONS:
            aliases[f"focus-{direction}"] = partial(self.direction, direction)
            aliases[f"move-{direction}"] = partial(self.move_within_pane, direction)
            aliases[f"resize-{direction}"] = partial(self.resize, direction)
        for name, (_, _, direction, incremental) in PANEL_KEYS.items():
            aliases[name.replace("_", "-")] = partial(self.move_split, direction, incremental)
        for action in VIDEO_ACTIONS:
            aliases[action] = partial(self.video_action, action)
        return {**{name.replace("_", "-"): run for name, _, run, _ in self.commands if name}, **aliases}

    def go_home(self):
        self.browser.navigate(Path.home())

    def back(self):
        if self.reading and self.layout.current_control is self.reader.control:
            self.close_reader()
        else:
            self.browser.step_history(-1)

    captured_combo = staticmethod(capture)

    def trigger_key(self, event, handler, title, *, command="", origin="default", combo=None):
        if combo is None:
            keys = tuple(getattr(press.key, "value", press.key) for press in event.key_sequence)
            combo = COMPAT_ALIASES.get(keys[0]) if len(keys) == 1 else None
            combo = combo or capture(keys)
        if combo:
            context = "video" if self.layout.current_control is self.video_control else self.pane
            self.key_history.append((combo, title, command, context, origin, time()))
        return self.attempt(handler)

    def keyboard_help(self):
        self.pick("Keyboard help", {
            "Shortcut guide": self.show_help,
            "Configure keys": self.hotkeys,
            "Help rebinding recently triggered key combos": self.recent_keys,
        })

    def recent_keys(self):
        choices = {}
        seen = set()
        for combo, title, command, context, origin, _ in reversed(self.key_history):
            if command in {"help", "shortcut-guide", "recent-keys"} or (context, combo) in seen:
                continue
            seen.add((context, combo))
            where = "Main" if context == "editor" else context.capitalize()
            name = f"{combo_label(combo)} · {title} ({where}, {origin})"
            choices[name] = partial(self.edit_captured_binding, combo, command or None, context)
            if len(choices) == 12:
                break
        if choices:
            self.pick("Rebind recently triggered keys", choices, back=self.keyboard_help)
        else:
            self.message = "No shortcuts have run yet."

    def hotkeys(self):
        self.mail_use("hotkeys")
        names = {LEGACY_ACTIONS.get(name, name.replace("_", "-")): title for name, title, _, _ in self.commands if name}
        choices = {"Capture a key combination": self.capture_binding}
        for action in sorted(self.key_actions(), key=lambda key: names.get(key, key).casefold()):
            title = names.get(action, action.replace("-", " ").capitalize())
            keys = self.key_labels(action)
            label = f"{title} · {', '.join(keys)}" if keys else title
            choices[label] = partial(self.capture_binding, action)
        self.pick("Hotkeys · search a command or key", choices)

    def capture_binding(self, action=None, context=""):
        self.ask("Press a keyboard combination (Esc cancels)", lambda _: None)
        self.capturing_key = (action, context)

    def edit_captured_binding(self, combo, preferred=None, context=""):
        filename = Path.home() / ".bshrc"
        source = filename.read_text() if filename.is_file() else ""
        expected = home_key_bindings(source, filename).get(combo)
        prior = self.config.yhwh.keys().get(combo)
        default = self.default_key_title(combo)
        description = (prior.command or prior.kind) if prior else (default or "Choose an action")

        def save(action, when=context):
            save_home_key(filename, combo, action, expected, DEFAULTS / "bshrc", when=when)
            self.refresh()
            self.message = f"Saved {combo.replace('/', '+')} in ~/.bshrc."

        actions = {}
        if preferred and preferred in self.key_actions():
            actions[f"Assign {preferred} to another combination"] = partial(self.capture_binding, preferred, context)
            actions[f"Bind {preferred}"] = partial(save, preferred)
        actions.update({"Disable combination": partial(save, "off"),
                        "Use inherited binding": partial(save, None),
                        "Capture another combination": self.capture_binding})
        actions.update({f"Bind {action}": partial(save, action, "video" if action.startswith("video-") else context)
                        for action in sorted(self.key_actions())})
        self.pick(f"{combo_label(combo)} · {description}", actions)

    def default_key_title(self, combo):
        if self.tab.video and combo in VIDEO_BINDINGS:
            return VIDEO_BINDINGS[combo][0]
        stroke = self.prefix_key(combo)
        for name, (title, default, _, _) in PANEL_KEYS.items():
            if (self.config.yhwh.values.get("key_" + name) or default) == combo:
                return title
        for action, title, _, _ in [*self.commands,
                                    ("font_smaller", "Smaller Linux console font", None, True),
                                    ("font_larger", "Larger Linux console font", None, True)]:
            if action and any(tuple(keys.split()) == stroke for keys in self.config["keys"].get(action, ())):
                return title
        return None

    def list_key_files(self):
        keys = self.config.yhwh.keys()
        lines = [f"{binding.name}\t{binding.kind}\t{binding.command}\t{binding.path}"
                 for _, binding in sorted(keys.items())]
        self.show("YHWH keyboard files", "\n".join(lines) or "No prefix key files found.")

    def run_key_file(self, binding):
        context = [("cwd", self.browser.cwd), ("file", self.tab.document.path or "")]
        context.extend(("selected", self.browser.physical(path)) for path in self.browser.selection())
        data = ("\n".join(f"{key}\t{val}" for key, val in context) + "\n").encode(errors="surrogateescape")
        env = {**self.config.yhwh.environment, "YHWH_KEY": binding.name, "YHWH_PREFIX": str(binding.prefix),
               "YHWH_TAB": self.tab.identifier, "YHWH_INTERFACE": "tty", "YHWH_TTY_SOCKET": self.open_socket,
               "YHWH_TAB_ANCHOR": str(self.anchor_file(self.tab)),
               **{f"YHWH_{key.upper()}": str(value) for key, value in context}}
        cwd = self.browser.physical(self.browser.cwd)
        bridge = self.config.yhwh.bridge
        args = [*bridge, "key:run", binding.path] if bridge else [binding.path]

        async def run():
            child = None
            try:
                child = await asyncio.create_subprocess_exec(*args, cwd=cwd, env=env,
                             stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE)
                out, errors = await asyncio.wait_for(child.communicate(data), 32 if bridge else 30)
                if bridge and child.returncode == 0:
                    result = json.loads(out)
                    text, code = result["stdout"] + result["stderr"], result["code"]
                else:
                    text, code = (out + errors).decode(errors="replace"), child.returncode
                if text or code:
                    self.show(f"Key command · {binding.name}", text.rstrip() + (f"\nExit {code}" if code else ""))
            except (OSError, ValueError, TimeoutError) as error:
                self.message = str(error) or f"{binding.name} timed out"
            finally:
                if child and child.returncode is None:
                    child.kill()
                    await child.wait()
                get_app().invalidate()

        get_app().create_background_task(run())

    prefix_key = staticmethod(stroke)

    def workspace_commands(self):
        return [
            ("help", "Help & keys", self.show_help, True),
            (None, "NSH guide", self.nsh_guide, True),
            (None, "Dictionary scopes", self.dictionary_help, True),
            ("run_program", "Run in this pane", self.program_prompt, True),
            (None, "Edit in Vim", self.edit_in_vim, True),
            (None, "Video · how to play", self.video_help, True),
            (None, "Play videos or images", self.media_prompt, True),
            ("toggle_screen_recording", "Toggle screen recording", self.toggle_screen_recording, True),
            (None, "Pixel demos · desktop and colors", self.pixel_demos, True),
            ("quick_open", "Quick open file", self.quick_open, False),
            ("new", "New document", self.new_document, False),
            (None, "New app tab", self.new_tab, True),
            (None, "Reopen closed tab", self.reopen_tab, True),
            (None, "Files: Icon view", partial(self.browser.set_view, "icons"), False),
            (None, "Files: List view", partial(self.browser.set_view, "list"), False),
            ("save", "Save document", self.save, False),
            ("save_as", "Save document as", lambda: self.save(as_new=True), False),
            ("close", "Close document tab", self.close_document, False),
            ("find", "Find in document", self.find, False),
            (None, "Editor keys (Vim, Plain, Emacs, Nano)", self.editor_modes, False),
            ("undo", "Undo", lambda: self.tab.editor.buffer.undo(), False),
            ("redo", "Redo", lambda: self.tab.editor.buffer.redo(), False),
            ("toggle_tree", "Toggle files", self.toggle_files, True),
            ("toggle_terminal", "Toggle terminal", self.toggle_terminal, True),
            ("toggle_maximized_terminal", "Toggle maximized terminal", self.toggle_maximized_terminal, True),
            ("toggle_focus_area", "Expand or restore focus area", self.toggle_focus_area, True),
            ("maximize", "Maximize or restore focused pane", self.maximize, True),
            ("cycle_maximize", "Cycle maximized panes", self.cycle_maximize, True),
            ("maximize_files", "Maximize or restore files", lambda: self.maximize("files"), False),
            ("focus_files", "Focus files", lambda: self.focus("files"), True),
            ("focus_editor", "Focus document", lambda: self.focus("editor"), True),
            ("focus_terminal", "Focus terminal", lambda: self.focus("terminal"), True),
            (None, "Terminal · shell", self.show_terminal, True),
            (None, "cvnt · Covenant · Open a root shell", lambda: self.tty_command(self.yhwh_command("cvnt")), True),
            ("focus_next", "Focus next pane", self.cycle_focus, True),
            ("focus_previous", "Focus previous pane", partial(self.cycle_focus, -1), True),
            ("new_shell", "New shell tab", self.new_shell, True),
            ("close_shell", "Close program or shell tab", self.close_pane_session, True),
            ("previous_tab", "Previous tab", lambda: self.step_tab(-1), True),
            ("next_tab", "Next tab", lambda: self.step_tab(1), True),
            ("app_next", "Next document tab", lambda: self.switch_tab(self.tab_index + 1), True),
            ("app_previous", "Previous document tab", lambda: self.switch_tab(self.tab_index - 1), True),
            ("clear_terminal", "Clear visible terminal or enter location", self.clear_terminal, True),
            ("location", "Go to path", self.browser.location, False),
            ("reload", "Refresh files and configuration", self.refresh, True),
            ("new_file", "Create file", lambda: self.browser.create(directory=False), False),
            ("new_directory", "Create folder", lambda: self.browser.create(directory=True), False),
            (None, "Shell directory actions", self.directory_actions, False),
            (None, "Add name", self.add_name, False),
            (None, "Places", self.places_menu, False),
            (None, "--prefix · bin lib etc", self.prefix_menu, True),
            (None, "Manage ~/.bshrc", self.manage_bshrc, True),
            *([(None, "Initial · commands and pipelines", self.initial_prompt, True)] if self.editor_keys else []),
            ("rename", "Rename selected file", self.browser.rename, False),
            ("trash", "Move selected file to Trash", self.browser.trash, False),
            ("toggle_hidden", "Toggle hidden files", self.browser.toggle_hidden, False),
            ("settings", "Settings", self.settings, True),
            ("preview", "Toggle source / reading", self.preview, False),
            (None, "Syntax highlighting", self.choose_language, False),
            ("follow_link", "Follow link", self.follow_link, False),
            ("inbox", "Inbox · letters from YHWH", self.inbox, True),
            (None, "Toggle developer mode", self.toggle_developer_mode, True),
            (None, "Need Some Help? · God / Man", self.help_worlds, True),
            (None, "Leave world", self.leave_world, True),
            (None, "Books · Sinai", partial(self.books, "Sinai"), True),
            (None, "Books · Horeb", partial(self.books, "Horeb"), True),
            (None, "Fan mail", self.fan_mail, True),
            (None, "Offerings", self.offerings, True),
            (None, "YHWH-ness · levels and upgrades", self.levels, True),
            (None, "Play YHWH song", self.play_mode_song, True),
            (None, "YHWH songs", self.song_links, True),
            (None, "Piece offering · compose email", self.piece_offering, True),
            (None, "Seed funding", self.seed_funding, True),
            (None, "Eternal", self.eternal_terminal, True),
            (None, "Slash commands", self.slash_commands, True),
            (None, "Saved conversations", self.saved_conversations, True),
            (None, "Browse We The Nameless", self.verses, True),
            (None, "About YHWH", self.about, True),
            (None, "Our team", partial(self.authored, "Our team", "teamBody"), True),
            (None, "Roadmap", partial(self.authored, "Roadmap", "roadmapBody"), True),
            (None, "Edit character copy", lambda: self.open(self.config.library.data("default/words.json")), True),
            (None, "Open current file externally", lambda: self.external(self.tab.document.path or
                     self.browser.physical(self.browser.selected or self.browser.cwd)), True),
            (None, "Edit YHWH rc", self.edit_rc, True),
            ("hotkeys", "Hotkeys", self.hotkeys, True),
            ("recent_keys", "Help rebinding recently triggered key combos", self.recent_keys, True),
            (None, "YHWH keyboard files", self.list_key_files, True),
            (None, "Reload document from disk", self.reload_document, False),
            ("quit", "Quit Shaddai", self.quit, True),
            *[(None, f"Workflow · yhwh {name}", partial(self.workflow, name), True)
              for name in ("begin", "review", "run", "add", "commit")],
        ]

    def find(self):
        self.mail_use("search")
        self.focus("editor")
        start_search(self.reader.control if self.reading else self.tab.editor.control)

    def effective_keys(self, context, bindings):
        prefix = self.config.yhwh
        pane = "editor" if context == "markdown" else context
        effective = {combo: resolved for combo, binding in bindings.items()
                     if (resolved := binding.for_context(pane))}
        if context == "video":
            candidates = (prefix.dispatch or {}).get("video", effective.values())
            return [binding for binding in candidates
                    if binding.name not in VIDEO_BINDINGS or binding.when == "video"
                    or binding.path.name == ".bshrc" or (binding.kind != "panel"
                    and not binding.path.is_relative_to(runtime_root() / "etc/keys")
                    and not binding.path.is_relative_to(DEFAULTS / "keys"))]
        if prefix.dispatch is not None and context in prefix.dispatch:
            return prefix.dispatch[context]
        if (context == "markdown" and (binding := effective.get("ctrl/b")) and not binding.when
                and binding.command in ("toggle-terminal", "cycle-terminal")):
            del effective["ctrl/b"]
        if context == "terminal":
            effective = {combo: binding for combo, binding in effective.items()
                         if binding.command_for(pane) not in MOVE_ACTIONS
                         and (binding.path.name == ".bshrc" or binding.when
                              or binding.command_for(pane) not in {"location", "back", "forward", "view-mode", "markdown-source"})}
        elif context == "editor":
            effective = {combo: binding for combo, binding in effective.items() if binding.command != "markdown-link"}
        for key, spec in PANELS.items():
            custom = prefix.values.get("key_" + key)
            combo = custom or spec["key"]
            if combo == "off":
                continue
            binding = effective.get(combo)
            if not binding or (custom and binding.path.name != ".bshrc"):
                effective[combo] = KeyFile(combo, Path(), Path(), 0, "panel", action=key.replace("_", "-"))
        return list(effective.values())

    def workspace_keys(self):
        keys = KeyBindings()
        answering = Condition(lambda: self.answer_action is not None)
        terminal = Condition(lambda: self.layout.current_control is self.terminal)
        program = Condition(lambda: self.layout.current_control is self.program_controls[self.pane])
        eternal = program & Condition(lambda: self.pane == "terminal" and self.tab.terminal_mode == "eternal")
        eternal_start = eternal & Condition(lambda: self.pane_program("terminal").at_prompt_start)
        in_pty = terminal | program
        helping = Condition(lambda: self.help_return is not None)
        video = Condition(lambda: self.layout.current_control is self.video_control)
        capturing = Condition(lambda: self.capturing_key)
        inbox_prompt = answering & Condition(lambda: self.answer_back is not None)
        browsing = Condition(lambda: self.layout.current_control is self.browser.control)
        reading = Condition(lambda: self.reading and self.layout.current_control is self.reader.control)
        editing = Condition(lambda: self.layout.current_control is self.tab.editor.control)
        markdown = Condition(lambda: self.tab.language == "markdown")
        emacs = editing & Condition(lambda: self.config.preferred_editor == "emacs")
        nano = editing & Condition(lambda: self.config.preferred_editor == "nano")
        vim = editing & Condition(lambda: self.config.preferred_editor == "vim")
        vim_normal = vim & vi_navigation_mode

        @keys.add("escape", filter=Condition(lambda: self.tab_drag is not None and not self.tab_drag.cancelled), eager=True)
        def cancel_tab_drag(event):
            self.tab_drag.cancelled = True
            self.tab_drag.target_gap = None

        @keys.add("escape", filter=answering & ~capturing, eager=~inbox_prompt)
        def cancel(event):
            self.finish_answer()

        @keys.add("escape", filter=helping)
        @keys.add("q", filter=helping)
        @keys.add("?", filter=helping)
        def help_back(event):
            self.close_help()

        @keys.add("j", filter=helping)
        @keys.add("k", filter=helping)
        def scroll_help(event):
            if event.data == "j":
                self.help_page.buffer.cursor_down()
            else:
                self.help_page.buffer.cursor_up()

        @keys.add("home", filter=helping)
        def start_help(event):
            self.help_page.buffer.cursor_position = 0

        @keys.add("end", filter=helping)
        def end_help(event):
            self.help_page.buffer.cursor_position = len(self.help_page.text)

        @keys.add(":", filter=helping)
        def commands_from_help(event):
            self.close_help()
            self.command_line()

        @keys.add("escape", filter=~answering & reading)
        @keys.add("q", filter=~answering & reading)
        def close_reader(event):
            self.close_reader()

        @keys.add("enter", filter=~answering & reading & Condition(
            lambda: self.reader_fold and self.reader.document.cursor_position_row == self.reader_fold_row
        ))
        def toggle_reader_fold(event):
            self.toggle_reader_fold()

        @keys.add("escape", filter=~answering & ~helping & ~in_pty & ~reading & ~vim & Condition(lambda: self.zoom is not None))
        def restore(event):
            self.zoom = None

        def scroll(event):
            if shell := self.pane_program(self.pane) if program() else self.shell:
                shell.scroll(event.key_sequence[-1].key == Keys.ShiftPageUp)

        def send(event):
            self.quoted = False
            if shell := self.pane_program(self.pane) if program() else self.shell:
                key = event.key_sequence[-1].key
                if shell.program and shell.exited and key in ("q", Keys.ControlM):
                    self.close_program()
                elif not shell.program and shell.exited and key == Keys.ControlM:
                    self.close_shell()
                    self.new_shell()
                else:
                    shell.send_keys(event.key_sequence)

        # Explicit key bindings also beat Prompt Toolkit's built-in editing bindings.
        skip = {Keys.Any, Keys.Vt100MouseEvent, Keys.WindowsMouseEvent, Keys.CPRResponse,
                Keys.Ignore, Keys.ScrollUp, Keys.ScrollDown}
        single_keys = [Keys.Any, *(key for key in Keys if key not in skip)]
        def capture(event):
            stroke = tuple(getattr(press.key, "value", press.key) for press in event.key_sequence)
            preferred, context = self.capturing_key
            self.finish_answer()
            if stroke == ("escape",):
                return
            if combo := self.captured_combo(stroke):
                self.attempt(self.edit_captured_binding, combo, preferred, context)
            else:
                self.message = "This terminal did not deliver a bindable combination."

        for key in single_keys:
            keys.add(key, filter=capturing)(capture)
            keys.add("escape", key, filter=capturing)(capture)
        for key in single_keys:
            keys.add(key, filter=in_pty)(send)
        keys.add("escape", Keys.Any, filter=in_pty)(send)
        keys.add("s-pageup", filter=in_pty & ~eternal & ~Condition(lambda: self.quoted))(scroll)
        keys.add("s-pagedown", filter=in_pty & ~eternal & ~Condition(lambda: self.quoted))(scroll)
        keys.add(Keys.Any, filter=in_pty & Condition(lambda: self.quoted), eager=True)(send)
        for key in single_keys[1:]:
            keys.add(key, filter=in_pty & Condition(lambda: self.quoted), eager=True)(send)

        prefix_keys = self.config.yhwh.keys()
        contexts = {"files": browsing, "editor": editing & ~markdown, "markdown": editing & markdown,
                    "document": reading | helping, "terminal": terminal | program, "video": video}
        effective = {context: self.effective_keys(context, prefix_keys) for context in contexts}
        self.shared_hints = {}
        for context, bindings in effective.items():
            for binding in bindings:
                if stroke(binding.name) and (command := binding.command_for(context)):
                    self.shared_hints.setdefault(command, []).append(combo_label(binding.name))
        reserved = {}
        for context, active in contexts.items():
            for combo in {binding.name for binding in effective[context]} | ({"ctrl/b"} if context == "markdown" else set()):
                if combination := stroke(combo):
                    reserved[combination] = reserved.get(combination, Condition(lambda: False)) | active

        # Unbound modified bytes are terminal events and should never become text.
        for symbol in EXTENDED.values():
            keys.add(symbol, filter=~in_pty & ~capturing)(lambda event: None)
        keys.add(*stroke("ctrl/h"), filter=editing)(lambda event: event.current_buffer.delete_before_cursor())

        def default_key(combination, active, handler, title="", command=""):
            active &= ~reserved.get(tuple(combination), Condition(lambda: False))
            if title:
                def invoke(event):
                    self.trigger_key(event, partial(handler, event), title, command=command)
            else:
                invoke = handler
            keys.add(*combination, filter=active & ~eternal)(invoke)

        def bind(action, handler, available_in_shell=False, title=None):
            active = ~Condition(lambda: self.quoted)
            if action != "quit":
                active &= ~answering
            if action not in {"help", "quit", "shell_palette"}:
                active &= ~helping
            if not available_in_shell:
                active &= ~terminal
            if not action.startswith("focus_") and action not in {
                "help", "hotkeys", "quit", "shell_palette", "run_program", "close_shell", "maximize", "terminal_quote",
            }:
                active &= ~program
            for key in self.config["keys"].get(action, ()):
                invoke = handler
                if key in {"c-b", "c-d", "c-f", "c-n", "c-p", "c-w", "c-y", "c-o", "c-r", "c-e"}:
                    key_active = active & ~emacs
                else:
                    key_active = active
                if key == "c-r":
                    key_active &= ~vim
                if action in {"focus_next", "focus_previous"} and key in {"tab", "c-i", "s-tab"}:
                    key_active &= browsing
                    invoke = lambda event: self.cycle_focus(1 if action == "focus_next" else -1, reveal=False)
                if action in {"rename", "trash", "toggle_hidden"}:
                    key_active &= browsing
                if action == "settings" and key == "f2":
                    key_active &= ~browsing
                combo = {"c-tab": "ctrl/tab", "s-c-tab": "ctrl/shift/tab"}.get(key) or COMPAT_ALIASES.get(key)
                combination = stroke(combo) if combo else tuple(key.split())
                if combination:
                    command = LEGACY_ACTIONS.get(action, action.replace("_", "-"))
                    default_key(combination, key_active, invoke, title or command.replace("-", " ").capitalize(), command)

        for action, title, run, in_shell in self.commands:
            if action:
                bind(action, lambda event, run=run: self.attempt(run), in_shell, title)
        for direction in DIRECTIONS:
            bind(f"focus_{direction}", lambda event, direction=direction: self.direction(direction), True)
            bind(f"resize_{direction}", lambda event, direction=direction: self.resize(direction), True)
        bind("palette", lambda event: self.palette(), False)
        bind("shell_palette", lambda event: self.palette(), True)
        bind("terminal_quote", lambda event: setattr(self, "quoted", in_pty()), True)
        file_focus = browsing & ~answering & ~helping
        for combo, command, handler, label in (
            ("alt/left", "back", partial(self.browser.step_history, -1), "Back"),
            ("alt/right", "forward", partial(self.browser.step_history, 1), "Forward"),
            ("alt/up", "parent", lambda: self.browser.navigate(self.browser.cwd.parent), "Parent directory"),
        ):
            if combination := stroke(combo):
                default_key(combination, file_focus, lambda event, run=handler: run(), label, command)
        default_key(("escape", "home"), file_focus, lambda event: self.go_home(), "Home", "home")
        for key, action in (("c-c", partial(self.browser.copy, cut=False)), ("c-x", partial(self.browser.copy, cut=True)),
                            ("c-v", self.browser.paste)):
            command = {"c-c": "files-copy", "c-x": "files-cut", "c-v": "files-paste"}[key]
            default_key((key,), file_focus, lambda event, action=action: action(), command.replace("-", " "), command)

        @keys.add("c-r", filter=vim_normal, save_before=lambda event: False)
        def vim_redo(event):
            event.current_buffer.redo()

        for group, combos in self.editor_keys.items():
            for combo in combos:
                if combination := stroke(combo):
                    active = editing & ~answering & ~helping
                    if combo in ("ctrl/b", "ctrl/k"):
                        active &= ~emacs
                    if group == "markdown":
                        active &= markdown
                    keys.add(*combination, filter=active)(
                        lambda event, combo=combo: self.trigger_key(event, partial(self.edit_with_shared_editor, combo),
                                                                   "Edit document", combo=combo))
        for key, step in (("font_smaller", -1), ("font_larger", 1)):
            bind(key, lambda event, step=step: self.attempt(self.fonts.step, step, self.config["fonts"]), True)
        actions = self.key_actions()
        for combo, (action, _) in VIDEO_BINDINGS.items():
            if combination := stroke(combo):
                default_key(combination, video & ~answering & ~helping, lambda event, action=action: self.video_action(action),
                            action.removeprefix("video-").replace("-", " ").capitalize(), action)
        navigation = TAB_ACTIONS | {"focus-" + item for item in (*DIRECTIONS, *PANES, "next", "previous")} | {"maximize"}
        eternal_commands = navigation | {"help", "shortcut-guide", "slash-commands", "hotkeys", "toggle-screen-recording",
                                        "toggle-files", "toggle-maximized-terminal", "toggle-focus-area"}
        pty_commands = eternal_commands | {"quit", "palette"}
        emacs_keys = {"ctrl/b", "ctrl/d", "ctrl/e", "ctrl/f", "ctrl/h", "ctrl/n", "ctrl/o", "ctrl/p",
                      "ctrl/r", "ctrl/w", "ctrl/x", "ctrl/y"}
        for context, bindings in effective.items():
            for binding in bindings:
                combination = stroke(binding.name)
                if not combination:
                    continue
                command = binding.command_for("editor" if context == "markdown" else context)
                if command.startswith("video-") and context != "video":
                    continue
                active = contexts[context] & ~answering & ~Condition(lambda: self.quoted)
                if binding.kind == "disabled":
                    keys.add(*combination, filter=active & ~in_pty)(lambda event: None)
                    continue
                handler = actions.get(command)
                if binding.kind == "exec":
                    handler = partial(self.run_key_file, binding)
                elif not handler:
                    message = (f"{command} is unavailable in Shaddai." if command else
                               f"{binding.path} needs a graphical JavaScript host or an executable key file.")
                    handler = partial(setattr, self, "message", message)
                panel = binding.kind == "panel" or command == "cycle-terminal"
                if not panel and command not in eternal_commands and binding.path.name != ".bshrc":
                    active &= ~eternal
                if command not in ("help", "quit", "toggle-screen-recording") and command not in MOVE_ACTIONS:
                    active &= ~helping
                if not panel and command not in pty_commands and binding.path.name != ".bshrc":
                    active &= ~program
                if binding.path.name != ".bshrc" and binding.name in emacs_keys:
                    active &= ~emacs
                if command in MOVE_ACTIONS and binding.path.name != ".bshrc":
                    active &= ~emacs
                if binding.name == "shift/slash" and context in {"editor", "markdown", "terminal"}:
                    if context != "terminal" or command not in eternal_commands:
                        continue
                    active &= eternal_start
                built_in = binding.path.is_relative_to(runtime_root() / "etc/keys") or binding.path.is_relative_to(DEFAULTS / "keys")
                if built_in and binding.name == "ctrl/r":
                    active &= ~vim_normal
                origin = "default" if built_in or panel else "custom"
                title = command.replace("-", " ").capitalize() or binding.path.name
                def invoke(event, handler=handler, title=title, command=command, binding=binding, origin=origin):
                    if command == "toggle-screen-recording":
                        previous, self.last_record_key = self.last_record_key, monotonic()
                        if event.is_repeat and self.last_record_key - previous < 0.5:
                            return
                    self.trigger_key(event, handler, title, command=command, combo=binding.name, origin=origin)
                keys.add(*combination, filter=active)(invoke)
                if command == "toggle-screen-recording" and context == "document":
                    keys.add(*combination, filter=answering & ~capturing)(invoke)
                for alias, combo in COMPAT_ALIASES.items():
                    if combo == binding.name:
                        keys.add(alias, filter=active)(invoke)

        initial_prompt = answering & ~capturing & Condition(lambda: self.question == "Initial")
        colon_prompt = answering & ~capturing & Condition(lambda: isinstance(self.answer.buffer.completer, CommandCompleter))
        choosing = answering & ~capturing & Condition(lambda: self.answer.buffer.completer is not None)

        @keys.add("s-tab", filter=colon_prompt)
        def previous_completion(event):
            buffer = event.current_buffer
            if buffer.complete_state:
                buffer.complete_previous()
            else:
                buffer.start_completion(select_last=True)

        def back_from_prompt(event):
            back = self.answer_back
            self.finish_answer()
            self.attempt(back)
        for binding in effective["document"]:
            if not (combination := stroke(binding.name)):
                continue
            command = binding.command_for("document")
            if command in TAB_ACTIONS:
                keys.add(*combination, filter=initial_prompt)(lambda event, command=command: self.attempt(actions[command]))
            elif command == "back":
                keys.add(*combination, filter=inbox_prompt & ~capturing)(back_from_prompt)
            elif command in ("move-up", "move-down"):
                select = self.answer.buffer.complete_previous if command == "move-up" else self.answer.buffer.complete_next
                keys.add(*combination, filter=choosing)(lambda event, select=select: select())

        # Preserve the workspace controls while the backend owns its input.
        keys.add("escape", "w", filter=eternal)(lambda event: self.trigger_key(event, self.close_program, "Close program", command="close-shell"))
        keys.add("escape", "p", filter=eternal)(lambda event: self.trigger_key(event, self.palette, "Commands", command="palette"))
        keys.add("/", filter=eternal_start & ~answering & ~Condition(lambda: self.quoted))(
            lambda event: self.trigger_key(event, partial(self.slash_commands, from_prompt=True), "Slash commands",
                                           command="slash-commands"))
        keys.add("f10", filter=eternal)(lambda event: self.trigger_key(event, self.quit, "Quit Shaddai", command="quit"))

        def cut_line(event):
            buffer = self.tab.editor.buffer
            document = buffer.document
            buffer.cursor_position += document.get_start_of_line_position()
            count = len(document.current_line) + int(document.cursor_position_row < document.line_count - 1)
            if count:
                data = buffer.delete(count=count)
                if event.is_repeat:
                    data = event.app.clipboard.get_data().text + data
                event.app.clipboard.set_data(ClipboardData(data))

        nano_actions = {
            ("c-o",): self.save, ("c-x",): self.close_document, ("c-w",): self.find,
            ("c-g",): lambda: self.show("Nano keys", "Ctrl+O Write Out   Ctrl+W Where Is   Ctrl+X Close\n"
                                      "Ctrl+K Cut line   Ctrl+U Paste   Alt+U Undo   Alt+E Redo"),
            ("escape", "u"): lambda: self.tab.editor.buffer.undo(),
            ("escape", "e"): lambda: self.tab.editor.buffer.redo(),
        }
        for combination, handler in nano_actions.items():
            keys.add(*combination, filter=nano)(lambda event, handler=handler: self.attempt(handler))
        keys.add("c-k", filter=nano)(cut_line)

        typing = ~vim | Condition(lambda: get_app().vi_state.input_mode == InputMode.INSERT)

        @keys.add("tab", filter=editing & typing)
        def indent(event):
            buffer = event.current_buffer
            if self.tab.language in ("markdown", "makefile"):
                buffer.insert_text("\t")
                return
            size = self.config["editor"]["tab_size"]
            width = get_cwidth(buffer.document.current_line_before_cursor.expandtabs(size))
            buffer.insert_text(" " * (size - width % size))

        @keys.add("c-u", filter=nano)
        def paste(event):
            self.tab.editor.buffer.insert_text(event.app.clipboard.get_data().text)

        @keys.add("c-x", "c-s", filter=emacs)
        def emacs_save(event):
            self.attempt(self.save)

        @keys.add(":", filter=vim_normal)
        def vim_command(event):
            self.command_line(editor=True)

        return keys
