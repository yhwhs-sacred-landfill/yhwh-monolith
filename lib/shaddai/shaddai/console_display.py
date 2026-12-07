"""Present Shaddai on an active Linux virtual console."""

import asyncio
from contextlib import asynccontextmanager, suppress
import json
import os
from pathlib import Path
import socket

from prompt_toolkit.data_structures import Point


class ConsoleDisplay:
    def __init__(self, device, program, on_error, on_frame, *, console_size, capture=lambda: False,
                 mouse_sensitivity=lambda: 100):
        self.device = device
        self.program = program
        self.on_error = on_error
        self.on_frame = on_frame
        self.capture = capture
        self.console_size = console_size
        self.mouse_sensitivity = mouse_sensitivity
        self.mouse_grid = None
        self.paint = None
        self.player = None
        self.vt = None
        self.scanout = None
        self.ready = False
        self.reader = self.writer = None
        self.frame = None
        self.pixels = None
        self.scene = None
        self.pending = False
        self.pointer_dirty = False
        self.draw = None
        self.next_frame = 0
        self.pointer = None
        self._pointer_position = (0, 0)
        self.paused = asyncio.Lock()

    @property
    def size(self):
        return self.paint.size if self.paint else None

    def fit_mouse_grid(self):
        from .console_paint import ConsolePaint

        grid = self.console_size()
        if self.paint is None or (self.paint.width, self.paint.height) != self.frame_pixels or self.mouse_grid != grid:
            # Keep every painted cell reachable through GPM.
            self.paint = ConsolePaint(*self.frame_pixels, max_grid=grid)
            self.mouse_grid = grid
            self.pointer = None
            if self.pixels:
                self.pixels.reset()

    def move_pointer(self, x, y, dx, dy):
        paint = self.paint
        width, height = paint.right - paint.left, paint.bottom - paint.top
        # Keep the position in hundredths of a pixel so slow motion can accumulate.
        if self.pointer is None:
            # Start at the reported GPM cell center.
            px = (2 * x - 1) * width // (2 * self.mouse_grid.columns) * 100
            py = (2 * y - 1) * height // (2 * self.mouse_grid.rows) * 100
        else:
            # GPM still reports relative motion at the edges of its console grid.
            px, py = self._pointer_position
            sensitivity = self.mouse_sensitivity()
            px += dx * max(1, paint.cell_width // 3) * sensitivity
            py += dy * max(1, paint.cell_height // 3) * sensitivity
        px = max(0, min(px, (width - 1) * 100))
        py = max(0, min(py, (height - 1) * 100))
        self._pointer_position = px, py
        px, py = px // 100, py // 100
        pointer = Point(paint.left + px, paint.top + py)
        if pointer != self.pointer:
            self.pointer = pointer
            self.pointer_dirty = True
            self.schedule_draw()
        return Point(px // paint.cell_width, py // paint.cell_height)

    async def command(self, command):
        self.writer.write(json.dumps({"command": command, "request_id": 1}).encode() + b"\n")
        async with asyncio.timeout(2):
            await self.writer.drain()
            while response := await self.reader.readline():
                result = json.loads(response)
                if result.get("request_id") == 1:
                    return result
        raise OSError("mpv closed the console display")

    def start_scanout(self):
        from .console_kms import ConsoleScanout

        if not self.vt.active():
            raise OSError("this console is inactive")
        self.scanout = ConsoleScanout()
        self.frame = os.memfd_create("shaddai-frame", os.MFD_CLOEXEC)
        self.map_frame(self.scanout.size)
        # KMS scans out our own buffer. Keep KD_TEXT so GPM continues sending events.
        self.ready = True

    async def start_player(self):
        self.frame = os.memfd_create("shaddai-frame", os.MFD_CLOEXEC)
        client, player_socket = socket.socketpair()
        with client, player_socket:
            # Closing this private connection makes mpv release the console.
            fd = player_socket.fileno()
            self.player = await asyncio.create_subprocess_exec(
                self.program, "--no-config", "--load-scripts=no", "--vo=drm",
                "--idle=yes", "--force-window=immediate", "--terminal=no", "--osc=no", "--osd-level=0",
                f"--input-ipc-client=fd://{fd}", pass_fds=(fd, self.frame),
                stdin=asyncio.subprocess.DEVNULL, stdout=asyncio.subprocess.DEVNULL,
                stderr=asyncio.subprocess.DEVNULL,
            )
            self.reader, self.writer = await asyncio.open_connection(sock=client.dup())
        async with asyncio.timeout(4):
            while True:
                dimensions = (await self.command(["get_property", "osd-dimensions"])).get("data") or {}
                width, height = dimensions.get("w", 0), dimensions.get("h", 0)
                if width and height:
                    break
                await asyncio.sleep(0.06)
        self.screen_pixels = width, height
        scale = min(1, 1920 / width, 1200 / height)
        self.map_frame((round(width * scale), round(height * scale)))
        self.ready = True

    def map_frame(self, size):
        from .console_pixels import ConsolePixels

        self.frame_pixels = size
        self.fit_mouse_grid()
        self.pixels = ConsolePixels.open(self.frame, size)

    async def start(self):
        from .console_kms import ConsoleVT

        try:
            if Path("/sys/class/tty/tty0/active").read_text().strip() != Path(self.device).name:
                raise OSError("this console is inactive")
            try:
                self.vt = ConsoleVT(self.device, self.release_vt, self.acquire_vt, self.terminate)
                self.start_scanout()
            except OSError:
                self.close_native()
                if not self.program:
                    raise
                await self.start_player()
        except TimeoutError as error:
            await self.stop()
            raise OSError("mpv did not open a KMS display") from error
        except BaseException:
            await self.stop()
            raise

    def close_frame(self):
        if self.pixels:
            self.pixels.close()
            self.pixels = None
        if self.frame is not None:
            os.close(self.frame)
            self.frame = None

    def close_scanout(self):
        self.ready = self.pending = self.pointer_dirty = False
        if self.scanout:
            self.scanout.close()
            self.scanout = None
        self.close_frame()

    def close_native(self):
        if self.vt:
            self.close_scanout()
            self.vt.close()
            self.vt = None

    def release_vt(self):
        if self.vt is None:
            return
        self.close_scanout()
        with suppress(OSError):
            self.vt.release()

    def acquire_vt(self):
        if self.vt is None:
            return
        try:
            self.vt.acquire()
            if self.scanout is None:
                self.start_scanout()
        except (ImportError, OSError, ValueError) as error:
            self.close_native()
            self.paint = None
            self.on_error(error)
        if self.scene:
            self.scene[0].invalidate()

    def terminate(self, signum):
        self.close_native()
        error = SystemExit(128 + signum)
        if self.scene and self.scene[0].is_running:
            self.scene[0].exit(exception=error)
        else:
            raise error

    async def stop(self, *, retain_paint=False):
        self.ready = self.pending = self.pointer_dirty = False
        self.next_frame = 0
        draw, self.draw = self.draw, None
        self.pointer = None
        if not retain_paint:
            self.paint = None
        if draw and draw is not asyncio.current_task():
            draw.cancel()
            with suppress(asyncio.CancelledError):
                await draw
        self.close_native()
        writer, self.writer = self.writer, None
        player, self.player = self.player, None
        if writer:
            writer.close()
        if player:
            try:
                await asyncio.wait_for(player.wait(), 1)
            except TimeoutError:
                with suppress(ProcessLookupError):
                    player.terminate()
                try:
                    await asyncio.wait_for(player.wait(), 1)
                except TimeoutError:
                    with suppress(ProcessLookupError):
                        player.kill()
                    await player.wait()
        self.close_frame()

    @asynccontextmanager
    async def suspend(self, app):
        async with self.paused:
            was_active = self.vt is not None or self.player is not None
            try:
                if was_active:
                    await self.stop(retain_paint=True)
                yield
            finally:
                if was_active and app.is_running:
                    try:
                        await self.start()
                    except (ImportError, OSError, ValueError) as error:
                        self.on_error(error)
                    app.invalidate()

    def present(self, app, *, palette):
        self.scene = app, palette
        self.pending = True
        self.schedule_draw()

    def schedule_draw(self):
        if self.ready and self.scene and self.draw is None:
            self.draw = self.scene[0].create_background_task(self._draw_frames())

    async def _draw_frames(self):
        app, _ = self.scene
        loop = asyncio.get_running_loop()
        try:
            while self.ready and (self.pending or self.pointer_dirty):
                delay = self.next_frame - loop.time()
                if delay > 0 and (self.player or self.capture()):
                    await asyncio.sleep(delay)
                    continue
                app, palette = self.scene
                full, self.pending = self.pending, False
                self.pointer_dirty = False
                started = loop.time()
                if full:
                    damage = self.paint.paint_native(self.pixels, app, self.pointer, palette)
                else:
                    damage = self.paint.paint_pointer(self.pixels, self.pointer, palette)
                if not damage:
                    continue
                if self.scanout:
                    self.scanout.present(self.pixels, damage)
                else:
                    await self.present_overlay()
                self.next_frame = started + 1 / 60
                if self.capture():
                    self.on_frame(self.pixels.image())
        except (OSError, ValueError) as error:
            await self.stop()
            self.on_error(error)
            app.invalidate()
        finally:
            if self.draw is asyncio.current_task():
                self.draw = None

    async def present_overlay(self):
        # mpv copies the overlay before replying, so the mapping is safe to reuse.
        width, height = self.frame_pixels
        display_width, display_height = self.screen_pixels
        result = await self.command({
            "_name": "overlay-add", "id": 0, "x": 0, "y": 0, "file": f"@{self.frame}",
            "offset": 0, "fmt": "bgra", "w": width, "h": height, "stride": 4 * width,
            "dw": display_width, "dh": display_height,
        })
        if result.get("error") != "success":
            raise OSError(f"mpv could not draw the overlay ({result.get('error', 'no response')})")
