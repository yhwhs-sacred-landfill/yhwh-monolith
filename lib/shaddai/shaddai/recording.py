"""Encode Shaddai's full console workspace and the default output monitor."""

import asyncio
from contextlib import suppress
from datetime import datetime
import os
from pathlib import Path
import shutil
import signal
import tempfile


FPS = 20


async def video_directory():
    if program := shutil.which("xdg-user-dir"):
        query = await asyncio.create_subprocess_exec(program, "VIDEOS", stdout=asyncio.subprocess.PIPE,
                                                     stderr=asyncio.subprocess.DEVNULL)
        stdout, _ = await query.communicate()
        if query.returncode == 0 and stdout.strip():
            directory = Path(os.fsdecode(stdout.rstrip(b"\n")))
            if directory.is_absolute() and directory != Path.home():
                return directory
    return Path.home() / "Videos"


class ConsoleRecording:
    def __init__(self, program, frame, redraw):
        self.program = program
        self.frame = frame
        self.redraw = redraw
        self.active = False
        self.stopping = asyncio.Event()

    async def read_progress(self, stream):
        while line := await stream.readline():
            if not self.active and line.startswith(b"frame=") and int(line.split(b"=", 1)[1]) > 0:
                self.active = True
                self.redraw()

    async def send_frames(self, process):
        loop = asyncio.get_running_loop()
        previous = None
        data = b""
        next_frame = loop.time()
        while process.returncode is None and not self.stopping.is_set():
            if self.frame is not previous:
                previous = self.frame
                data = previous.tobytes()
            process.stdin.write(data)
            await asyncio.wait_for(process.stdin.drain(), 4)
            next_frame = max(next_frame + 1 / FPS, loop.time() - 1 / FPS)
            try:
                await asyncio.wait_for(self.stopping.wait(), max(0, next_frame - loop.time()))
            except TimeoutError:
                pass

    async def encode(self, path, log):
        width, height = self.frame.size
        process = await asyncio.create_subprocess_exec(
            self.program, "-hide_banner", "-loglevel", "error", "-y", "-nostdin",
            "-progress", "pipe:1", "-stats_period", "0.25",
            "-thread_queue_size", "64", "-probesize", "32", "-analyzeduration", "0",
            "-f", "pulse", "-fragment_size", "4096", "-name", "Shaddai", "-i", "@DEFAULT_MONITOR@",
            "-thread_queue_size", "8",
            "-f", "rawvideo", "-pixel_format", "rgb24", "-video_size", f"{width}x{height}",
            "-framerate", str(FPS), "-i", "pipe:0", "-shortest", "-shortest_buf_duration", "0.25",
            "-af", "asetpts=N/SR/TB", "-vf", "pad=ceil(iw/2)*2:ceil(ih/2)*2", "-c:v", "libx264", "-preset", "ultrafast",
            "-tune", "zerolatency", "-pix_fmt", "yuv420p", "-c:a", "aac", "-movflags", "+faststart", "-f", "mp4", path,
            stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, stderr=log,
        )
        progress = asyncio.create_task(self.read_progress(process.stdout))
        try:
            await self.send_frames(process)
        except (BrokenPipeError, ConnectionResetError, TimeoutError):
            pass
        finally:
            process.stdin.close()
            try:
                await asyncio.wait_for(process.wait(), 4)
            except TimeoutError:
                with suppress(ProcessLookupError):
                    process.send_signal(signal.SIGINT)
                try:
                    await asyncio.wait_for(process.wait(), 2)
                except TimeoutError:
                    with suppress(ProcessLookupError):
                        process.kill()
                    await process.wait()
            await progress
        return process.returncode

    async def run(self):
        directory = await video_directory()
        directory.mkdir(parents=True, exist_ok=True)
        stamp = datetime.now().strftime("%Y-%m-%d %H-%M-%S")
        fd, filename = tempfile.mkstemp(dir=directory, prefix=f"Shaddai Recording {stamp}-", suffix=".part")
        os.close(fd)
        path = Path(filename)
        try:
            with tempfile.TemporaryFile() as log:
                result = await self.encode(path, log)
                if result:
                    if self.stopping.is_set() and not self.active:
                        return None
                    log.seek(0)
                    details = log.read(4096).decode(errors="replace").strip().splitlines()
                    message = details[0] if details else f"FFmpeg exited with status {result}"
                    raise OSError(message)
            if not self.active:
                return None
            output = path.with_suffix(".mp4")
            os.link(path, output)
            return output
        finally:
            path.unlink(missing_ok=True)
