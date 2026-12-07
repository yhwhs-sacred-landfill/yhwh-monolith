import asyncio
import os
from types import SimpleNamespace
import unittest
from unittest.mock import Mock
from unittest.mock import patch

from prompt_toolkit.data_structures import Point, Size
from prompt_toolkit.enums import EditingMode
from prompt_toolkit.key_binding.vi_state import InputMode
from prompt_toolkit.layout.screen import Char, Screen, WritePosition
from prompt_toolkit.styles import DummyStyleTransformation, Style

from shaddai.console_display import ConsoleDisplay
from shaddai.console_paint import ConsolePaint
from shaddai.console_pixels import ConsolePixels, pixel_writer


class ConsolePointerTests(unittest.TestCase):
    def test_pointer_sensitivity_scales_motion_without_losing_subpixels(self):
        grid = Size(rows=20, columns=20)
        sensitivity = Mock(return_value=100)
        display = ConsoleDisplay("/dev/tty2", None, Mock(), Mock(), console_size=lambda: grid,
                                 mouse_sensitivity=sensitivity)
        display.mouse_grid = grid
        display.paint = SimpleNamespace(left=7, top=9, right=107, bottom=169, cell_width=5, cell_height=8)
        self.assertEqual(display.move_pointer(1, 1, 0, 0), Point(0, 0))
        start = display.pointer

        display.move_pointer(1, 1, 1, 1)
        self.assertEqual(display.pointer, Point(start.x + 1, start.y + 2))
        display.move_pointer(1, 1, -1, -1)
        sensitivity.return_value = 200
        display.move_pointer(1, 1, 1, 1)
        self.assertEqual(display.pointer, Point(start.x + 2, start.y + 4))
        display.move_pointer(1, 1, -1, -1)

        sensitivity.return_value = 50
        display.pointer_dirty = False
        display.move_pointer(1, 1, 1, 0)
        self.assertEqual(display.pointer, start)
        self.assertFalse(display.pointer_dirty)
        display.move_pointer(1, 1, 1, 0)
        self.assertEqual(display.pointer, Point(start.x + 1, start.y))
        display.move_pointer(1, 1, 1000, 0)
        self.assertEqual(display.pointer.x, display.paint.right - 1)
        display.move_pointer(1, 1, -2, 0)
        self.assertEqual(display.pointer.x, display.paint.right - 2)


class ConsoleDisplayTests(unittest.IsolatedAsyncioTestCase):
    async def test_pointer_updates_coalesce_without_repainting_the_workspace(self):
        grid = Size(rows=12, columns=21)
        display = ConsoleDisplay("/dev/tty2", None, Mock(), Mock(), console_size=lambda: grid)
        display.frame_pixels = (322, 198)
        display.fit_mouse_grid()
        display.paint.paint_pointer = Mock(return_value=((10, 12, 20, 24),))
        display.paint.paint_native = Mock(return_value=((0, 0, 322, 198),))
        display.scanout = Mock()
        display.pixels = Mock()
        display.ready = True
        app = SimpleNamespace(create_background_task=asyncio.create_task)

        display.present(app, palette=True)
        await display.draw
        display.scanout.present.reset_mock()
        display.move_pointer(2, 3, 1, 0)
        display.move_pointer(3, 3, 1, 0)
        await display.draw

        display.paint.paint_native.assert_called_once()
        display.paint.paint_pointer.assert_called_once_with(display.pixels, display.pointer, True)
        display.scanout.present.assert_called_once_with(display.pixels, ((10, 12, 20, 24),))


def console_app(screen, window):
    return SimpleNamespace(renderer=SimpleNamespace(style=Style([]), last_rendered_screen=screen),
                           layout=SimpleNamespace(current_window=window), editing_mode=EditingMode.VI,
                           vi_state=SimpleNamespace(input_mode=InputMode.NAVIGATION),
                           style_transformation=DummyStyleTransformation())


@unittest.skipUnless(hasattr(os, "memfd_create"), "console frame storage unavailable")
class ConsolePixelTests(unittest.TestCase):
    @unittest.skipUnless(pixel_writer(), "native pixel writer unavailable")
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
        app = console_app(screen, window)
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

    def test_pointer_only_restores_old_pixels_and_clips_damage(self):
        size = (322, 198)
        paint = ConsolePaint(*size, grid=Size(rows=12, columns=21))
        screen = Screen(initial_width=21, initial_height=12)
        screen.data_buffer[0][0] = Char("A", "class:active underline")
        app = console_app(screen, object())
        fd = os.memfd_create("shaddai-test-cursor")
        self.addCleanup(os.close, fd)
        pixels = ConsolePixels(fd, size, None)
        self.addCleanup(pixels.close)
        old, new = Point(7, 9), Point(319, 196)
        paint.paint_native(pixels, app, old)
        snapshot = pixels.snapshot
        sprite = paint.cursor_sprite(True)
        old_box = (old.x, old.y, old.x + sprite.width, old.y + sprite.height)
        new_box = (new.x, new.y, *size)

        with patch.object(paint, "prepare", side_effect=AssertionError("pointer must not repaint the workspace")):
            self.assertEqual(paint.paint_pointer(pixels, new), (old_box, new_box))
            self.assertEqual(paint.paint_pointer(pixels, new), ())
        self.assertIs(pixels.snapshot, snapshot)
        self.assertEqual(pixels.image().tobytes(), paint.paint(app, new).tobytes())
        self.assertEqual(paint.paint_pointer(pixels, None), (new_box,))
        self.assertEqual(pixels.image().tobytes(), paint.paint(app).tobytes())
