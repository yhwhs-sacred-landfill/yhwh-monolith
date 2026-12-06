"""GPM mouse events for the numbered Linux console."""

import asyncio
import fcntl
import os
import socket
import struct

from prompt_toolkit.mouse_events import MouseButton, MouseEvent, MouseEventType, MouseModifier


# Native Gpm_Connect and Gpm_Event (GPM 1.20). The daemon speaks local byte order.
CONNECT = struct.Struct("@HHHHii")
EVENT = struct.Struct("@BBHhhhhiiihh")
MOVE, DRAG, DOWN, UP = 1, 2, 4, 8
BUTTONS = [(4, MouseButton.LEFT), (2, MouseButton.MIDDLE), (1, MouseButton.RIGHT)]
MODIFIERS = [(1, MouseModifier.SHIFT), (4, MouseModifier.CONTROL), (8, MouseModifier.ALT)]


class ConsoleMouse:
    def __init__(self, app, device, enabled, project):
        self.app, self.enabled = app, enabled
        self.project = project
        self.number = int(device.removeprefix("/dev/tty"))
        self.loop = asyncio.get_running_loop()
        self.socket = None
        self.retry = None
        self.pending = bytearray()
        self.pointer = True

    def sync(self, enabled):
        if not enabled:
            self.close()
        elif self.socket is None and self.retry is None:
            self.start()

    def start(self):
        self.retry = None
        stream = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        try:
            stream.settimeout(0.2)
            stream.connect("/dev/gpmctl")
            stream.sendall(CONNECT.pack(MOVE | DRAG | DOWN | UP, 0, 0, 0xffff, os.getpid(), self.number))
            stream.setblocking(False)
        except OSError:
            stream.close()
            self.retry = self.loop.call_later(1, self.start)
            return
        self.socket = stream
        self.loop.add_reader(stream.fileno(), self.read)

    def close(self):
        if self.retry is not None:
            self.retry.cancel()
            self.retry = None
        if self.socket is not None:
            self.loop.remove_reader(self.socket.fileno())
            self.socket.close()
            self.socket = None
            self.pending.clear()

    def read(self):
        try:
            data = self.socket.recv(EVENT.size * 64)
        except BlockingIOError:
            return
        except OSError:
            data = b""
        if not data:
            self.close()
            self.retry = self.loop.call_later(1, self.start)
            return
        self.pending.extend(data)
        count = len(self.pending) // EVENT.size * EVENT.size
        events = self.pending[:count]
        del self.pending[:count]
        if self.enabled() and self.app.renderer.last_rendered_screen is not None:
            for event in EVENT.iter_unpack(events):
                self.dispatch(event)

    def dispatch(self, event):
        buttons, mods, vt, dx, dy, x, y, kind, _, _, _, wheel = event
        screen = self.app.renderer.last_rendered_screen
        if vt != self.number:
            return
        point, graphics = self.project(x, y, dx, dy)
        if not (0 <= point.x < self.app.output.get_size().columns and 0 <= point.y < screen.height):
            return
        if wheel:
            action = MouseEventType.SCROLL_UP if wheel > 0 else MouseEventType.SCROLL_DOWN
        elif kind & UP:
            action = MouseEventType.MOUSE_UP
        elif kind & DOWN:
            action = MouseEventType.MOUSE_DOWN
        else:
            action = MouseEventType.MOUSE_MOVE

        button = next((button for bit, button in BUTTONS if buttons & bit), MouseButton.NONE)
        modifiers = frozenset(modifier for bit, modifier in MODIFIERS if mods & bit)
        handler = self.app.renderer.mouse_handlers.mouse_handlers[point.y][point.x]
        if handler(MouseEvent(point, action, button, modifiers)) is not NotImplemented:
            self.app.invalidate()

        if self.pointer and not graphics:
            # TIOCLINUX / TIOCL_SETSEL / TIOCL_SELPOINTER highlights one console cell.
            try:
                fcntl.ioctl(self.app.output.fileno(), 0x541c, struct.pack("=B5H", 2, x, y, x, y, 3))
            except OSError:
                self.pointer = False
