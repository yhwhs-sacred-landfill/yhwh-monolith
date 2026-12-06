"""Present Shaddai's painted workspace on a Linux VT through mpv's KMS output."""

import asyncio
from contextlib import asynccontextmanager, suppress
import json
import os
from pathlib import Path
import socket

from prompt_toolkit.data_structures import Point


class ConsoleDisplay:
    def __init__(self, device, program, on_error, on_frame, *, console_size, capture=lambda: False):
        self.device = device
        self.program = program
        self.on_error = on_error
        self.on_frame = on_frame
        self.capture = capture
        self.console_size = console_size
        self.mouse_grid = None
        self.paint = None
        self.player = None
        self.ready = False
        self.reader = self.writer = None
        self.frame = None
        self.pixels = None
        self.pending = None
        self.draw = None
        self.next_frame = 0
        self.pointer = None
        self.paused = asyncio.Lock()

    @property
    def size(self):
        return self.paint.size if self.paint else None

    def fit_mouse_grid(self):
        from .console_paint import ConsolePaint

        grid = self.console_size()
        if self.paint is None or (self.paint.width, self.paint.height) != self.frame_pixels or self.mouse_grid != grid:
            # GPM has one position per kernel console cell. Keep every painted cell reachable.
            self.paint = ConsolePaint(*self.frame_pixels, max_grid=grid)
            self.mouse_grid = grid
            self.pointer = None
            if self.pixels:
                self.pixels.snapshot = None, (), ()

    def move_pointer(self, x, y, dx, dy):
        paint = self.paint
        width, height = paint.right - paint.left, paint.bottom - paint.top
        if self.pointer is None:
            # Start at the reported GPM cell center, with drag margins clamped below.
            px = (2 * x - 1) * width // (2 * self.mouse_grid.columns)
            py = (2 * y - 1) * height // (2 * self.mouse_grid.rows)
        else:
            # GPM still reports relative motion at the edges of its console grid.
            px = self.pointer.x - paint.left + dx * max(1, paint.cell_width // 3)
            py = self.pointer.y - paint.top + dy * max(1, paint.cell_height // 3)
        px = max(0, min(px, width - 1))
        py = max(0, min(py, height - 1))
        self.pointer = Point(paint.left + px, paint.top + py)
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

    async def start(self):
        try:
            # Do not take a DRM device from a different foreground VT.
            active = Path("/sys/class/tty/tty0/active").read_text().strip()
            if active != Path(self.device).name:
                raise OSError("this console is inactive")
            self.frame = os.memfd_create("shaddai-frame")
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
            self.frame_pixels = round(width * scale), round(height * scale)
            self.fit_mouse_grid()
            from .console_pixels import ConsolePixels

            with suppress(OSError):
                self.pixels = ConsolePixels.open(self.frame, self.frame_pixels)
            self.ready = True
        except TimeoutError as error:
            await self.stop()
            raise OSError("mpv did not open a KMS display") from error
        except BaseException:
            await self.stop()
            raise

    async def stop(self, *, retain_paint=False):
        self.ready = False
        self.next_frame = 0
        draw, self.draw = self.draw, None
        self.pending = self.pointer = None
        if not retain_paint:
            self.paint = None
        if draw and draw is not asyncio.current_task():
            draw.cancel()
            with suppress(asyncio.CancelledError):
                await draw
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
        if self.pixels:
            self.pixels.close()
            self.pixels = None
        if self.frame is not None:
            os.close(self.frame)
            self.frame = None

    @asynccontextmanager
    async def suspend(self, app):
        async with self.paused:
            was_active = self.player is not None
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
        if not self.ready:
            return
        self.pending = app, palette
        if self.draw is None:
            self.draw = app.create_background_task(self._draw_frames())

    async def _draw_frames(self):
        app, _ = self.pending
        loop = asyncio.get_running_loop()
        try:
            while self.pending is not None:
                delay = self.next_frame - loop.time()
                if delay > 0:
                    await asyncio.sleep(delay)
                app, palette = self.pending
                self.pending = None
                started = loop.time()
                image = None
                if self.pixels:
                    if not self.paint.paint_native(self.pixels, app, self.pointer, palette):
                        continue
                else:
                    image = self.paint.paint(app, self.pointer, palette=palette)
                    frame = image.convert("RGBA").tobytes("raw", "BGRA")
                    if os.pwrite(self.frame, frame, 0) != len(frame):
                        raise OSError("could not write the console frame")
                self.next_frame = started + 1 / (60 if self.pixels else 30)
                # mpv copies the overlay before replying. Reuse the same mapping on the next frame.
                width, height = self.frame_pixels
                display_width, display_height = self.screen_pixels
                result = await self.command({
                    "_name": "overlay-add", "id": 0, "x": 0, "y": 0, "file": f"@{self.frame}",
                    "offset": 0, "fmt": "bgra", "w": width, "h": height, "stride": 4 * width,
                    "dw": display_width, "dh": display_height,
                })
                if result.get("error") != "success":
                    raise OSError(f"mpv could not draw the overlay ({result.get('error', 'no response')})")
                if self.capture():
                    self.on_frame(image if image is not None else self.pixels.image())
        except (OSError, ValueError) as error:
            await self.stop()
            self.on_error(error)
            app.invalidate()
        finally:
            self.draw = None
