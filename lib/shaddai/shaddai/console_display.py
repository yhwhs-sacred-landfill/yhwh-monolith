"""Present Shaddai's painted workspace on a Linux VT through mpv's KMS output."""

import asyncio
from contextlib import asynccontextmanager, suppress
import json
import os
from pathlib import Path
import socket

from prompt_toolkit.data_structures import Point


class ConsoleDisplay:
    def __init__(self, device, program, on_error, on_frame, *, console_size):
        self.device = device
        self.program = program
        self.on_error = on_error
        self.on_frame = on_frame
        self.console_size = console_size
        self.mouse_grid = None
        self.paint = None
        self.player = None
        self.ready = False
        self.reader = self.writer = None
        self.frame = None
        self.pending = None
        self.draw = None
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

    def move_pointer(self, x, y):
        paint = self.paint
        columns, rows = self.mouse_grid.columns, self.mouse_grid.rows
        if not (1 <= x <= columns and 1 <= y <= rows):
            self.pointer = None
            return Point(-1, -1)

        # Map the center of each GPM cell into the painted grid, inside the gutters.
        px = (2 * x - 1) * (paint.right - paint.left) // (2 * columns)
        py = (2 * y - 1) * (paint.bottom - paint.top) // (2 * rows)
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
            self.ready = True
        except TimeoutError as error:
            await self.stop()
            raise OSError("mpv did not open a KMS display") from error
        except BaseException:
            await self.stop()
            raise

    async def stop(self, *, retain_paint=False):
        self.ready = False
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
        try:
            while self.pending is not None:
                app, palette = self.pending
                self.pending = None
                image = self.paint.paint(app, self.pointer, palette=palette)
                width, height = image.size
                frame = image.convert("RGBA").tobytes("raw", "BGRA")
                # mpv copies the overlay before replying. Reuse the same anonymous
                # buffer on the next frame and keep redraws off the filesystem.
                if os.pwrite(self.frame, frame, 0) != len(frame):
                    raise OSError("could not write the console frame")
                display_width, display_height = self.screen_pixels
                result = await self.command({
                    "_name": "overlay-add", "id": 0, "x": 0, "y": 0, "file": f"@{self.frame}",
                    "offset": 0, "fmt": "bgra", "w": width, "h": height, "stride": 4 * width,
                    "dw": display_width, "dh": display_height,
                })
                if result.get("error") != "success":
                    raise OSError(f"mpv could not draw the overlay ({result.get('error', 'no response')})")
                self.on_frame(image)
                await asyncio.sleep(1 / 30)
        except (OSError, ValueError) as error:
            await self.stop()
            self.on_error(error)
            app.invalidate()
        finally:
            self.draw = None
