"""Start the workspace from the checkout or the installed command."""

import argparse
import asyncio
from contextlib import contextmanager
from hashlib import sha256
import os
from pathlib import Path
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory

from . import __version__
from .config import Config
from .fonts import ConsoleFonts
from .media import Playback, media_list
from .navigation import exec_on_console, send_path, send_playlist
from .yhwh import Prefixes


def rebuild_native():
    source = Path(__file__).resolve().parents[1]
    if os.environ.get("SHADDAI_REBUILD") == "0" or not (source.parents[1] / ".git").exists():
        return
    cache = Path(os.environ.get("XDG_CACHE_HOME") or Path.home() / ".cache")
    checkout = sha256(os.fsencode(source)).hexdigest()[:16]
    install = cache / "yhwh" / "shaddai" / checkout
    install.mkdir(mode=0o700, parents=True, exist_ok=True)
    # Each launch gets a fresh build. Replace complete binaries atomically,
    # since another console can still have the previous library mapped.
    try:
        subprocess.run(["make", "-sB", "-C", source, "legacy-build"], check=True)
    except subprocess.CalledProcessError as error:
        raise RuntimeError(f"native build exited with status {error.returncode}") from error
    artifacts = ["shaddai-console"]
    if sys.platform == "linux":
        artifacts.append("shaddai-pixels.so")
    with TemporaryDirectory(prefix=".build-", dir=install) as staging:
        for name in artifacts:
            shutil.copy2(source / "build" / name, Path(staging) / name)
        for artifact in Path(staging).iterdir():
            artifact.replace(install / artifact.name)
    os.environ["SHADDAI_NATIVE_DIR"] = str(install)
    os.environ["PATH"] = os.pathsep.join(filter(None, [str(install), os.environ.get("PATH")]))


@contextmanager
def playback_input():
    if not sys.stdout.isatty():
        raise OSError("Playback needs a terminal on stdout.")
    if sys.stdin.isatty():
        yield
        return

    # xargs normally gives its child /dev/null. Read playback keys from the console instead.
    with open("/dev/tty", "rb", buffering=0) as tty:
        fd = sys.stdin.fileno()
        saved = os.dup(fd)
        try:
            os.dup2(tty.fileno(), fd)
            yield
        finally:
            os.dup2(saved, fd)
            os.close(saved)


def main(argv: list[str] | None = None) -> int:
    if argv is None:
        argv = sys.argv[1:]
    if argv == ["--help"] and os.environ.get("YHWH_INTROSPECTION") == "1":
        print("yhwh-tty — Shaddai, the terminal workspace")
        return 0
    if argv[:2] == ["console", "--"]:
        if len(argv) == 2:
            sys.exit("shaddai: console needs a command after --.")
        try:
            exec_on_console(argv[2:])
        except (OSError, ValueError) as error:
            sys.exit(f"shaddai: {error}")

    if argv[:1] == ["play"]:
        argv = ["--play", *argv[1:]]
    parser = argparse.ArgumentParser(
        prog="shaddai", description="A terminal workspace for files, editing, shells, and media.", allow_abbrev=False,
        epilog="Try shaddai play -- FILE FILE ... for a playlist. In the workspace, F1 opens Help and F10 quits.",
    )
    parser.add_argument("paths", nargs="*", type=Path, metavar="PATH", help="workspace path or media files for play")
    parser.add_argument("--play", action="store_true", help="play the given images or videos as a playlist")
    parser.add_argument("--text", action="store_true", help="use the text workspace on a Linux console")
    parser.add_argument("--smooth", action="store_true", help="use antialiased Linux console fonts through FbTerm")
    parser.add_argument("--font-size", metavar="PIXELS", type=int, help="FbTerm font size (default 16)")
    parser.add_argument("--launcher", action="store_true", help="start in the configured default directory")
    parser.add_argument("--prefix", type=Path, help="directory for configuration and state")
    parser.add_argument("--doctor", action="store_true", help="check startup without opening the workspace")
    parser.add_argument("--version", action="version", version=f"Shaddai {__version__}")
    args = parser.parse_intermixed_args(argv)
    if args.play and not args.paths:
        parser.error("play needs at least one image or video")
    if not args.play and len(args.paths) > 1:
        parser.error("give one workspace path or use shaddai play for multiple files")
    if args.font_size is not None and (not args.smooth or args.font_size < 1):
        parser.error("--font-size needs --smooth and a positive size")

    try:
        paths = [path.expanduser().absolute() for path in args.paths]
        path = paths[0] if paths else Path.cwd()
        warning = ""
        if args.launcher and not paths:
            value = Prefixes(Path("/"), global_only=True).values.get("default_directory", "")
            path = Path.home() / Path(value).expanduser()
            if not path.is_dir():
                warning = f"Default directory is unavailable: {path}"
                path = Path.home()
        path = path.expanduser().absolute()
        directory = path.is_dir()
        if not directory and not path.is_file():
            parser.error(f"expected a directory or regular file: {path}")
        root = path if directory else path.parent
        address = os.environ.get("YHWH_TTY_SOCKET")
        tab = os.environ.get("YHWH_TAB")
        if args.smooth and not args.doctor:
            if not ConsoleFonts().console:
                raise OSError("Run shaddai --smooth from a numbered Linux console such as /dev/tty2.")
            if not (fbterm := shutil.which("fbterm")):
                raise FileNotFoundError("Install FbTerm to use shaddai --smooth.")
            child = [sys.executable, "-B", "-P", "-m", "shaddai"]
            if args.prefix is not None:
                child.append(f"--prefix={args.prefix}")
            if args.launcher:
                child.append("--launcher")
            if args.play:
                child.append("--play")
            child.extend(["--", *map(str, paths)])
            os.execv(fbterm, [fbterm, "--font-names=monospace", f"--font-size={args.font_size or 16}", "--", *child])
        if args.play:
            video = media_list(paths)
            if address and not args.doctor and args.prefix is None:
                send_playlist(address, paths, tab)
                return 0
            if not args.doctor:
                rebuild_native()
                config = Config(root, args.prefix)
                with playback_input():
                    asyncio.run(Playback(paths, video=video).run(config.yhwh.environment, config.prefix,
                                                                console=ConsoleFonts().console))
                return 0
        if address and not args.doctor and args.prefix is None:
            send_path(address, path, tab)
            return 0

        rebuild_native()
        from .workspace import Workspace

        workspace = Workspace(root, Config(root, args.prefix), file=None if directory else path)
        if warning:
            workspace.message = warning
    except ModuleNotFoundError as error:
        if error.name not in ("prompt_toolkit", "pyte", "pygments"):
            raise
        parser.exit(1, f"shaddai: {error.name} is missing from {sys.executable}\n")
    except (OSError, ValueError, RuntimeError) as error:
        parser.exit(1, f"shaddai: {error}\n")
    except KeyboardInterrupt:
        return 130

    if args.doctor:
        print(f"Shaddai {__version__}: workspace ready ({root})")
        return 0
    if not (sys.stdin.isatty() and sys.stdout.isatty()):
        parser.exit(1, "shaddai: an interactive terminal is required. Use --doctor to check startup.\n")
    workspace.run(graphics=not args.text)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
