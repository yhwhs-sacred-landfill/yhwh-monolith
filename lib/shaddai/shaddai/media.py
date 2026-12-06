"""Identify local media and provide mpv playback in the host terminal."""

import asyncio
from contextlib import nullcontext, suppress
import json
import mimetypes
import os
from pathlib import Path
import shutil
import signal
import subprocess
import sys
from tempfile import TemporaryDirectory

from .config import DEFAULTS
from .terminal import Shell


IMAGE_SUFFIXES = {
    ".apng", ".avif", ".bmp", ".gif", ".heic", ".heif", ".ico", ".jpeg", ".jpg",
    ".jxl", ".png", ".svg", ".tif", ".tiff", ".webp",
}
VIDEO_SUFFIXES = {
    ".avi", ".flv", ".m2ts", ".m4v", ".mkv", ".mov", ".mp4", ".mpeg", ".mpg",
    ".mxf", ".ogv", ".vob", ".webm", ".wmv",
}
MEDIA_SUFFIXES = IMAGE_SUFFIXES | VIDEO_SUFFIXES
VIDEO_RATES = (0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4)


def video_keys():
    keys = {
        "space": ("video-toggle-playback", ["cycle", "pause"]),
        "m": ("video-toggle-mute", ["cycle", "mute"]),
        "f": ("video-toggle-fullscreen", None),
        "q": ("video-close", None),
        "escape": ("video-exit-fullscreen", None),
        "bracketleft": ("video-speed-down", None),
        "bracketright": ("video-speed-up", None),
        "backspace": ("video-speed-reset", ["set", "speed", 1]),
        "n": ("video-next", ["playlist-next", "weak"]),
        "p": ("video-previous", ["playlist-prev", "weak"]),
    }
    for modifiers, seconds in (("", 10), ("shift/", 3), ("alt/", 10), ("ctrl/", 60), ("ctrl/alt/", 300)):
        keys[modifiers + "left"] = (f"video-seek-backward-{seconds}", ["seek", -seconds, "relative+exact"])
        keys[modifiers + "right"] = (f"video-seek-forward-{seconds}", ["seek", seconds, "relative+exact"])
    for modifiers in ("", "ctrl/"):
        keys[modifiers + "up"] = ("video-volume-up", ["add", "volume", 5])
        keys[modifiers + "down"] = ("video-volume-down", ["add", "volume", -5])
    for fallback, combo in zip(("h", "l", "j", "k", "shift/h", "shift/l"),
                                ("shift/left", "shift/right", "alt/left", "alt/right", "ctrl/left", "ctrl/right")):
        keys[fallback] = keys[combo]
    return keys


VIDEO_BINDINGS = video_keys()
VIDEO_ACTIONS = dict(VIDEO_BINDINGS.values())


def media_kind(path, *, inspect_contents=False):
    if inspect_contents:
        # Try the system's file signatures when a file fails to open as text.
        try:
            result = subprocess.run(["file", "-bL", "--mime-type", "--", path],
                                    capture_output=True, text=True, timeout=2)
        except (OSError, subprocess.TimeoutExpired):
            return None
        mime = result.stdout.strip() if not result.returncode else ""
    else:
        suffix = path.suffix.lower()
        if suffix in IMAGE_SUFFIXES:
            return "image"
        if suffix in VIDEO_SUFFIXES:
            return "video"
        mime = mimetypes.guess_type(path.name)[0] or ""
    kind = mime.partition("/")[0]
    return kind if kind in ("image", "video") else None


def media_list(paths):
    video = False
    for path in paths:
        if not path.is_file():
            raise FileNotFoundError(f"No regular media file at {path}")
        kind = media_kind(path) or media_kind(path, inspect_contents=True)
        if not kind:
            raise ValueError(f"Expected an image or video: {path}")
        video |= kind == "video"
    return video


def find_player(environment, profile):
    return (shutil.which("mpv", path=environment.get("PATH"))
            or shutil.which("mpv")
            or shutil.which("mpv", path=str(profile / "bin")))


