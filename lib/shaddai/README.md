# Shaddai

Shaddai opens a terminal workspace with Files, an editor, shell tabs, and
media playback. Its science-fiction frame and navigation grid appear in
PTYs and on numbered Linux consoles. An active console uses DRM/KMS and
antialiased text when available. Shaddai shares its C runtime with Shdi.

```sh
make tty OPEN=~/Documents
make tty-build
make tty-check
```

Use **F1** for Help, **Alt+P** for Commands, and **F10** to quit. **F6** and
**Shift+F6** move among panes. **Alt+X** runs a command in the focused pane
and **Alt+W** closes it. `shaddai play -- FILE ...` opens a media playlist.
Use `shaddai --text` to force character cells on a console.

Set preferences and keybindings in your existing Bash startup files. Set
`yhwh_editor_mode=plain` for direct typing or leave the default Vim mode.
Use **F5** to reload after editing the rc. See the
[shared runtime and configuration guide](../shdi/README.md) and
[Shaddai workspace guide](../../doc/tty.md).
