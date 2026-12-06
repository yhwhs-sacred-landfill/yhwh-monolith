import os
from types import SimpleNamespace
import unittest

from prompt_toolkit.data_structures import Point, Size
from prompt_toolkit.enums import EditingMode
from prompt_toolkit.key_binding.vi_state import InputMode
from prompt_toolkit.layout.screen import Char, Screen, WritePosition
from prompt_toolkit.styles import DummyStyleTransformation, Style

from shaddai.console_paint import ConsolePaint
from shaddai.console_pixels import ConsolePixels, pixel_writer


@unittest.skipUnless(hasattr(os, "memfd_create") and pixel_writer(), "native console pixels unavailable")
class ConsolePixelTests(unittest.TestCase):
    def test_damage_tracks_text_pointer_focus_and_palette(self):
        size = (322, 198)
        paint = ConsolePaint(*size, grid=Size(rows=12, columns=21))
        screen = Screen(initial_width=21, initial_height=12)
        window = object()
        screen.visible_windows_to_write_positions[window] = WritePosition(2, 1, 11, 10)
        screen.cursor_positions[window] = Point(4, 6)
        screen.show_cursor = True
        screen.data_buffer[6][4] = Char("A", "class:active underline")
        screen.data_buffer[8][7] = Char("好", "class:bar")
        screen.data_buffer[10][8] = Char("─", "class:selected")
        app = SimpleNamespace(renderer=SimpleNamespace(style=Style([]), last_rendered_screen=screen),
                              layout=SimpleNamespace(current_window=window), editing_mode=EditingMode.VI,
                              vi_state=SimpleNamespace(input_mode=InputMode.NAVIGATION),
                              style_transformation=DummyStyleTransformation())
        fd = os.memfd_create("shaddai-test")
        self.addCleanup(os.close, fd)
        pixels = ConsolePixels.open(fd, size)
        self.addCleanup(pixels.close)

        def matches(pointer=None, palette=True):
            self.assertTrue(paint.paint_native(pixels, app, pointer, palette))
            self.assertEqual(pixels.image().tobytes(), paint.paint(app, pointer, palette).tobytes())
            self.assertFalse(paint.paint_native(pixels, app, pointer, palette))

        matches(Point(10, 14))
        del screen.data_buffer[6][4]
        screen.data_buffer[6][5] = Char("B", "class:active")
        screen.cursor_positions[window] = Point(5, 6)
        matches(Point(paint.right - 1, paint.bottom - 1))
        screen.visible_windows_to_write_positions[window] = WritePosition(3, 3, 11, 7)
        matches()
        matches(palette=False)
        app.renderer.last_rendered_screen = None
        matches(palette=False)
