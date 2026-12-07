# shdi · שדי

`shdi` is YHWH’s native C terminal workspace. It opens the supplied directory or
file with the same arrangement as the graphical app. Files reads the local
filesystem, the center pane holds documents and media, and each workspace tab
keeps its own shells and pane sizes.

```sh
make shdi-build
bin/shdi ~/Documents
```

On NixOS, build the optional antialiased renderer with
`nix-shell lib/shdi/shell.nix --run 'make shdi-build SHDI_RASTER=1'`. `shdi`
can use DRM/KMS on the active Linux console when it can open the display.
`shdi --text` selects the character-cell renderer in any terminal. A graphics
build also supports `shdi --snapshot 112x32 --ppm preview.ppm` for a still image.

Video uses `mpv` and `ffmpeg`. Image previews use `ffmpeg`. PDF preview and
text search use Poppler tools. Streamed YHWH songs use `mpv` with `yt-dlp`.
**Ctrl+Shift+Alt+R** records the workspace in a graphics build with `ffmpeg`.
Recordings go to `~/Videos` or the directory set by `yhwh_recordings_directory`.

## Shared keyboard preferences

Put literal chord and action pairs in your `~/.bshrc`. Electron, Binnamon’s YHWH
workspace, and `shdi` read these pairs. The same file can also carry ordinary
shell functions, aliases, and exports for the embedded Bash. Shipped key
definitions and directory-scoped overrides follow the [keyboard reference](../../doc/keys.md).

```bash
yhwh_keys=(
  'ctrl/alt/k hotkeys'
  'ctrl/shift/e toggle-files'
  'alt/up parent files'
)
export yhwh_theme=light
export yhwh_genesis_background=wadi-el-hol
```

Use **F5** to reload. **F12** shows the resolved chords. Each chord names an
action, with an optional pane such as `files`, `editor`, `terminal`, or `video`.
The host terminal or window manager must deliver a chord before `shdi` can
handle it. CSI-u and xterm modifyOtherKeys distinguish chords that otherwise
arrive as the same character.

**F6** and **Shift+F6** cycle through Files, Terminal, and the main pane.
**Ctrl+B** cycles the terminal through hidden, split, and maximized, and formats
bold in a Markdown editor. **Alt+Enter** maximizes the focused pane. Drag a
divider or use **Alt+Shift+H/J/K/L** to resize it. **Ctrl+P** opens Commands and
**F10** quits.

Run `make shdi-check` for the PTY and renderer tests. The Shaddai launcher remains
available as `shaddai`.
