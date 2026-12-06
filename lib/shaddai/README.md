# Shaddai

Open a directory or file in a terminal workspace with a file browser, editor,
shell, and media playback. Press F1 for Help & keys or Alt+P for commands.
Ctrl+1–9 and Alt+1–9 select workspace tabs. Alt+H/J/K/L moves between panes
and Alt+Shift+H/J/K/L moves dividers. F12 opens Hotkeys. Alt+X runs a command in the focused pane and
Alt+W closes it. F10 quits Shaddai. See the [workspace guide](../../doc/tty.md)
for more shortcuts.

From the repository root, use `make tty-build`, `make tty-check`, or
`make tty OPEN=PATH`. From the Shaddai directory, use:

```sh
make deps
make check
make run ARGS=~/obsidian/YHWH
```

Shaddai uses Python 3.11 or newer. `make deps` prepares the editable Python
package and its dependencies in `.venv`. `make python-develop` does the
same in the active Python environment.

`pip install .` installs `shaddai`, `shaddai-fonts`, `el-shaddai` and
`yhwh-tty` in the active Python environment. With `yhwh-tty` on `PATH`,
`yhwh tty [PATH]` opens Shaddai through YHWH's external command dispatch.
`make install` copies the launchers and Linux console diagnostic into `bin/`,
the Python code into `lib/shaddai/`, defaults into `etc/`, and the manual
into `usr/share/man/` under the shared `PREFIX`. `make develop` uses links to
the checkout. Make supports `DESTDIR` for staging. Put a `python3` with
`prompt_toolkit`, `pyte`, `Pygments`, and Pillow on `PATH`, or point `SHADDAI_PYTHON`
at one, such as the `.venv/bin/python` created by `make deps`.

On an active Linux console, Shaddai draws through DRM/KMS at the display's
current resolution. It keeps the antialiased text, full-color controls, and
navigation grid, and updates only the areas that changed. Moving the pointer
repaints just the cursor area. From the repository root, `make tty-build`
compiles the C renderer and `make install` includes it.
While developing, each checkout launch rebuilds and installs the C helpers in
`${XDG_CACHE_HOME:-~/.cache}/yhwh/shaddai`. Set `SHADDAI_REBUILD=0` to use the
existing build. To use the checkout from installed commands, put its absolute
path on one line in `${XDG_CONFIG_HOME:-~/.config}/shaddai/develop-checkout`.
If Shaddai cannot open DRM/KMS directly, it tries mpv's DRM output, then the
text workspace. Use `yhwh tty --text` to go straight to text. A running GPM
service provides mouse input.
`shaddai --smooth --font-size 18` also supports FbTerm with an accessible
framebuffer.

**Ctrl+Shift+Alt+R** starts and stops a full-workspace recording with the
default audio output. The red dot at the lower left marks an active recording.
Use `:record` if your keymap does not deliver the chord. Recording requires
FFmpeg with PulseAudio input and saves MP4 files in the Videos directory.

Bash reads `~/.bashrc`, `~/.bshrc`, and YHWH profiles. The terminal and Files
follow each other's working directory. The full YHWH prefix shares scoped
settings, `etc/keys`, and `# yhwh-key` directives with Electron, Three, and
Sinammon. `make deps` from the repository root supplies the JavaScript
dependencies for shared editing commands and the Initial. The standalone
Python package includes the shipped keys and uses Python for its terminal
editor and shell configuration. Shaddai-specific settings live in
`~/.config/shaddai/etc/config.toml` by default. Use **Configuration paths** in
Settings to see which paths the workspace reads.

## Images and video

**YHWH songs** in Commands opens a searchable list of song links. Pick a song
to open it in your browser. **Play YHWH song** opens the current mode’s song.

Press Enter on a video in Files, use `:open PATH`, or launch
`shaddai PATH` to open it in the main pane and hide that tab’s shell.
`:play FILE ...` makes an in-pane playlist. Opening a video installs `mpv`
if needed. Shaddai supports apt, pacman, dnf, zypper, apk, Homebrew,
and Nix. Follow any package manager prompts in the terminal. Nix installs into
the Shaddai prefix at `var/mpv-profile`. On other hosts, put an `mpv` build with
terminal video output on `PATH`. Images use an available `mpv`.

Embedded video uses colored character cells. Images, **Pixel demos**, and
`shaddai play -- FILE ...` can use DRM pixels on a Linux virtual console or
the Kitty graphics protocol in a supported terminal.

Press **Space** to play or pause, **n/p** to change tracks, **f** to fill the
workspace, and **q** to close the player. The **Video** guide lists VLC-style
seek shortcuts and a `find` and `xargs` example. A still image stays open until
you close it or skip to another file.

**F6** and **Shift+F6** move focus between Files, the shell, and the main pane.
**Ctrl+Tab** and **Ctrl+Shift+Tab** switch workspace tabs on terminals that report
those chords. Press **?** in Files or video to get keyboard help and rebind a
shortcut from the current session’s history.

## Editor keys

Open **Settings → Files and editor → Editor keys** to select Vim, Plain,
Emacs, or Nano. The default, **auto**, reads `$EDITOR` and recognizes paths and
arguments such as `nvim -f` or `emacsclient -t`. An unset or unrecognized
editor uses Vim bindings. Press `e` from Files to run Vim on the selected file.

Vim opens documents in Normal mode. Press `i` to type and Esc to return to
Normal. `:e PATH` opens a file, `:w` saves, `:q` closes the tab and `:wq` saves
and closes. In the Files and Vim command lines, Tab completes commands and
paths for `:cd`, `:open` and `:e`. Shift+Tab cycles backward. Plain uses direct
typing and workspace shortcuts. Emacs uses its line-editing keys and
Ctrl+X Ctrl+S to save.
Nano adds Write Out (Ctrl+O), Where Is (Ctrl+W), Close (Ctrl+X), Cut Line
(Ctrl+K), Paste (Ctrl+U), Undo (Alt+U) and Redo (Alt+E). F1 opens Help & keys
from every editor mode.

## PyPI releases

`make dist` builds the wheel and source archive in `dist/`. Upload them with
`make push-test` for TestPyPI or `make push-prod` for PyPI. Both use Twine's
credentials for the selected repository.

Run `make pull-test` or `make pull-prod` in a fresh virtual environment to try
the published package. `make pull-test` fetches the wheel from TestPyPI and
installs its dependencies from pip's usual index.
