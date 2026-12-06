"""Keep a BGRA console frame with small save-and-restore patches for the cursor."""

import ctypes
from functools import lru_cache
import mmap
import os
from pathlib import Path

from PIL import Image


def native_libraries():
    directory = Path(__file__).resolve().parent
    locations = [directory, directory.parent / "build"]
    if native := os.environ.get("SHADDAI_NATIVE_DIR"):
        locations.insert(0, Path(native))
    for location in locations:
        try:
            yield ctypes.CDLL(str(location / "shaddai-pixels.so"), use_errno=True)
        except OSError:
            continue


@lru_cache(maxsize=1)
def pixel_writer():
    for library in native_libraries():
        try:
            convert = library.shaddai_write_bgra
        except AttributeError:
            continue
        convert.argtypes = ctypes.c_void_p, ctypes.c_char_p, ctypes.c_size_t
        convert.restype = None
        return convert
    return None


class ConsolePixels:
    @classmethod
    def open(cls, fd, size):
        return cls(fd, size, pixel_writer())

    def __init__(self, fd, size, convert):
        self.size = size
        self.convert = convert
        width, height = size
        os.ftruncate(fd, width * height * 4)
        self.mapping = mmap.mmap(fd, 0)
        self.address = ctypes.addressof(ctypes.c_char.from_buffer(self.mapping))
        self.snapshot = None, (), ()
        self.has_screen = False
        self.cursor = None

    def write(self, strip, top):
        width, height = strip.size
        offset = 4 * width * top
        if self.convert:
            self.convert(self.address + offset, strip.tobytes(), width * height)
        else:
            self.mapping[offset:offset + 4 * width * height] = strip.convert("RGBA").tobytes("raw", "BGRA")

    def rows(self, box):
        left, top, right, bottom = box
        stride = self.size[0] * 4
        width = (right - left) * 4
        start = top * stride + left * 4
        for offset in range(start, start + (bottom - top) * stride, stride):
            yield slice(offset, offset + width)

    def write_patch(self, box, data):
        width = (box[2] - box[0]) * 4
        for y, row in enumerate(self.rows(box)):
            self.mapping[row] = data[y * width:(y + 1) * width]

    def restore_cursor(self):
        if self.cursor is None:
            return ()
        _, _, box, saved = self.cursor
        self.write_patch(box, saved)
        self.cursor = None
        return (box,)

    def paint_cursor(self, point, sprite):
        if self.cursor and point == self.cursor[0] and sprite is self.cursor[1]:
            return ()
        damage = self.restore_cursor()
        if point is None or not self.has_screen:
            return damage
        x, y = point
        left, top = max(0, x), max(0, y)
        right, bottom = min(self.size[0], x + sprite.width), min(self.size[1], y + sprite.height)
        if left >= right or top >= bottom:
            return damage
        box = left, top, right, bottom
        saved = b"".join(self.mapping[row] for row in self.rows(box))
        image = Image.frombytes("RGB", (right - left, bottom - top), saved, "raw", "BGRX")
        image.paste(sprite, (x - left, y - top), sprite)
        self.write_patch(box, image.convert("RGBA").tobytes("raw", "BGRA"))
        self.cursor = point, sprite, box, saved
        return (*damage, box)

    def reset(self):
        self.restore_cursor()
        self.snapshot = None, (), ()
        self.has_screen = False

    def image(self):
        return Image.frombytes("RGB", self.size, self.mapping, "raw", "BGRX")

    def close(self):
        self.mapping.close()
