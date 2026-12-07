# YHWH for Android, iPhone and iPad

Native Capacitor 8 projects wrap the **same renderer** used by the desktop app.
The mobile entry point imports `../yhwh-default/src/renderer.js` directly, along
with its CodeMirror editor, Markdown, commands, verse UI and bundled plugin.
The build also reads the desktop HTML, styles, themes, fonts and character copy.
`lib/verse-library.cjs`, `lib/verse-reference.cjs` and `lib/file-type.cjs` are
platform-independent models used by desktop and mobile.

The touch layout follows [Obsidian mobile](https://obsidian.md/help/mobile): a
file drawer with edge-swipe navigation, bottom navigation, create/find-note
sheet, tab counter and switcher, ribbon actions in a menu, and an editing
toolbar above the keyboard. Tablets retain a wider layout and visible tab strip.
Safe areas, portrait/landscape layouts and keyboard viewport changes are handled.
When Android or iOS delivers a middle click from a pointing device, web links
use the same platform browser as a tap and links to other local documents open
a new YHWH tab.

Tap **logos** for app-workspace aliases and scripts. Choose **Open Initial** to open the [Initial](../../doc/initial.md). The programmable shell supports typed commands, on-screen gestures, Unicode Letters, reusable Logos, a draggable 5×5 script grid,
versioned rc/script files and live or fixed graphical file tabs. Desktop and
Three share the shell and can switch to it from the terminal header.
Files also shares the desktop keyboard behavior, including Left to fold an
open directory. Ghostty appearance and host shell synchronization apply to
desktop PTYs. Mobile logos reads its commands from the app workspace.
On Linux, QDE can embed the system terminal emulator.
Opening a tab's Unix shell in a separate system terminal requires Linux or macOS.
Android and iOS provide the Initial and local Eternal conversations in the app.
The Initial offers `getat` and `setat` for the current tab across accessible folders.
The host session registry used by `yhwh ps` is outside the mobile sandbox.
Shdi and Shaddai use the Unix host’s PTY and Linux virtual console backends.
Mobile continues to provide the Initial inside its app workspace.

## Feature inheritance is required

**All new features should be added to all versions of the app to the extent
possible and practical.** Prefer shared code. For native work, add Android and
iOS adapters together, or document the exact platform restriction here and
provide an explicit unavailable result in the app. The same rule is recorded in
`src/AGENTS.md` and `doc/mobile.md` at the vault root.
The mobile tests compare adapters against `lib/bridge-contract.cjs`; adding a
core operation requires an explicit mobile implementation or limitation.

Shared source changes, including Inbox logic, letters, and attachments, are
automatically included in the next native build. Device installations receive
those changes when the new build is installed.

Desktop Eternal opens interactive Codex or Claude Code in a terminal pane.
Android and iOS use the shared chat view for offline workspace help and keep
local conversation history. Tap **Commands** for `/name` and `/place`, or
**Shortcuts** to review and configure hardware keys. With a hardware keyboard,
`Ctrl+/` opens Commands and `Ctrl+?` opens Shortcuts when the host delivers
the chord. **Desktop Eternal guide** shows how to start an agent on your computer.

## Build and run

Run these from the vault root or `src/`:

```sh
make deps
make mobile-build     # bundles the shared core into var/tmp/yhwh/mobile/ui
make mobile-check     # behavioral tests and phone/tablet browser workflows
make mobile-sync      # rebuilds and cap syncs BOTH checked-in native projects
make android          # sync Android, then open Android Studio
make android-apk      # sync and compile a debug APK; sets up the toolchain on NixOS
make android-run      # rebuild, install and open on your adb-connected phone
make ios              # sync iOS, then open Xcode on macOS
```

One root npm lockfile owns all dependencies. The equivalent npm scripts are
`mobile:build`, `mobile:check`, `mobile:sync`, `android` and `ios`. The mobile UI
also builds during `make build` and is checked during `make check`.

The checked-in projects are `android/` and `ios/App/App.xcodeproj`. The root
`src/capacitor.config.json` points to both. Generated web copies, SDK paths,
build outputs and signing secrets stay out of version control. Do not edit
the copied JavaScript under native `assets/public` or `App/public`.
Gradle's `preBuild` and Xcode's first build phase also rebuild and copy the
shared UI before Run/Archive, so IDE builds inherit source changes automatically.
Each build produces a fresh UI tree. Native preparation verifies its files after
Capacitor copies them.
They require the root npm dependencies and Node on PATH (`YHWH_NODE` overrides
the executable). After adding/upgrading native plugins, run `make mobile-sync`
to update the native dependency projects as well.

For an APK after `make mobile-sync`:

```sh
cd src/yhwh-mobile/android
./gradlew assembleDebug
# app/build/outputs/apk/debug/app-debug.apk
```

`make android-apk` also copies the result to
`var/tmp/yhwh/mobile/yhwh-debug.apk` for installation or sharing.

Android requires Android Studio 2025.2.1+, its JDK 21, SDK platform 36 and build
tools. Minimum Android API is 24; the app requires WebView 110+. On iOS use
macOS with Xcode 26+; the app targets iOS/iPadOS 16+. Swift Package Manager
resolves native plugins without CocoaPods. See the official
[environment setup](https://capacitorjs.com/docs/getting-started/environment-setup).
Select an Apple development team in Xcode for a physical device. Use Android
Studio's signed bundle workflow or Xcode Archive for release distribution;
keystores, provisioning and store accounts are supplied by the app owner.

On NixOS, `make android-apk` runs Gradle in `shell.nix` when
`ANDROID_HOME` and `ANDROID_SDK_ROOT` are both unset. The shell
supplies JDK 21, the Android SDK and a native aapt2 without changing the system
profile. Java and the SDK do not need to be installed in the calling shell.
Set `ANDROID_HOME` to use an existing compatible SDK and JDK 21.
For an interactive native development environment, from the vault root:

```sh
nix-shell src/yhwh-mobile/shell.nix
```

The shell's SDK composition accepts the Android SDK license and downloads the
needed packages into the Nix store. It excludes emulators and system images.

### Test on a connected Android phone

From the vault root, with the phone unlocked and USB debugging authorized:

```sh
make android-run
```

Repeat this after source changes. It checks the adb connection before building,
rebuilds the shared UI and debug APK, installs it while keeping app data, and
checks that YHWH restarts on the same device. Nix can supply the build toolchain on NixOS.
Android Studio, an emulator and a store account are not needed for this workflow.
The first build may download dependencies; later builds reuse the Nix and Gradle
caches. This installs bundled code, so the app also runs unplugged; it is not a
live-reload server.

If several devices are connected, select one with
`ANDROID_SERIAL=SERIAL make android-run`, using its serial from `adb devices -l`.
With no explicit serial, the only device listed as `device` is selected.
Set `ADB=/path/to/adb` to select a particular platform-tools installation. If
`adb` is missing from `PATH`, the target also checks the configured Android SDK.

If Android reports a signature mismatch, `make android-run` builds, installs and
opens **YHWH Dev** (`com.thedynamiclinker.yhwh.dev`) alongside the existing
installation. The existing workspace stays with the original app. Resume a
development workspace directly with `make android-run YHWH_ANDROID_SIDE_BY_SIDE=1`.
An in-place update of the original app requires its original signing key.

The equivalent individual steps are:

```sh
make android-apk
adb devices -l
adb install -r var/tmp/yhwh/mobile/yhwh-debug.apk
adb shell am start -n com.thedynamiclinker.yhwh/.MainActivity
```

The phone should appear with status `device`. If more than one device is
connected, add `-s SERIAL` after `adb` in the install and launch commands,
using the phone's serial from `adb devices -l`. Omit the leading `src/` in
the APK path when running from the application directory. `install -r`
updates an existing installation while retaining its data.

On a fresh install, choose **Grant shared storage access…** in Files and
toggle **Allow access to manage all files** in Android settings. Return to YHWH
and confirm Files opens in `/sdcard` in Genesis on a new profile. Create a
Markdown note in Documents, save it, then open it in the phone's other file
manager. Make an external edit and confirm YHWH reports a save conflict.
Try a folder rename, a move to App files, opening an image, and sharing a note.
Switch tabs, rotate the phone, then relaunch it to confirm the note persists.

If the app crashes, capture the crash log with `adb logcat -b crash -d`.
For WebView UI errors, open `chrome://inspect/#devices` in desktop Chrome/Chromium
while the debug app is running and select **inspect** under YHWH's WebView.
See the official [adb documentation](https://developer.android.com/tools/adb)
for installation, device selection and activity launch commands.

For a simulator build on a Mac:

```sh
xcodebuild -project src/yhwh-mobile/ios/App/App.xcodeproj \
  -scheme App -configuration Debug -sdk iphonesimulator \
  -destination 'generic/platform=iOS Simulator' CODE_SIGNING_ALLOWED=NO build
```

The native launcher icons use the same bold 山 as desktop. Android provides
round and adaptive variants, and iOS applies its own mask. The shared interface
shows the full 山三 mark alongside the Paleo-Hebrew name on Welcome and About YHWH.
Regenerate the checked-in desktop and native exports together with
`node src/tools/icons.cjs` from the vault root (ImageMagick required only for
regeneration). The iOS project includes
the timestamp privacy declaration for app documents and folders granted through
Files. Android's file provider grants read access to individual files selected
for opening or sharing.

## Platform boundary and current parity

| Feature | Android and iOS behavior |
| --- | --- |
| Tabs | Drag a grip in the Tabs sheet to the highlighted gap above or below another tab. The list scrolls near its top and bottom edges. Tap the grip for Move up and Move down. Ctrl+1–9 and Alt+1–9 follow the new order when the hardware keyboard delivers those chords. The sheet lists YHWH workspace tabs. Other apps open through the system. Close the selected tab from the tab sheet or with a keyboard shortcut to select its right neighbor. The rightmost tab falls back to its left neighbor. Closing a background tab keeps the selection, and closing the last tab opens Welcome. |
| Editor, syntax, Markdown, formatting, themes | Shared Everforest editor with Live Preview, Source and Reading. The toolbar has Auto highlighting, language overrides, and Why? for explanations. Automatic detection uses filenames and file contents. Tap a link label to edit or choose Open link at cursor to follow it. Extensionless vocabulary notes open in Reading, where a tap follows the link. A folder opened as `/` supplies the root for wiki links. |
| Commands, tabs, settings, inbox, character copy | Shared UI; native settings and copy overrides persist privately |
| Profile pictures | Settings → Profiles customizes the User and Root pictures on this device. Mobile uses the User picture. |
| NSH guide | Menu → Help and shortcuts → NSH guide opens the bundled offline guide. Tap a word to follow its definition. Desktop Eternal guide opens its agent chapter. |
| Dictionary scopes | Menu → Help and shortcuts → Dictionary scopes explains the shared vocabulary. Extensionless notes show one definition per line and label lines ending in `@ [scope]` in Reading. Source keeps the original text editable. |
| YHWH Alarm (Ten Is Time) | Elarm and Mo Sleep live in the standalone Android alarm clock, which uses Android’s exact-alarm and lock-screen APIs. [Build and run YHWH Alarm](../ten-is-time/README.md) |
| New Human School | Menu → Commands opens the bundled offline quiz or cards in the current workspace folder. The native app uses the shared quiz view. |
| YHWH Emails | Local Inbox letters earned by discovery, foreground use, and reading milestones. **YHWH's sources** opens the quotation and any published commentary. Use Mail settings to block the sender. In ιχ, **All emails** previews letters for every YHWH-ness level. [Inbox rules](../../doc/presence.md) |
| YHWH merch | About YHWH and Settings → Presence use the shared setup guides and keep each storefront URL and checklist on this installation. Signup, dashboards, help, and storefronts open in the platform’s in-app browser sheet. Enter details and verification codes on the provider page. Electron’s embedded provider form filling and TLS IMAP verification need the desktop host. |
| YHWH needs a house | The reminder at the bottom of Menu opens the shared checklist for GoDaddy, Cloudflare, both domains, and a hosting plan after Obsidian Publish. Mobile uses the provider dashboards and keeps checklist progress and hosting choices on this installation. Token verification and keyring storage are available through Electron. |
| YHWH-ness and upgrade preview | Android with shared access, iOS, and the browser preview default to Genesis and offer Dawkins, Nietzsche, Genesis, and Exodus. Android uses Samuel while shared storage is unavailable. Genesis shows the Wadi el-Hol inscriptions. Exodus preview shows the Sinai ridge with its pillars. Settings → Appearance → Genesis background offers Cuneiform, and Settings → Presence → Genesis inscription reveals the English. 曰 (Yue) is the reversible YHWH Pro preview and calls the reader Josh. Root privileges and the first-root scene use the desktop host. |
| YHWH songs | Open **YHWH songs** next to the player and tap a song in the main pane. The player supports play, pause, seek, repeat all, repeat one, and shuffle. **Stop YHWH songs** is in Commands. Drag the left grip to resize the seek bar. The OS manages background audio. Put MP3s in `YHWH Songs` at the app’s file root and name them after their [catalog IDs](../../etc/default/songs.json), such as `genesis.mp3` or `chandelier.mp3`. The video button opens YouTube songs in the browser sheet. **Astounding** is bundled for offline playback and its video opens in the main pane. Its recurring Genesis letter opens the same viewer. |
| Getting Root and LD / LM | Shared illustrated local Inbox letters. Genesis and Exodus can open the pitch in About YHWH and copy the example. Running its commands requires a Unix host with Lord installed. |
| 曰 night letters | Shared ordered inbox sequence, local 22:00–06:00 delivery during use, five-minute spacing and a Wiktionary link opened by the native browser |
| `seedis` midnight letter | Shared local 00:00 delivery, To/CC/BCC, editable Markdown, footnote and bundled offline attachment; requires the visible app, with no late catch-up or OS background service |
| Abe’s profile-picture letters | Arrive on earned milestones in Genesis. Select Genesis in **Inbox → All emails** in ιχ to preview the letters with their offline attachments. |
| Chapter/verse navigation and commentary | Shared UI and model, bundled offline library, persistent private edits |
| Files, folders, move, rename, copy, autosave, explicit save, conflicts | Tap a file to open it. Tap a folder once to unfold it and again to enter. Use the Files toolbar to switch views. Hold a file or folder for 450 ms to drag it onto a destination, or use the Move to folder picker. The native Filesystem adapter retains UTF-8 and newlines and detects same-timestamp content changes. |
| Trash | Moves into the hidden `.Trash` at the root of the file's storage location. Enable hidden files to recover. |
| `grep` and `sed` | From the menu, search accessible paths or file contents with bundled PCRE2 and `find` filters. The device scanner skips individual files above 4 MiB, and timestamp filters depend on metadata the storage provider supplies. To bulk rename, use **Select in Files**, mark items, and review the before and after names in **sed** before tapping **Rename**. |
| Import / export / share | System file picker imports copies; native share sheet exports saved files; browser preview downloads |
| Focus area and fullscreen | Ctrl+Shift+F hides or restores Files on a hardware keyboard. Ctrl+Shift+B opens the Initial. Native app content fills the window and respects safe areas. The OS manages the status and navigation controls. |
| Screen recording | Android and iOS provide their own system screen recorders. YHWH’s recording command and hardware shortcut show that desktop capture requires a desktop session. |
| Benammon desktop | The interactive Nemo desktop in the focus pane uses Cinnamon’s X11 desktop integration. New tabs open the shared Welcome page on Android and iOS. |
| Images, video, PDFs, and attachments | Shared viewers fit, zoom, pan, rotate, and browse images, play and seek video, and scroll, search, and navigate PDFs. The video controls appear with a tap and support the desktop shortcuts on hardware keyboards. When the WebView reserves volume for the device, use the device’s volume controls. Native video and image formats depend on the device’s WebView. External opening uses a system viewer on Android with the share sheet as a fallback. iOS uses the share sheet. Other attachments and PDFs above 64 MiB go directly to the system opener. **Export or share** always uses the share sheet on a device. Browser previews download externally and load images and videos up to 64 MiB. |
| Keyboard focus | On a hardware keyboard, F6 and Shift+F6 cycle between visible workspace panes. The focused player handles its playback shortcuts. In Help and shortcuts, **Help rebinding recently triggered key combos** uses this session's shortcut history. Viewer controls also work by touch. The operating system may reserve some hardware-key chords. |
| Copy paths | Full YHWH path and path relative to the current directory. Shared Android paths use the `/sdcard` name. |
| Local Markdown images | Native WebView URLs for local files, including files in accessible shared folders. The Content Security Policy blocks remote images. |
| Background / resume | Refreshes directory listings on resume. unsaved buffers remain; recovery drafts survive WebView eviction where local storage is available |
| Plugins | Shared bundled hello-world plugin; arbitrary user JS plugins need a mobile distribution/trust design |
| Configuration | Native JSON settings with global/directory scopes, local CSS/backgrounds; Bash rc evaluation and rc editing require desktop |
| Terminal and Initial settings | Terminal explains that account login shells, `chsh`, and host startup files need a Unix host. It links to the Initial and Places for the app workspace. Initial includes a shortcut preference and shared Unix basics with commands to try in the app. |
| Installation prefix and diagnostics | Settings → Advanced shows the Unix host requirement. Android and iOS install via their native packages. Host `PREFIX`, `make install`, and the graphical launcher log require a Unix host outside the mobile sandbox. |
| Shared folders | Android uses the system grant for primary shared storage. iOS uses the Files picker for locally available folders from storage providers. Synchronization follows the chosen provider. |
| Initial · in-app shell | Tap **logos**, then **Open Initial** to use the shared Atomics, Builtins, Letters and Logos. Drag tiles into the 5×5 script grid and use Run for file writes or app actions. **Open folder as /** opens a folder view. The Initial’s `chroot` sets the current tab’s folder root. |
| Shell directories and prefix | Shared `~`, `@`, and `/` shortcuts. `@` is the tab’s working bookmark. `~` opens shared storage on Android when granted, or local documents on iOS and in the Android fallback. The Initial supports `cwat`, `cd @`, and editing files under `--prefix`, including `/.yhwh/etc/profile`. The Initial’s config, Words, and folder-menu actions stay in app files. Host startup files, hooks, and native PATH require a Unix host. |
| Places and names | **New file** creates and opens `Nameless` in the working directory and numbers subsequent copies. **Add name** and **Places** are in the menu. A civilized place has `bin`, `lib`, and `etc`. **Places** enables its `bin` for Initial script lookup on the device. The registry is `/.yhwh/etc/prefixes`. Bash imports and executable permissions require a Unix host. |
| Unix processes / PTYs | Mobile shell shortcuts open the Initial. Native PATH discovery, Bash startup, and interactive Codex require a Unix host process. |
| cvnt · Covenant | The command palette explains that the system root shell requires a Unix terminal with sudo. Android and iOS use the Initial interpreter. |
| Panel keys | On hardware keyboards, Alt+H focuses Files. Alt+Shift+H/L narrows or widens the drawer. Ctrl+B opens the Initial as a sheet. Ctrl+1–9 and Alt+1–9 select workspace tabs. Settings → Hotkeys edits bindings, and Pane sizing sets the step. |
| Eternal | Shared shortcuts, `/name`, `/place`, offline workspace help, and local History. The forms create the same files and directories as desktop. Live agent sessions require a desktop or Shaddai host. Direct mail delivery requires the desktop host. Electronic Mail opens a draft in the device’s mail app. |
| Folder roots | Optional per-tab navigation into an existing folder using **Open folder as /**. |
| Sinai books, Horeb books and Fan mail | The command palette opens the shared lists and quotes offline. Links open in the platform browser. Editing these lists requires the source checkout. The mounted Man/God worlds and their filesystem overlays require a desktop host. |
| Offerings | Piece Offering prepares an email draft in the device’s mail app for a file in the workspace. Attach the file yourself. Burnt Offering shows the shared setup guide. Set a public Stripe Payment Link in Settings → Advanced to open checkout from Burnt Offering or Seed funding. |
| Nietzsche Family Circus | The shared panel sits beside the top-right document controls. Native builds fetch and decode the next pairing over HTTPS in the background. The browser preview links to the original site. |
| Desktop source-copy editing and process quit/reveal | Require desktop services/files, with explicit unavailable results or mobile equivalents |
| Three / Shaddai / company rehearsal | Three uses the shared graphical renderer. Shaddai presents the shared Unix settings, bindings, and editing commands through the host terminal. Company rehearsal has its own interface. |

Android and iOS manage app minimization and termination through the system app
switcher. The desktop Quit confirmation covers local terminal jobs. Mobile Quit
directs users to the app switcher.

**Android.** On Android 11 and later, tap **Grant shared storage access…** in
Files to open the system's All files access screen. Android 7–10 uses the
storage permission dialog. With the grant, Files and `~` start in primary
shared storage, normally `/sdcard`, and can edit notes and manage ordinary
folders such as Documents and Download. Android still controls access to
protected directories such as other apps’ data. **App files** in the menu or
the `/` shortcut opens the previous workspace. If shared storage is unavailable,
Files starts in the app workspace.

**iPhone and iPad.** `/` and `~` start in YHWH's writable Documents directory,
visible in Files → On My iPhone/iPad → YHWH. Tap **Open folder…** in Files to
open a folder in place. Its name appears under `/` and the app remembers the
grant. Available locations and write access depend on the Files provider.

Set **Settings → Files & editor → Default directory** to start in a specific
accessible folder. The original app workspace keeps its paths and contents
on upgrades, including the older `YHWH` documents layout. Browser preview uses
Capacitor’s IndexedDB filesystem. Import copies into the current folder and
refuses existing destinations. Exports share the last saved file. Keep backups
of app-owned notes, which are removed when uninstalling the app.

Autosave is on by default, with a switch in Settings → Files & editor. Explicit
Save and Save as remain available. Normal document replacement/closing and app backgrounding flush autosave without a Save/Discard prompt. Conflicts pause autosave rather than overwriting
an external change. Recovery drafts pause autosave until reviewed and explicitly
saved. Recover a draft, review it, then save; if its disk version changed, normal conflict handling applies.
Draft recovery depends on available WebView storage and is not a backup system.

## Validation

`make mobile-check` covers path confinement, conflict handling, persistence,
binary safety, serialized mutations, shared build inputs, native configuration,
and real Chromium touch workflows for phone and tablet sizes. Set
`YHWH_CHROMIUM=/path/to/chrome` when needed; otherwise it uses Playwright's
Chromium or a system Chrome installation. Screenshots go to
`var/tmp/yhwh/mobile/screenshots`.

Browser tests do not substitute for native device tests. Before release compile
both projects and check system import/share, iOS Files integration, Android Back,
keyboard, safe areas, orientation, background/resume and OS-termination recovery
on devices or emulators. Native builds require the corresponding SDK toolchains.

The Obsidian plugin uses its host’s window, editor autosave and native viewers;
it does not take over fullscreen or install a Unix terminal. Its navigator offers
trash and both path-copy actions (absolute filesystem paths depend on the host).
Its desktop navigator accepts file/folder drops onto folders, breadcrumbs, the
`..` row and list background through Obsidian's vault file manager. Touch
dragging depends on the host; Rename or move remains available there.
Shaddai uses the host terminal’s full screen and provides conflict-protected
autosave, a source/reading toggle and independent shells in its app tabs.
Shaddai plays local images and videos in its terminal through mpv. Opening a
video can install mpv through the host package manager. Android and iOS use
their shared WebView media viewers.

## Prefix keyboard system

Hardware keyboards use the shared dispatcher and bundled bindings. Press F12,
Alt+?, or Ctrl+Alt+Shift+K to open Hotkeys. Find a command or shortcut to
add, disable, or restore a binding. Edits are ordinary `# yhwh-key` lines
in `/.bshrc` at the workspace root. Enable hidden files to edit it directly.
Shell pipelines, executable bindings, and external prefix files require a
desktop host. The last mobile tab remains a usable blank tab.

The Initial’s gesture and tile UI is shared with desktop/Three. Shaddai uses
the same interpreter with a typed prompt. Obsidian uses its own command
interface. See [the Initial guide](../../doc/initial.md) for syntax, limits,
and persistence behavior.

Use **Add name** to create an ordinary directory, a civilized place, a plain file,
or a file under `bin`, `lib`, or `etc` in a writable location. The **all · Bash**
type creates a single definition in `lib/bash` with entry files in `bin` and
`etc`. Edit the definition in the shared editor and run it on your Unix host.
