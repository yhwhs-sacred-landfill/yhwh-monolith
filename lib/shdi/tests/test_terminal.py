import os
from pathlib import Path
import shlex
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest


SOURCE = Path(__file__).resolve().parents[1]
ROOT = SOURCE.parents[1]


class NativeTerminalTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        scratch = TemporaryDirectory(prefix="shdi-terminal-tests.")
        cls.addClassCleanup(scratch.cleanup)
        cls.directory = Path(scratch.name)
        cls.driver = cls.directory / "terminal"
        compiler = shlex.split(os.environ.get("CC") or "cc")
        libraries = [] if sys.platform == "darwin" else ["-lutil"]
        subprocess.run(
            [*compiler, "-D_POSIX_C_SOURCE=200809L", "-std=c17", "-Wall", "-Wextra",
             "-I", SOURCE, SOURCE / "terminal.c", SOURCE / "tests/terminal.c",
             *libraries, "-o", cls.driver],
            check=True,
        )

    def run_terminal(self, test):
        with TemporaryDirectory(dir=self.directory) as name:
            work = Path(name)
            (work / ".bashrc").write_text("export SHDI_TEST_PROFILE=both\n")
            (work / ".bshrc").write_text('PS1="$SHDI_TEST_PROFILE-rc-files "\n')
            (work / "root-rc").write_text("")
            env = {**os.environ, "HOME": str(work), "XDG_CONFIG_HOME": str(work / ".config"),
                   "YHWH_RUNTIME_ROOT": str(ROOT), "XDG_RUNTIME_DIR": str(work),
                   "YHWH_ROOT_BASHRC": str(work / "root-rc"), "TMPDIR": str(work),
                   "ROOT": str(work), "LC_ALL": "C.UTF-8"}
            env.pop("YHWH_NO_SHELL_RC", None)
            subprocess.run([self.driver, test, work], cwd=work, env=env, timeout=10, check=True)

    def test_ansi_colors_utf8_scrollback_and_alternate_screen(self):
        self.run_terminal("screen")

    def test_bash_sources_both_rc_files_and_follows_files_navigation(self):
        self.run_terminal("shell")
