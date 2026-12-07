# Shdi and Shaddai

`shdi` keeps the graphical YHWH layout, including the Wadi el-Hol backdrop
in Genesis. `shaddai` keeps its science-fiction frame and navigation grid.
Both commands use the same C file browser, editor, shell PTYs, and media
workspace. Use **F1** for Help, **F5** to reload settings, and **F10** to quit.

```sh
make shdi OPEN=~/Documents
make tty OPEN=~/Documents
make tty-check
```

An active numbered Linux virtual console uses DRM/KMS when it can open the
display. FreeType renders antialiased text and GPM supplies pointer events.
A PTY draws the same interface in terminal cells and uses the host’s mouse
protocol. `--text` selects cells explicitly and `--drm` requires direct
graphics. On NixOS, the checkout launchers use the bundled Nix shell when
they need graphics and the system profile lacks FreeType headers. For a
preview, either command accepts `--snapshot 112x32` and an optional
`--ppm preview.ppm` to render pixels with FreeType.

Video uses `mpv` and `ffmpeg`. Online YHWH songs also use `yt-dlp`. PDF
preview and search use Poppler. **Ctrl+Shift+Alt+R** records the workspace
in a graphics build with FFmpeg. Recordings go to `~/Videos` or the
directory set by `yhwh_recordings_directory`.

## Shared shell startup

Both clients source `~/.bashrc`, then `~/.bshrc`, followed by YHWH prefix
profiles and Bash rc files, from system to user to directory scope. A file
named by `YHWH_RC` or passed with `--rc FILE` is sourced last. The same
files can define aliases and functions for the embedded Bash. The app
reads `yhwh_` variables and the `yhwh_keys` Bash array, including values
computed at startup. Put preferences needed by the app before an
interactive-only guard in `~/.bashrc`, or in `~/.bshrc`.

```bash
yhwh_theme=light
yhwh_terminal=true
yhwh_shell_first=true
yhwh_terminal_font_size=18
yhwh_terminal_scrollback=5000
yhwh_mouse_sensitivity=175
yhwh_editor_mode=vim
yhwh_keys+=(
  'ctrl/alt/k hotkeys'
  'ctrl/shift/e toggle-files'
  'alt/up parent files'
)
```

`yhwh_editor_mode` accepts `vim`, `plain`, `emacs`, `nano`, and `auto`.
Assign `yhwh_terminal_font` to a font file or `yhwh_mouse=false` to disable
mouse events. Set `yhwh_keys_directory=etc/keys` in your rc if you already
keep executable bindings in prefix key directories. See the
[keyboard reference](../../doc/keys.md) for bindings
and [Shaddai’s guide](../../doc/tty.md) for workspace controls.
