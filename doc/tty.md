# Shaddai

From the repository root, `make tty` opens the Python workspace in your
terminal. Use `make tty OPEN=PATH` to open a directory or file, `make tty-build`
to build the console diagnostic and renderer, and `make tty-check` to run the
PTY tests.

**F1 Help** opens the scrollable key guide from any pane. In Files, `:help`
and `:keys` open the same guide. F12 opens the searchable Hotkeys list. Esc returns
to where you were.
**Alt+P Commands** searches workspace actions from any pane. Type part of an
action's name, choose with the arrow keys, and press Enter. **Ctrl+,** opens
Settings. **F10**, **Ctrl+Q**, or **Quit** in the header exits Shaddai. In
Files, `q` and `:quit` also work.

- **Files.** Use the arrow keys or `h/j/k/l` to browse, Enter to open a file or
  enter a directory, Space to unfold a folder, and `/` to filter the listing.
  Choose **Files: Icon view** or **Files: List view** from Commands. Ctrl+A selects visible
  files and folders. Enter opens a multiple selection in separate tabs.
  Press `e` to open the selected file in Vim in Files. The built-in editor
  opens in Vim Normal mode by default. Press `i` to insert text and Esc to
  return to Normal. Use `v` to select, `/` to search, `u` to undo, and Ctrl+R
  to redo. **Settings → Files and editor → Editor keys** offers Vim, Plain,
  Emacs, Nano, and Auto. Choose Plain for direct typing with workspace shortcuts.
- **Focus.** Ctrl+H/J/K/L moves within Files and the default editor.
  Alt+H/J/K/L moves between panes. F6 and Shift+F6 cycle visible panes.
  Ctrl+Alt+1/2/3 opens Editor, Files, or Terminal. Plain Tab completes
  commands and paths in the shell.
- **Tabs and editing.** Workspace tabs sit just below the Shaddai header,
  above Files and the main pane, even when a pane is maximized. Ctrl+1–9 and
  Alt+1–9 select them from left to right. Click **+** to open a tab and **×**
  to close the tab beside it. Middle-click also closes a tab. Drag a tab to the
  marked gap to reorder it when mouse input is enabled. Press Esc or release
  outside the tab bar to cancel. Ctrl+T opens a tab, Ctrl+W closes it, and
  Ctrl+Shift+T reopens a closed document tab. Ctrl+O opens a file into the
  active tab. Ctrl+S saves and Ctrl+Shift+S opens Save As. In Markdown,
  Ctrl+E switches Source and Live Preview and Alt+R opens or leaves Reading.
  Markdown formatting and line movement use the desktop's CodeMirror
  commands when the shared JavaScript dependencies are installed.
- **Layout.** Ctrl+Shift+E toggles Files and Ctrl+Shift+B shows or hides the
  maximized terminal. Each pane keeps its own state. Ctrl+Shift+F hides both
  panes and restores their previous layout on the next press. F3 toggles Files,
  F4 toggles the terminal at its split height, and Alt+Enter maximizes or restores
  the focused pane. A hidden shell keeps running. Alt+Shift+T opens another shell,
  and Alt+`[` and Alt+`]` switch shell tabs while Terminal has focus.
- **Programs.** Press Alt+X to run a command in whichever pane has focus.
  In Files, `:run COMMAND` does the same. The program can be interactive or
  use pipes and redirects. Switch panes with Alt+H/J/K/L while it runs. Alt+W
  closes the program and restores the pane. Completed commands leave their
  output visible until you press Enter or `q`. Full-screen programs such as Vim
  return to the pane on a successful exit.

The file manager stays on the left and the terminal docks under the editor.
The expanded file manager shows a Ranger-style listing with a file preview and
a Places column when the terminal is wide enough. Use Alt+Shift+H/J/K/L to
move an open divider. **Settings → Pane sizing** specifies the step in pixels,
which Shaddai rounds to cells. The outer terminal supplies the actual key
sequences. Ctrl+number requires distinct modified key sequences, such as
CSI-u or modifyOtherKeys. The project's NixOS console keymap sends CSI-u for
Ctrl+Shift+B, E, and F. With other Linux console keymaps, F3 and F4 toggle the
individual panes and Alt+P opens the command palette for the focus area toggle.
A mouse click opens a file or unfolds and selects a directory. A second click
on the same directory or Enter enters it. Ctrl-click toggles a selection,
Shift-click selects a range, and right-click opens the row menu. The editor
and shell support drag selection. A numbered console uses the host's GPM
service. A PTY uses the outer terminal's mouse protocol. Settings → Appearance
can toggle mouse input and change the theme.

