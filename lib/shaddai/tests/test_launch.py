import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest


LAUNCHER = Path(__file__).resolve().parents[3] / "bin" / "shaddai"


class LaunchTests(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.directory = Path(directory.name)
        self.cache = self.directory / "native cache"

    def run_shaddai(self, *args):
        return subprocess.run(
            [LAUNCHER, *args], cwd=self.directory, stdin=subprocess.DEVNULL,
            capture_output=True, text=True, timeout=10,
            env={**os.environ, "SHADDAI_PYTHON": sys.executable, "SHADDAI_REBUILD": "1",
                 "SHADDAI_SYSTEM_PREFIX": str(self.directory), "XDG_CONFIG_HOME": str(self.directory),
                 "XDG_CACHE_HOME": str(self.cache), "YHWH_TTY_SOCKET": ""},
        )

    def test_doctor_initializes_the_workspace_without_a_terminal(self):
        result = self.run_shaddai("--doctor")

        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("workspace ready", result.stdout)

    def test_interactive_launch_requires_a_terminal(self):
        result = self.run_shaddai()

        self.assertEqual(result.returncode, 1)
        self.assertIn("an interactive terminal is required", result.stderr)

    def test_checkout_launch_rebuilds_and_reinstalls_native_helpers(self):
        first = self.run_shaddai("--doctor")
        self.assertEqual(first.returncode, 0, first.stderr)
        diagnostic, = self.cache.glob("yhwh/shaddai/*/shaddai-console")
        inode = diagnostic.stat().st_ino
        second = self.run_shaddai("--doctor")
        self.assertEqual(second.returncode, 0, second.stderr)
        self.assertNotEqual(diagnostic.stat().st_ino, inode)
        if sys.platform == "linux":
            self.assertTrue(diagnostic.with_name("shaddai-pixels.so").is_file())
