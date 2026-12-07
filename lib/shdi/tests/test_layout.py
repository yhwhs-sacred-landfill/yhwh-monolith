from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from test_workspace import Terminal, shows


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
