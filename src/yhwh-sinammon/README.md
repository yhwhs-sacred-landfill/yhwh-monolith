# Sinammon

Sinammon is the YHWH workspace and shell in a standalone GTK 3 app for Linux.
The native window uses Cinnamon's CJS JavaScript runtime and GObject
Introspection. WebKitGTK displays the shared YHWH HTML, JavaScript, and CSS.
The shell, filesystem, settings, and PTY operations use the same Node backend
as the Electron and Three interfaces.

## Install and open

```sh
make sinammon-install          # adds Sinammon to the current user's desktop menu
make sinammon OPEN=README.md    # opens from the terminal
bin/yhwh open sinammon .   # from the checkout root
make sinammon-check            # checks runtime, build, bridge and installer
```

Sinammon needs **CJS**, **GTK 3**, **WebKitGTK 4.1** (WebKitGTK 2.40 or newer),
and the checkout's Node dependencies. GStreamer plugins provide video codecs.
On NixOS, the launcher can find CJS and WebKitGTK in an existing Nix store.
Use `SINAMMON_CJS` or `GI_TYPELIB_PATH` to select a custom installation.
`bin/sinammon --check-runtime` checks those dependencies without a display.
The title-bar song player streams in the background using `mpv` and `yt-dlp`
on the launcher’s `PATH`.

The menu entry lives in `$XDG_DATA_HOME/applications` (default
`~/.local/share/applications`) and follows this checkout. It opens the
**Default directory** from YHWH's settings. A command-line launch uses the
calling directory or the supplied path. Calling `yhwh open FILE` inside
Sinammon's integrated terminal opens the file in that terminal's tab.

## Change the shell and its interface

Sinammon inherits the launcher environment and uses the same
[YHWH prefix and keyboard files](../../doc/keys.md) as the desktop app.
For example, create these two files in a workspace to give that directory and
its children a different interface stylesheet.

```text
.yhwh/etc/profile
.yhwh/interface.css
```

```sh
# .yhwh/etc/profile
yhwh_stylesheet=interface.css
```

Use **Settings → Advanced → Reload** after editing the profile or stylesheet.
The same prefix can hold `etc/keys`, Bash startup and completion files, and
folder actions. Executables, shell functions, and aliases from the live shell
are available in the Initial. Shared configuration is separate from local
window and reading state, which lives in `state-sinammon` under the YHWH
configuration directory. Set `SINAMMON_DATA_DIR` to choose another state
directory.

Changes to shared features, styles, and built-in content reach Sinammon the
next time it starts. The launcher rebuilds its web bundle from the checkout
when shared inputs change. The Android and iOS build hooks package those same
shared sources during a device build. Installed phones and tablets receive
changes when they install a fresh build. Their Initial runs inside app storage,
with in-app commands, local CSS, and [mobile host capabilities](../yhwh-mobile/README.md).