The Terminal pane header contains **Terminal**, **Initial**, and **Eternal**.
In a narrow pane, choose the mode from the current mode's menu. Shell tabs
sit below the header. Use **+** to start a shell or **×** to close a shell.
**Initial** opens the shared interpreter with a typed command prompt.
`:initial` opens it from Files. It
reads `~/.initialrc` and Logos in `~/bin`, and runs the same pipelines as the
graphical Initial.
PDFs can open in the system viewer or show selectable text through `pdftotext`.

## Video and pixel demos

Open **YHWH songs** from Commands or the arrow beside the play button. The
playlist opens in the main pane. Use `j`/`k` or the arrow keys and Enter to
play a track. Online songs require mpv and yt-dlp. **Astounding** is bundled
and plays offline through mpv.

Choose **Video** in Shaddai's header for playback help. Enter on a local video
or image to open it, or enter `:play "first clip.mp4" second.mkv` in Files. From
a shell, put `shaddai` on `PATH` and pass as many paths as you want.

```sh
shaddai play -- first.mp4 second.mkv
find . -name '*.mp4' -print0 | xargs -0 -r shaddai play --
```

In a Shaddai shell, another `shaddai play` command appends files while the
player is open. Opening a video installs `mpv` through an available package
manager if needed. Linux consoles use DRM pixels when available with terminal
colors as a fallback. The **Pixel demos** command or `:demo` opens a desktop
scene and a set of color ramps in the same player.

Press Space to pause, `n` or `p` to change files, and `q` or Esc to close the
player. Left and Right seek by 5 seconds. Add Shift for 3 seconds, Alt for 10
seconds, Ctrl for 60 seconds, or Ctrl+Alt for 5 minutes. Use `h/l`, `j/k`, or
`H/L` for the 3, 10, and 60 second jumps if your console keymap limits modified
arrows. Ctrl+Up/Down adjusts volume. Customize
the bindings in `etc/mpv-input.conf` under your Shaddai config prefix.

## Graphical console

From an active Linux virtual console, `yhwh tty` draws the workspace directly
through DRM/KMS at the display's current resolution, with antialiased text
and a smooth cursor. Files, editing, shell tabs, mouse input, and the usual
shortcuts work in this mode. The cursor moves in pixels and clicks use its
visible position. `vision` from the embedded shell borrows the display and
returns it on exit.

**Settings → Appearance → Mouse sensitivity** sets the graphical console's
pointer speed. Choose a preset or enter a whole percentage from 50% to 400%.
The default is 200%, twice the previous speed. Changes apply immediately and
are saved as `mouse_sensitivity` under `[ui]` in Shaddai's configuration.
Terminal emulators control their own pointer speed.

If direct graphics are unavailable, Shaddai tries mpv's DRM output and then
the character-cell interface. Use `yhwh tty --text` to start in that interface.
Shaddai also uses it when launched inside a terminal emulator.

## Screen recording

Press **Ctrl+Shift+Alt+R** to record the whole Shaddai workspace and its
embedded programs. A red dot appears at the lower left while recording.
Press the shortcut again to save the MP4 in the XDG Videos directory or
`~/Videos`. Shaddai also saves when it exits or hands the console to a
foreground program. Text mode records a rendering of the character grid.
Recording uses FFmpeg with PulseAudio or PipeWire's PulseAudio-compatible
server and captures the default audio output.

A numbered Linux console needs a keymap that sends `ESC [ 114 ; 8 u` for
the chord. The project's NixOS console keymap includes this binding. Use
`:record` or **Toggle screen recording** in Commands on other keymaps or
terminals that consume the chord.

## Console fonts

