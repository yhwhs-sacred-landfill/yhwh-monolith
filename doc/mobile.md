# Mobile application invariants

Android and iOS are native Capacitor shells around the shared YHWH renderer,
editor and models. Shared UI, Inbox logic, letter text, and attachments flow into
both mobile builds from the same sources as the desktop app.

All new features must reach all app versions to the extent possible and
practical. Platform-specific exceptions must be documented in
`src/yhwh-mobile/README.md` and surfaced as unavailable, never as a
successful no-op. The source-level requirement also lives in `src/AGENTS.md`.

Mobile documents remain ordinary files. Autosave defaults on, with explicit
Save and Save as available. Concurrent file changes pause saving for review.
Trash stores recoverable files in each storage location's `.Trash` directory.
Files and the Initial share the same OS-granted directories and platform
import/share interfaces. Native processes and Bash integration use the desktop.
On Android, opening a saved document externally gives a system viewer
read access to that file. If Android has no viewer, YHWH opens the share
sheet. The explicit Export or share action always opens the share sheet.
iOS uses its share sheet to open saved documents in other apps.
Android opens in primary shared storage once the user grants access, with
`/sdcard` as home. **App files** opens the existing workspace at `/`.
When shared storage is unavailable, the app opens there in Samuel mode.
iOS uses its Files-visible Documents home and mounts folders chosen in Files
for editing in place. Android with shared storage, iOS, and the browser preview
offer the shared levels and default to Genesis.

Feature inheritance means rebuilding and distributing a new mobile release.
It does not imply automatic application updates or file synchronization.

`make android-apk` builds, syncs, and verifies the current shared UI before
compiling and copying the debug APK to `var/tmp/yhwh/mobile/yhwh-debug.apk`. On
NixOS it supplies the repository's mobile Nix toolchain, including native
aapt2, when the caller has no configured SDK. A failed
native build must fail the target before copying an APK from an earlier build.

`make android-run` is the regular connected-device workflow: check adb before
building, build the current APK, install with data retained, then restart the
app to load the new code. Each step must succeed before the next runs. Respect
adb's `ANDROID_SERIAL` selection and keep that device for install and launch.
With no explicit serial, select the sole online authorized device.
This workflow needs no Android Studio, emulator or store account. It must not
uninstall the app or clear the phone's workspace to deploy an update.
On a signature mismatch, the target builds and opens YHWH Dev alongside the
original installation. The two package IDs have separate workspaces. Set
`YHWH_ANDROID_SIDE_BY_SIDE=1` to deploy directly to YHWH Dev.

Open the Initial from logos, or use **Add name** and **Places** from the mobile menu.
The same place and thing types are available on desktop. Enabled places are
saved in app storage for Initial discovery. Files remain available through
their normal folders. The Initial supports aliases, a typed prompt, and
ordinary file commands. See [Initial](initial.md).

Mobile chat keeps local YHWH replies. For live Codex or Lord, open YHWH on
your computer and use its terminal.