def installer_command(profile):
    if sys.platform.startswith("linux"):
        for name, args in (
            ("apt-get", ["install"]),
            ("pacman", ["-S", "--needed"]),
            ("dnf", ["install"]),
            ("zypper", ["install"]),
            ("apk", ["add"]),
        ):
            if manager := shutil.which(name):
                command = [manager, *args, "mpv"]
                if os.geteuid() == 0:
                    return command
                if elevate := shutil.which("sudo") or shutil.which("doas"):
                    return [elevate, *command]
                break
    elif sys.platform == "darwin" and (brew := shutil.which("brew")):
        return [brew, "install", "mpv"]

    if nix := shutil.which("nix"):
        profile.parent.mkdir(parents=True, exist_ok=True)
        return [nix, "--extra-experimental-features", "nix-command flakes",
                "profile", "install", "--profile", str(profile), "nixpkgs#mpv"]
    raise FileNotFoundError("Install mpv with terminal video output. No usable package manager was found.")


async def terminal_process(command, **options):
    process = await asyncio.create_subprocess_exec(*command, **options)
    try:
        return await process.wait()
    finally:
        if process.returncode is None:
            with suppress(ProcessLookupError):
                process.terminate()
            try:
                await asyncio.wait_for(process.wait(), 2)
            except TimeoutError:
                with suppress(ProcessLookupError):
                    process.kill()
                await process.wait()


async def install_player(environment, profile):
    command = installer_command(profile)
    print("Installing mpv for terminal video playback…", flush=True)
    status = await terminal_process(command)
    if status in (-signal.SIGINT, 130):
        raise OSError("mpv installation cancelled.")
    if status:
        raise OSError(f"Could not install mpv (installer exited {status}).")
    if program := find_player(environment, profile):
        return program
    raise FileNotFoundError("mpv installation finished, but Shaddai could not find the player.")


def player_command(program, paths, environment, bindings, *, console=False, address=None, embedded=False, stream_start=None):
    terminal = environment.get("TERM", "")
    kitty = terminal in ("xterm-kitty", "xterm-ghostty")
    true_color = kitty or environment.get("COLORTERM", "").lower() in ("truecolor", "24bit")
    outputs = "kitty,tct" if kitty else "tct"
    if console:
        outputs = "drm,tct"
    return [
        program, "--no-config", "--no-load-scripts", "--no-autoload-files",
        *(["--ytdl=yes", "--vid=no", "--ytdl-format=bestaudio/best", f"--start={stream_start}"]
          if stream_start is not None else ["--no-ytdl"]),
        # Building mpv's graphical context menu probes audio devices during playback startup.
        "--script-opts=select-populate_menu_data=no",
        f"--vo={outputs}",
        f"--vo-tct-256={'yes' if terminal == 'linux' or not true_color else 'no'}",
        "--msg-level=all=error", "--osc=no", "--term-osd=no", "--osd-level=0",
        *(["--input-terminal=no", "--input-default-bindings=no", "--keep-open=yes", "--volume-max=100"] if embedded
          else ["--input-terminal=yes", f"--input-conf={bindings}"]),
        "--image-display-duration=inf",
        *([f"--input-ipc-server={address}"] if address else []),
        "--", *map(str, paths),
    ]


