"""Write damaged strips straight into the shared mpv overlay buffer."""

import ctypes
from functools import lru_cache
import mmap
import os
from pathlib import Path

from PIL import Image


@lru_cache(maxsize=1)
def pixel_writer():
    directory = Path(__file__).resolve().parent
    for library in (directory / "shaddai-pixels.so", directory.parent / "build/shaddai-pixels.so"):
        try:
            convert = ctypes.CDLL(str(library)).shaddai_write_bgra
        except (OSError, AttributeError):
            continue
        convert.argtypes = ctypes.c_void_p, ctypes.c_char_p, ctypes.c_size_t
        convert.restype = None
        return convert
    return None


class ConsolePixels:
    @classmethod
    def open(cls, fd, size):
        if convert := pixel_writer():
            return cls(fd, size, convert)

    def __init__(self, fd, size, convert):
        self.size = size
        self.convert = convert
        width, height = size
        os.ftruncate(fd, width * height * 4)
        self.mapping = mmap.mmap(fd, 0)
        self.address = ctypes.addressof(ctypes.c_char.from_buffer(self.mapping))
        self.snapshot = None, (), ()

    def write(self, strip, top):
        width, height = strip.size
        self.convert(self.address + 4 * width * top, strip.tobytes(), width * height)

    def image(self):
        return Image.frombytes("RGB", self.size, self.mapping, "raw", "BGRX")

    def close(self):
        self.mapping.close()
