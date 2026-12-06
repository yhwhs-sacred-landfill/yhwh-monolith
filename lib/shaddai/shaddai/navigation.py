"""The local YHWH_TTY_SOCKET protocol for navigation and display handoff."""

import asyncio
import json
import os
from pathlib import Path
import socket
import sys
from tempfile import TemporaryDirectory


LIMIT = 1024 * 1024


def send_path(address, path, tab):
    send_request(address, {"path": str(path), "tab": tab})


def send_playlist(address, paths, tab):
    send_request(address, {"paths": [str(path) for path in paths], "tab": tab})


def send_request(address, message):
    request = json.dumps(message).encode() + b"\n"
    if len(request) > LIMIT:
        raise ValueError("Playlist is too large for one open request. Pass paths in smaller batches.")
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as stream:
        stream.settimeout(5)
        stream.connect(address)
        stream.sendall(request)
        with stream.makefile("rb") as response:
            data = response.readline(LIMIT)
    if not data:
        raise OSError("Workspace closed the open request.")
    result = json.loads(data)
    if error := result.get("error"):
        raise OSError(error)


def exec_on_console(argv):
    """Keep the display lease open for as long as the exec'd program lives."""
    address = os.environ.get("YHWH_TTY_SOCKET")
    if not address:
        os.execvp(argv[0], argv)
    message = {"console": True, "tab": os.environ.get("YHWH_TAB")}
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as stream:
        stream.settimeout(8)
        stream.connect(address)
        stream.sendall(json.dumps(message).encode() + b"\n")
        with stream.makefile("rb") as response:
            data = response.readline(LIMIT)
        if not data:
            raise OSError("Workspace closed the console request.")
        if error := json.loads(data).get("error"):
            raise OSError(error)
        stream.settimeout(None)
        stream.set_inheritable(True)
        os.execvp(argv[0], argv)


async def serve_paths(run, open_path, play_paths, console=None):
    def absolute_path(value):
        if not isinstance(value, str):
            raise ValueError("Expected a path in the open request.")
        path = Path(value)
        if not path.is_absolute():
            raise ValueError("The open request needs an absolute path.")
        return path

    async def request(reader, writer):
        try:
            try:
                data = await asyncio.wait_for(reader.readline(), 5)
                message = json.loads(data)
                if not isinstance(message, dict):
                    raise ValueError("Expected a path in the open request.")
                if message.get("console") is True and console:
                    async with console(message.get("tab")):
                        writer.write(b"{}\n")
                        await asyncio.wait_for(writer.drain(), 5)
                        await reader.read(1)
                    return
                if "paths" in message:
                    paths = message["paths"]
                    if not isinstance(paths, list) or not paths:
                        raise ValueError("Expected one or more media paths.")
                    await play_paths([absolute_path(path) for path in paths], message.get("tab"))
                else:
                    open_path(absolute_path(message.get("path")), message.get("tab"))
                result = {}
            except (ValueError, OSError, TimeoutError) as error:
                result = {"error": str(error) or "The open request timed out."}
            writer.write(json.dumps(result).encode() + b"\n")
            await asyncio.wait_for(writer.drain(), 5)
        except (ConnectionError, TimeoutError):
            pass
        finally:
            writer.close()

    with TemporaryDirectory(prefix="shaddai-") as directory:
        address = str(Path(directory) / "open.sock")
        try:
            server = await asyncio.start_unix_server(request, address, limit=LIMIT - 1)
        except OSError as error:
            print(f"shaddai: shell navigation unavailable ({error})", file=sys.stderr)
            await run("")
            return
        async with server:
            await run(address)