class EmbeddedVideo:
    properties = ("pause", "time-pos", "duration", "volume", "mute", "speed")

    def __init__(self, program, paths, environment, directory, ended, *, stream_start=None, title=None):
        self.socket = TemporaryDirectory(prefix="shaddai-video-")
        self.address = str(Path(self.socket.name) / "mpv.sock")
        environment = {**environment, "TERM": "xterm-256color", "COLORTERM": os.environ.get("COLORTERM", "")}
        environment.pop("DISPLAY", None)
        environment.pop("WAYLAND_DISPLAY", None)
        argv = player_command(program, paths, environment, None, address=self.address, embedded=True, stream_start=stream_start)
        self.title = title
        self.shell = Shell(0, program, directory, 0, environment=environment, argv=argv,
                           program="Video", on_exit=ended)
        self.state = {}
        self.pending = []
        self.writer = self.task = None
        self.visible = True

    def fit(self, columns, rows, app):
        self.shell.fit(columns, rows, app.invalidate)
        if self.shell.fd is not None and self.task is None:
            self.task = app.create_background_task(self.observe(app))

    def send(self, command):
        if self.writer:
            self.writer.write(json.dumps({"command": command}).encode() + b"\n")
        elif not self.shell.exited:
            self.pending.append(command)

    def set_visible(self, visible):
        if self.visible and not visible:
            self.send(["set", "pause", True])
        self.visible = visible

    async def observe(self, app):
        try:
            while not self.shell.exited:
                try:
                    reader, self.writer = await asyncio.open_unix_connection(self.address)
                    break
                except (FileNotFoundError, ConnectionRefusedError):
                    await asyncio.sleep(0.05)
            else:
                return
            for index, name in enumerate(self.properties):
                self.send(["observe_property", index, name])
            for command in self.pending:
                self.send(command)
            self.pending.clear()
            await self.writer.drain()
            while line := await reader.readline():
                event = json.loads(line)
                if event.get("event") == "property-change":
                    self.state[event["name"]] = event.get("data")
                    app.invalidate()
        except (OSError, ValueError):
            pass
        finally:
            if self.writer:
                self.writer.close()
                self.writer = None

    def close(self):
        if self.task:
            self.task.cancel()
        self.shell.close()
        self.socket.cleanup()


class Playback:
    def __init__(self, paths, *, video):
        self.paths = list(paths)
        self.video = video
        self.address = None
        self.finished = False
        self.append_lock = asyncio.Lock()

    async def run(self, environment, prefix, *, console=False, remote=False):
        environment = {**environment,
                       "TERM": "linux" if console else os.environ.get("TERM", ""),
                       "COLORTERM": os.environ.get("COLORTERM", "")}
        for key in ("DISPLAY", "WAYLAND_DISPLAY"):
            environment.pop(key, None)
        try:
            profile = prefix / "var/mpv-profile"
            program = find_player(environment, profile)
            if not program:
                if not self.video:
                    raise FileNotFoundError("Install mpv with terminal video output to view images and videos.")
                program = await install_player(environment, profile)

            bindings = prefix / "etc/mpv-input.conf"
            if not bindings.is_file():
                bindings = DEFAULTS / "mpv-input.conf"
            with TemporaryDirectory(prefix="shaddai-mpv-") if remote else nullcontext() as directory:
                self.address = str(Path(directory) / "mpv.sock") if directory else None
                command = player_command(program, self.paths, environment, bindings,
                                         console=console, address=self.address)
                status = await terminal_process(command, env=environment)
            if status not in (0, -signal.SIGINT, 130):
                name = self.paths[0].name if len(self.paths) == 1 else "the playlist"
                raise OSError(f"Could not play {name} (mpv exited {status}).")
        finally:
            self.finished = True
            self.address = None

    async def append(self, paths, *, video):
        async with self.append_lock, asyncio.timeout(3):
            if self.finished:
                raise OSError("The player exited before it could add to the playlist.")
            # Requests can arrive while the host is still installing mpv.
            if self.address is None:
                self.paths.extend(paths)
                self.video |= video
                return
            address = self.address
            while self.address == address:
                try:
                    reader, writer = await asyncio.open_unix_connection(address)
                    break
                except (FileNotFoundError, ConnectionRefusedError):
                    await asyncio.sleep(0.05)
            else:
                raise OSError("The player exited before it could add to the playlist.")
            try:
                for index, path in enumerate(paths, 1):
                    message = {"command": ["loadfile", str(path), "append-play"], "request_id": index}
                    writer.write(json.dumps(message).encode() + b"\n")
                    await writer.drain()
                    while data := await reader.readline():
                        result = json.loads(data)
                        if result.get("request_id") == index:
                            if result.get("error") != "success":
                                raise OSError(f"mpv could not add {path.name}: {result.get('error')}")
                            break
                    else:
                        raise OSError("The player exited before it could add to the playlist.")
            finally:
                writer.close()
