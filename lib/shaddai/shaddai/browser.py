"""The file sidebar and its expanded folder and preview columns."""

from functools import partial
import copy
import os
from pathlib import Path
import stat
import subprocess

from prompt_toolkit.data_structures import Point
from prompt_toolkit.application import get_app
from prompt_toolkit.key_binding import KeyBindings
from prompt_toolkit.layout.controls import FormattedTextControl
from prompt_toolkit.mouse_events import MouseButton, MouseEventType, MouseModifier
from prompt_toolkit.utils import get_cwidth

from .files import Document, FileTree, copy_path, move_path
from .media import MEDIA_SUFFIXES, media_kind


def label(text):
    return "".join(char if char.isprintable() else ascii(char)[1:-1] for char in str(text))


def clickable(action):
    def handle(event):
        if (get_app().current_buffer.name != "shaddai-prompt" and event.event_type == MouseEventType.MOUSE_UP
                and event.button in {MouseButton.LEFT, MouseButton.NONE}):
            action()
        else:
            return NotImplemented
    return handle


class Browser:
    def __init__(self, root, config, workspace):
        self.root, self.workspace = root, workspace
        self.tree = FileTree(root, config["hidden"], config["ignore"])
        self.tree.refresh()
        self.history = [root]
        self.visit = 0
        self.ordinary_history = None
        self.clipboard = None
        self.last_click = None
        self.preview_cache = None
        self.columns = 1
        self.control = FormattedTextControl(
            self.rows, focusable=True, show_cursor=False, key_bindings=self.keys(),
            get_cursor_position=self.cursor,
        )

    @property
    def cwd(self):
        return self.tree.root

    @property
    def selected(self):
        return self.tree.current[0] if self.tree.current else None

    def selection(self):
        return [path for path, _, _ in self.tree.rows if path in self.tree.chosen] or ([self.selected] if self.selected else [])

    def select_all(self):
        self.tree.chosen = {path for path, _, _ in self.tree.rows if path is not None}
        self.last_click = None
        self.workspace.message = f"{len(self.tree.chosen)} selected"

    def set_view(self, view):
        self.tree.view = view
        self.workspace.message = "Icon view" if view == "icons" else "List view"

    def physical(self, path):
        return self.tree.physical(path)

    def write_path(self, path):
        return self.physical(path.parent) / path.name

    def change_world(self, world):
        saved = self.snapshot()
        if world:
            if self.ordinary_history is None:
                self.ordinary_history = self.history, self.visit, self.cwd
            self.history, self.visit, target = [world.root], 0, world.root
        elif self.ordinary_history:
            self.history, self.visit, target = self.ordinary_history
            self.ordinary_history = None
        else:
            return
        self.tree.world = world
        if not self.navigate(target, record=False, force=True):
            self.restore(saved)
            self.tree.world = saved[-1]
            return False
        return True

    def snapshot(self, *, clone=False):
        return (copy.deepcopy(self.tree) if clone else self.tree,
                self.history.copy() if clone else self.history, self.visit, self.ordinary_history, self.tree.world)

    def restore(self, view):
        self.tree, self.history, self.visit, self.ordinary_history, self.tree.world = view
        self.preview_cache = self.last_click = None

    def refresh(self):
        self.tree.refresh()
        self.preview_cache = None
        self.workspace.message = next(iter(self.tree.errors), "")

    def navigate(self, directory, *, record=True, force=False, from_shell=False):
        directory = Path(os.path.abspath(directory))
        if self.tree.world:
            directory = self.tree.world.directory(directory)
        try:
            if directory == self.cwd and not force:
                return True
            with os.scandir(self.physical(directory)):
                pass
            self.workspace.refresh_config(directory)
        except (OSError, ValueError) as error:
            self.workspace.message = label(error)
            return False

        previous = self.cwd
        self.tree.root = directory
        self.tree.expanded.clear()
        self.tree.chosen.clear()
        self.tree.rows.clear()
        self.tree.query = ""
        self.last_click = None
        self.refresh()
        if previous.parent == directory:
            self.tree.reveal(previous)
        if record:
            self.history[self.visit + 1:] = [directory]
            self.visit = len(self.history) - 1
            self.workspace.attempt(self.workspace.services.walk, "navigate")
        if not from_shell:
            self.workspace.sync_shell_directory()
        return True

    def step_history(self, step):
        index = self.visit + step
        if 0 <= index < len(self.history) and self.navigate(self.history[index], record=False):
            self.visit = index

    def location(self):
        def go(text):
            if text.strip():
                path = self.workspace.shell_path(text)
                if self.physical(path).is_dir():
                    self.navigate(path)
                else:
                    self.workspace.open(path)
        self.workspace.ask("Go to path", go, self.workspace.location_path())

    def filter(self):
        self.last_click = None
        def update(query):
            self.tree.query = query.strip()
            self.refresh()
        self.workspace.ask("Filter files", update, self.tree.query, on_change=update)

    def toggle_hidden(self):
        self.workspace.config.yhwh.save(self.cwd, "show_hidden", str(not self.tree.hidden).lower())
        self.workspace.refresh()

    def open(self):
        self.last_click = None
        if len(self.tree.chosen) > 1:
            for path in self.selection():
                self.workspace.open_selected_tab(path)
            return
        if self.tree.current:
            path, _, directory = self.tree.current
            if directory:
                self.navigate(self.cwd.parent if path is None else path)
            else:
                self.workspace.open(path)

    def expand(self):
        self.last_click = None
        if self.tree.current:
            path, _, directory = self.tree.current
            if directory and path is not None and not self.physical(path).is_symlink():
                self.tree.expanded.symmetric_difference_update({path})
                self.refresh()

    def left(self):
        if self.selected in self.tree.expanded:
            self.expand()
        else:
            self.navigate(self.cwd.parent)

    def select(self, index, *, extend=False):
        self.last_click = None
        if not extend:
            self.tree.chosen.clear()
        self.tree.selected = max(0, min(index, len(self.tree.rows) - 1))

    def click(self, index, event):
        if self.workspace.answer_action is not None:
            return NotImplemented
        if event.event_type in (MouseEventType.SCROLL_UP, MouseEventType.SCROLL_DOWN):
            self.select(self.tree.selected + (-3 if event.event_type == MouseEventType.SCROLL_UP else 3))
            return
        if event.event_type != MouseEventType.MOUSE_UP:
            return NotImplemented
        previous = self.last_click
        first = self.tree.selected
        self.workspace.focus("files")
        self.select(index, extend=bool(event.modifiers))
        if not self.tree.current:
            return
        if event.button == MouseButton.RIGHT:
            self.menu()
            return
        if event.button == MouseButton.MIDDLE and self.selected:
            self.workspace.open_selected_tab(self.selected)
            return
        if MouseModifier.CONTROL in event.modifiers and self.selected:
            self.tree.chosen.symmetric_difference_update({self.selected})
            return
        if MouseModifier.SHIFT in event.modifiers:
            low, high = sorted((first, self.tree.selected))
            self.tree.chosen = {path for path, _, _ in self.tree.rows[low:high + 1] if path is not None}
            return
        if event.modifiers:
            return
        key = (self.cwd, self.selected)
        if not self.tree.current[2] or previous == key:
            self.open()
        else:
            if self.selected not in self.tree.expanded:
                self.expand()
            self.last_click = key

    def menu(self):
        if self.selected is None:
            return
        path = self.selected
        choices = {"Open": self.open, "Open in a new tab": partial(self.workspace.open_selected_tab, path),
                   "Rename or move": self.rename, "Copy": partial(self.copy, cut=False),
                   "Cut": partial(self.copy, cut=True), "Paste": self.paste, "Move to Trash": self.trash}
        if self.physical(path).is_dir():
            choices["Set @ to this folder"] = partial(self.workspace.set_anchor, path)
            choices["Open folder as /"] = partial(self.workspace.open_folder_root, path)
        self.workspace.pick(label(path.name), choices)

    def grid(self):
        width = self.workspace.file_width()
        self.columns = max(1, width // 19) if self.tree.view == "icons" else 1
        return self.columns, max(1, width // self.columns)

    def cursor(self):
        columns, cell = self.grid()
        row, column = divmod(self.tree.selected, columns)
        return Point(column * cell, row)

    def rows(self):
        fragments = []
        columns, cell = self.grid()
        expanded, collapsed = ("-", "+") if os.environ.get("TERM") == "linux" else ("▾", "▸")
        for index, (path, depth, directory) in enumerate(self.tree.rows):
            if index and index % columns == 0:
                fragments.append(("", "\n"))
            style = "class:selected" if index == self.tree.selected or path in self.tree.chosen else ""
            if not style and directory:
                style = "class:folder"
            elif not style and path and path.suffix.lower() in MEDIA_SUFFIXES:
                style = "class:media"
            if path is None:
                marker, name, detail = " ", "..", ""
            else:
                marker = (expanded if path in self.tree.expanded else collapsed) if directory else " "
                name = label(path.name) + ("@" if self.physical(path).is_symlink() else "")
                detail = "/" if directory else ""
            if self.tree.view == "icons":
                glyph = ("D" if directory else "F") if os.environ.get("TERM") == "linux" else ("▣" if directory else "▪")
                text = f" {glyph} {name}{detail}"
                if get_cwidth(text) > cell:
                    while get_cwidth(text) >= cell:
                        text = text[:-1]
                    text += "…"
                text += " " * (cell - get_cwidth(text))
            else:
                text = f" {'  ' * depth}{marker} {name}{detail} "
            fragments.append((style, text, partial(self.click, index)))
        if len(self.tree.rows) == 1:
            fragments.append(("class:muted", "\n  No matches" if self.tree.query else "\n  Empty folder"))
        return fragments

    def preview(self):
        path = self.selected
        if path is None:
            return [("class:muted", " Parent directory")]
        if self.preview_cache and self.preview_cache[0] == path:
            return self.preview_cache[1]

        fragments = [("class:heading", f" {label(path.name)}\n")]
        physical = self.physical(path)
        try:
            if physical.is_dir():
                children = self.tree.entries(path)
                fragments.append(("class:muted", f" {len(children)} items\n\n"))
                for child, directory in children[:80]:
                    suffix = "/" if directory else ""
                    fragments.append(("class:folder" if directory else "", f" {label(child.name)}{suffix}\n"))
            else:
                info = physical.stat()
                fragments.append(("class:muted", f" {info.st_size:,} bytes   {stat.filemode(info.st_mode)}\n\n"))
                if kind := media_kind(physical):
                    fragments.append(("class:muted", " Enter to view image" if kind == "image" else " Enter to play video"))
                else:
                    lines = Document.sample(physical).splitlines()[:80]
                    for line in lines:
                        style = "class:heading" if path.suffix.lower() in (".md", ".markdown") and line.startswith("#") else ""
                        fragments.append((style, f" {label(line.expandtabs(4))}\n"))
        except (OSError, ValueError) as error:
            fragments.append(("class:muted", f" {label(error)}"))
        self.preview_cache = path, fragments
        return fragments

    def keys(self):
        keys = KeyBindings()
        for strokes, title, action in self.shortcuts():
            for key in strokes.split():
                keys.add(key)(lambda event, action=action, title=title: self.workspace.trigger_key(event, action, title))
        return keys

    def shortcuts(self):
        return (
            ("up k", "Move selection up", lambda: self.select(self.tree.selected - self.columns)),
            ("down j", "Move selection down", lambda: self.select(self.tree.selected + self.columns)),
            ("right", "Move right or unfold folder", self.right),
            ("l enter", "Open file or enter folder", self.open),
            ("left", "Move left or fold folder", self.left_arrow),
            ("h", "Fold folder or go to parent", self.left),
            ("backspace", "Go to parent folder", lambda: self.navigate(self.cwd.parent)),
            ("space", "Expand or fold selected folder", self.expand),
            ("/", "Filter this folder", self.filter),
            (":", "Open the command line", self.workspace.command_line),
            ("e", "Edit the selected file in Vim", self.workspace.edit_in_vim),
            ("pageup", "Move up a page", lambda: self.select(self.tree.selected - 12)),
            ("pagedown", "Move down a page", lambda: self.select(self.tree.selected + 12)),
            ("home g", "First row", lambda: self.select(0)),
            ("end G", "Last row", lambda: self.select(len(self.tree.rows) - 1)),
            (".", "Show or hide hidden files", self.toggle_hidden),
            ("[", "Back in folder history", lambda: self.step_history(-1)),
            ("]", "Forward in folder history", lambda: self.step_history(1)),
            ("a", "Create file", lambda: self.create(directory=False)),
            ("A", "Create folder", lambda: self.create(directory=True)),
            ("r", "Rename selected file", self.rename),
            ("y", "Copy selected file", lambda: self.copy(cut=False)),
            ("x", "Cut selected file", lambda: self.copy(cut=True)),
            ("p", "Paste into current folder", self.paste),
            ("D", "Move selected file to Trash", self.trash),
            ("@", "Go to this tab's @ directory", lambda: self.navigate(self.workspace.tab.anchor)),
            ("q", "Quit Shaddai", self.workspace.quit),
        )

    def right(self):
        if self.tree.view == "icons":
            self.select(self.tree.selected + 1)
        elif self.selected not in self.tree.expanded:
            self.expand()

    def left_arrow(self):
        if self.tree.view == "icons":
            self.select(self.tree.selected - 1)
        else:
            self.left()

    def destination(self, name, directory):
        if name in ("", ".", "..") or Path(name).name != name:
            raise ValueError("Enter a single filename")
        path = directory / name
        if os.path.lexists(self.physical(path)):
            raise FileExistsError(f"Already exists: {path.name}")
        return path

    def create(self, *, directory):
        def create_at(name):
            path = self.destination(name, self.cwd)
            physical = self.write_path(path)
            if directory:
                physical.mkdir()
            else:
                physical.touch(exist_ok=False)
            self.refresh()
            self.tree.reveal(path)
            if not directory:
                self.workspace.open(path)
        self.workspace.ask("New folder" if directory else "New file", create_at)

    def rename(self):
        if source := self.selected:
            def rename_to(name):
                if name != source.name:
                    target = self.destination(name, source.parent)
                    physical = self.physical(source)
                    self.move(physical, physical.with_name(name), target)
            self.workspace.ask("Rename", rename_to, source.name)

    def copy(self, *, cut):
        if sources := self.selection():
            self.clipboard = [self.physical(source) for source in sources], cut
            item = label(sources[0].name) if len(sources) == 1 else f"{len(sources)} items"
            self.workspace.message = f"{'Cut' if cut else 'Copied'} {item}"

    def paste(self):
        if self.clipboard is None:
            self.workspace.message = "Copy or cut a file first"
            return
        sources, cut = self.clipboard
        failed, pending = [], []
        for source in sources:
            try:
                logical = self.destination(source.name, self.cwd)
                target = self.write_path(logical)
                if source.is_dir() and not source.is_symlink() and target.resolve().is_relative_to(source.resolve()):
                    raise ValueError("Choose a destination outside the source folder")
                if cut:
                    self.move(source, target, logical)
                else:
                    copy_path(source, target)
                    self.refresh()
                    self.tree.reveal(logical)
            except (OSError, ValueError) as error:
                pending.append(source)
                failed.append(label(error))
        if cut:
            self.clipboard = (pending, cut) if pending else None
        if failed:
            self.workspace.message = ", ".join(failed)

    def move(self, source, target, logical):
        physical = None if source.is_symlink() else source.resolve()
        move_path(source, target)
        self.workspace.file_moved(source, target, physical)
        self.refresh()
        self.tree.reveal(logical)

    def trash(self):
        if not (source := self.selected):
            return
        source = self.physical(source)
        if self.workspace.has_open_file(source):
            self.workspace.message = "Close the affected document tabs before moving this item to Trash"
            return

        def remove(answer):
            if answer.strip().lower() not in ("y", "yes"):
                return
            result = subprocess.run(["gio", "trash", "--", source], capture_output=True, text=True, timeout=10)
            if result.returncode:
                raise OSError(result.stderr.strip() or "Could not move item to Trash")
            self.refresh()
            self.workspace.message = f"Moved {label(source.name)} to Trash"

        self.workspace.ask(f"Move {label(source.name)} to Trash? [y/N]", remove)
