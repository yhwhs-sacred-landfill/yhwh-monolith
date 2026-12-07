import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import unittest

from test_workspace import LAUNCHER, Terminal, shows


SHADDAI = LAUNCHER.with_name("shaddai")


class LayoutTests(unittest.TestCase):
    def test_default_chrome_and_files_emit_their_source_palettes(self):
        scratch = TemporaryDirectory(prefix="shdi-palette-test.")
        self.addCleanup(scratch.cleanup)
        terminal = Terminal(Path(scratch.name))
        self.addCleanup(terminal.close)
        terminal.wait_for(lambda rows: shows(rows, "alpha-note.md") and "logos" in rows[-1])
        self.assertIn(b";48;2;19;19;23m", terminal.output)  # Electron rail
        self.assertIn(b";48;2;39;47;52m", terminal.output)  # Everforest Files toolbar
        terminal.finish()

    def test_shaddai_uses_console_chrome_and_navigation_grid_in_a_pty(self):
        with TemporaryDirectory(prefix="shaddai-palette-test.") as directory:
            terminal = Terminal(Path(directory), "yhwh_theme=dark\n", launcher=SHADDAI)
            self.addCleanup(terminal.close)
            rows = terminal.wait_for(lambda rows: "Shaddai" in rows[0] and "Quit" in rows[0]
                                     and "Untitled" in rows[1] and shows(rows, "alpha-note.md")
                                     and shows(rows[3:-1], "┼"))
            self.assertIn(b";48;2;20;45;61m", terminal.output)  # Instrument-panel bar
            self.assertIn(b";48;2;16;36;50m", terminal.output)  # Instrument-panel sidebar
            self.assertFalse(shows(rows, "Talk to YHWH"))
            terminal.finish()

    def test_shaddai_expanded_files_has_places_and_a_selected_file_preview(self):
        with TemporaryDirectory(prefix="shaddai-files-test.") as directory:
            terminal = Terminal(Path(directory), launcher=SHADDAI)
            self.addCleanup(terminal.close)
            rows = terminal.wait_for(lambda rows: "Shaddai" in rows[0] and "↗" in rows[2]
                                     and shows(rows, "alpha-note.md"))
            column = rows[2].index("↗") + 1
            terminal.send(f"\x1b[<0;{column};3M\x1b[<0;{column};3m".encode())
            terminal.wait_for(lambda rows: shows(rows, "Places") and shows(rows, "Workspace"))
            terminal.send(b"j")
            terminal.wait_for(lambda rows: shows(rows, "# Alpha"))
            terminal.finish()

    def test_shaddai_gives_the_focused_editor_room_in_a_small_terminal(self):
        with TemporaryDirectory(prefix="shaddai-small-layout.") as directory:
            home = Path(directory)
            (home / ".bshrc").write_text("yhwh_terminal=true\n", encoding="utf-8")
            workspace = home / "workspace"
            workspace.mkdir()
            note = workspace / "alpha.txt"
            long_line = "abcdefghijklmnopqrstuvwxyzABCDE"
            note.write_text(long_line + "\n" + "\n".join(f"row-{i:02}" for i in range(1, 10)), encoding="utf-8")
            environment = {**os.environ, "HOME": directory, "XDG_STATE_HOME": str(home / "state"),
                           "YHWH_CONFIG_HOME": str(home / "config"), "YHWH_SYSTEM_CONFIG": str(home / "system"),
                           "YHWH_USER_PREFIX": str(home / ".yhwh")}
            snapshot = subprocess.run([SHADDAI, "--snapshot", "40x14", note], cwd=workspace,
                                      env=environment, capture_output=True, check=True, timeout=20, text=True)
            self.assertIn(long_line, snapshot.stdout)
            self.assertIn("row-09", snapshot.stdout)

    @unittest.skipIf(os.environ.get("SHDI_CHECK_PRESENTATION", "text") == "text", "FreeType is optional")
    def test_shaddai_pixel_preview_keeps_radar_grid_and_perimeter(self):
        with TemporaryDirectory(prefix="shaddai-preview.") as directory:
            home = Path(directory)
            (home / ".bshrc").write_text("yhwh_theme=dark\n", encoding="utf-8")
            snapshot = home / "preview.ppm"
            environment = {**os.environ, "HOME": directory, "XDG_STATE_HOME": str(home / "state"),
                           "YHWH_CONFIG_HOME": str(home / "config"), "YHWH_SYSTEM_CONFIG": str(home / "system"),
                           "YHWH_USER_PREFIX": str(home / ".yhwh")}
            subprocess.run([SHADDAI, "--snapshot", "80x28", "--ppm", snapshot], cwd=home,
                           env=environment, capture_output=True, check=True, timeout=20)
            _, _, _, pixels = snapshot.read_bytes().split(b"\n", 3)
            colors = {pixels[index:index + 3] for index in range(0, len(pixels), 3)}
            for color in ("142d3d", "132b3b", "1b3447", "326276", "7ce8e0", "ffb49a"):
                self.assertIn(bytes.fromhex(color), colors)
