"""Own a Linux virtual console while a native KMS framebuffer is visible."""

import asyncio
from contextlib import suppress
import ctypes
import fcntl
from functools import lru_cache
import os
from pathlib import Path
import signal
import struct

from .console_pixels import native_libraries


KDGETMODE = 0x4B3B
KD_TEXT = 0
VT_GETMODE, VT_SETMODE, VT_GETSTATE, VT_RELDISP = 0x5601, 0x5602, 0x5603, 0x5605
VT_AUTO, VT_PROCESS, VT_ACKACQ = 0, 1, 2
VT_MODE = struct.Struct("=BBhhh")
VT_STATE = struct.Struct("=HHH")


class ConsoleVT:
    def __init__(self, device, release, acquire, terminate):
        self.number = int(Path(device).name.removeprefix("tty"))
        self.loop = asyncio.get_running_loop()
        self.fd = os.open(device, os.O_RDWR | os.O_NOCTTY | os.O_CLOEXEC)
        self.handlers = {}
        self.previous = None
        try:
            if not self.active():
                raise OSError("this console is inactive")
            mode = fcntl.ioctl(self.fd, VT_GETMODE, bytes(VT_MODE.size))
            kd_mode, = struct.unpack("=i", fcntl.ioctl(self.fd, KDGETMODE, bytes(4)))
            if VT_MODE.unpack(mode)[0] != VT_AUTO or kd_mode != KD_TEXT:
                raise OSError("this console already has a graphics owner")
            for signum, callback, args in (
                (signal.SIGUSR1, release, ()),
                (signal.SIGUSR2, acquire, ()),
                (signal.SIGTERM, terminate, (signal.SIGTERM,)),
                (signal.SIGHUP, terminate, (signal.SIGHUP,)),
            ):
                previous = signal.getsignal(signum)
                try:
                    self.loop.add_signal_handler(signum, callback, *args)
                except (RuntimeError, ValueError) as error:
                    raise OSError("could not register console switch handlers") from error
                self.handlers[signum] = previous
            fcntl.ioctl(self.fd, VT_SETMODE, VT_MODE.pack(VT_PROCESS, 0, signal.SIGUSR1, signal.SIGUSR2, 0))
            self.previous = mode
        except BaseException:
            self.close()
            raise

    def active(self):
        state = fcntl.ioctl(self.fd, VT_GETSTATE, bytes(VT_STATE.size))
        return VT_STATE.unpack(state)[0] == self.number

    def release(self):
        fcntl.ioctl(self.fd, VT_RELDISP, 1)

    def acquire(self):
        fcntl.ioctl(self.fd, VT_RELDISP, VT_ACKACQ)

    def close(self):
        if self.previous is not None:
            with suppress(OSError):
                fcntl.ioctl(self.fd, VT_SETMODE, self.previous)
        os.close(self.fd)
        for signum, handler in self.handlers.items():
            self.loop.remove_signal_handler(signum)
            if handler is not None:
                signal.signal(signum, handler)


DamageBox = ctypes.c_uint16 * 4


@lru_cache(maxsize=1)
def kms_library():
    for library in native_libraries():
        try:
            open_screen = library.shaddai_kms_open
            present = library.shaddai_kms_present
            close_screen = library.shaddai_kms_close
        except AttributeError:
            continue
        dimensions = ctypes.POINTER(ctypes.c_uint32)
        open_screen.argtypes = ctypes.c_char_p, dimensions, dimensions
        open_screen.restype = ctypes.c_void_p
        present.argtypes = ctypes.c_void_p, ctypes.c_void_p, ctypes.POINTER(DamageBox), ctypes.c_size_t
        present.restype = ctypes.c_int
        close_screen.argtypes = (ctypes.c_void_p,)
        close_screen.restype = None
        return library
    raise OSError("native KMS helper is unavailable")


class ConsoleScanout:
    def __init__(self):
        self.library = kms_library()
        width, height = ctypes.c_uint32(), ctypes.c_uint32()
        error = OSError("no KMS display devices found")
        for card in sorted(Path("/dev/dri").glob("card[0-9]*")):
            self.handle = self.library.shaddai_kms_open(os.fsencode(card), ctypes.byref(width), ctypes.byref(height))
            if self.handle:
                self.size = width.value, height.value
                break
            code = ctypes.get_errno()
            error = OSError(code, os.strerror(code), str(card))
        else:
            raise error

    def present(self, pixels, damage):
        boxes = (DamageBox * len(damage))(*(DamageBox(*box) for box in damage))
        if self.library.shaddai_kms_present(self.handle, pixels.address, boxes, len(boxes)) < 0:
            code = ctypes.get_errno()
            raise OSError(code, f"KMS framebuffer update: {os.strerror(code)}")

    def close(self):
        self.library.shaddai_kms_close(self.handle)