On a numbered Linux console, use F7 and F8 or **Browse console fonts** in
Settings to change the kernel console's bitmap font. To use antialiased fonts
from a console with FbTerm and an accessible framebuffer, run
`shaddai --smooth --font-size 18`.

## Directories and configuration

The file bar shows `~`, `@`, and `/`, alongside the menu for assigning
directories. **Add name** creates places and things from Files or the Initial.
**Places** opens or changes the enabled prefix list. The `/` action opens an
ordinary directory as a folder root. Type `:` in Files or in Vim Normal mode
for a command line. Tab completes names and paths in commands such as `:open`,
`:cd`, and `:edit`. Shift+Tab steps backward through matches. Try `:commands`
or `:settings` for workspace controls. In the editor, `:w` saves, `:q` closes
the tab, and `:wq` saves and closes. `:!COMMAND` runs in
the embedded shell, so aliases, functions and exports remain in that shell.
Bash reads `~/.bashrc`, `~/.bshrc`, and the Root Enterprise setup when
available. If a shell shortcut changes directory, Files follows it. Browsing
to a folder in Files updates Bash at its prompt.
The **--prefix** menu opens the
real `bin`, `lib`, `etc`, `etc/profile`, and `~/.bashrc`, or prints
`PATH`. Use **Settings → Terminal → Focus shell at startup** or
`yhwh_shell_first=true` in `etc/profile` to land directly in the shell.

A normal launch uses your current directory. Use `shaddai --launcher` for
launcher shortcuts. It opens the global **Settings → Files and editor → Default
directory**, which defaults to your home directory and is shared with desktop.

Use **YHWH-ness · levels and upgrades** in the command palette to switch levels,
read the welcome passages, or try the Pro and Elite previews. The terminal
reader links to the original Nietzsche Family Circus. The palette uses the
same level copy and Stripe guide as the desktop.

Choose **Eternal** in the Terminal header or command palette, or type
`:eternal` from Files. It opens the configured backend in the current folder.
Press `Ctrl+?` for shortcuts and key configuration when your terminal sends
the chord, or use F1 for the key guide. Press `/` at an empty prompt or
`Ctrl+/` for `/name` and `/place`. A name opens a skill in the editor.
A place can be an ordinary directory or a Unix prefix.
Choose **Terminal** to return to the shell while Eternal keeps running.
Alt+Enter maximizes the pane and Alt+W closes the session.
**Settings → Eternal** sets the backend agent, permissions, and reasoning.
The defaults are Codex, YOLO mode, and Maximum. Genesis is regular-user
YOLO and Exodus is root YOLO. Samuel runs Codex under the selected sandbox.
OS confinement forces read-only Samuel.
**Saved conversations** opens older Shaddai transcripts from the current folder.

Shaddai has its own [package and install guide](../lib/shaddai/README.md).
The package also provides the `el-shaddai` launcher.
The prefix includes `yhwh-tty`. Use `yhwh tty [PATH]`, `yhwh shaddai [PATH]`,
or `YHWH_INTERFACE=tty yhwh open [PATH]`.

Clients share YHWH prefix files and executable [key bindings](keys.md).
Use ordinary Bash assignments such as `yhwh_autosave=true` in `~/.bshrc` or
`etc/profile`. To use an existing Bash startup file from every Unix client,
set `yhwh_bashrc_file="$HOME/src/exec/etc/bashrc"` in a prefix profile.
Shaddai-specific settings such as console fonts can still use
`~/.config/shaddai/etc/config.toml`. Set `mode = "plain"` under `[editor]`
there for direct typing, or use `mode = "auto"` to follow `$EDITOR`.

From a Shaddai shell, `shaddai PATH` sends the path back
to the current tab through `YHWH_TTY_SOCKET`. With YHWH available, `yhwh open PATH`
uses the same route.

To try another client, put an executable `yhwh-NAME` on `PATH` and run
`YHWH_INTERFACE=NAME yhwh open PATH`. The client receives the arguments and
uses the caller's working directory and standard streams.

Earlier TTY recovery buffers and word edits are in `state-tty/session.json`
under your YHWH config directory, or in `$YHWH_TTY_DATA_DIR/session.json`.
