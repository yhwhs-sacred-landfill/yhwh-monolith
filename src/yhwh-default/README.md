# YHWH

Toward a pro-human AI apocalypse. An Electron desktop editor with an ordinary filesystem, an Obsidian-shaped interface, and an opinionated deity in the margins.

Build, install and launch commands are defined in [the application guide](../../README.md).

## Profile pictures

Click the picture in the title bar or open **Settings → Profiles** to choose or restore the User and Root pictures. The Root picture appears when YHWH runs with operating-system administrator privileges. Binnamon opens the same settings through **System Settings → Profile Pictures**. Both interfaces share picture changes when they use the same YHWH configuration directory. A different Unix login uses its own configuration.

On a Unix host, use `yhwh-default avatar get user`, `yhwh-default avatar set root /path/to/picture.jpg`, or `yhwh-default avatar reset root`. Choosing a JPEG, PNG, GIF, or WebP copies it into the configuration directory. The graphical picker resizes images over 1 MiB.

## Working in the app

The app opens in a normal window. Each **app tab** owns a current directory, zero or one document, and one shell. Moving around the filesystem leaves the document open. New app tabs inherit the directory and start a fresh shell.

| Operation | Default shortcuts |
| --- | --- |
| Show/hide files | Ctrl+Shift+E |
| Expand/restore files in the focus area | Ctrl+D |
| Show/hide terminal | Ctrl+B, Ctrl+backtick, Ctrl+Shift+backtick, Ctrl+Alt+Shift+T |
| Show/hide maximized terminal | Ctrl+Shift+B |
| Expand focus area / restore previous pane layout | Ctrl+Shift+F |
| Show/hide files and terminal together | Ctrl+Shift+D |
| Move within a pane / move focus / move a divider | Ctrl+H/J/K/L / Alt+H/J/K/L / Alt+Shift+H/J/K/L |
| Focus editor / files / terminal | Ctrl+Alt+1 / Ctrl+Alt+2 / Ctrl+Alt+3 |
| Switch to tab by number | Ctrl+1–9 or Alt+1–9 |
| New / close app tab | Ctrl+T / Ctrl+W |
| Next / previous app tab | Ctrl+Tab / Ctrl+Shift+Tab; Ctrl+PageDown / PageUp |
| Parent directory | Alt+Backspace, Left, or Backspace in Files |
| Back / forward | Alt+`[` / Alt+`]` |
| Type a directory path | Alt+O |
| New file / open file | Ctrl+N / Ctrl+O |
| Choose a directory | Ctrl+Shift+O |
| Save / Save as | Ctrl+S / Ctrl+Shift+S |
| Toggle source / preview; format JSON/HTML | Ctrl+R |
| Commands | Ctrl+P, Ctrl+Shift+P |
| Settings / help | Ctrl+, / F1 |

Ctrl+Shift+T reopens a closed app tab. Ctrl+Shift+PageUp/PageDown move it. Middle-click closes tabs and dragging reorders them. Closing the final tab returns to the welcome screen after checking unsaved edits. Escape restores an expanded pane. A focused shell or Eternal session receives modified arrows and Ctrl+H/J/K/L as terminal input.

Open **Settings → Hotkeys** or press **F12** to search commands and add, disable, or restore shortcuts. Advanced includes wildcard and regex search and a shell view. Edits use `# yhwh-key` directives in `~/.bshrc`. Unix tools can also manage bindings through prefix files and `yhwh keys list`. [Keyboard system and prefix configuration](../../doc/keys.md)

The bottom bar’s **logos** button lists live shell aliases and functions and executable files in `$PREFIX/bin` (default `~/.global/bin`). Choose a command to fill the prompt, then press **Run**.

Click a file to open it. Click a folder to select and unfold it. Press Enter or click it again to enter it, even after a pause. The first row, `..`, opens the parent directory. The Files toolbar switches between icons and the list. Paths use `~` for home. The center `@` button returns to the tab’s working bookmark, initially its opening directory. **Copy Full Path** and **Copy Relative Path** are in the context menu. Files also supports arrow keys, type-to-select, filtering, Ctrl/Shift selection, Ctrl+A, copy/cut/paste, new directories, F2 rename, desktop Trash, and Ctrl+Shift+H to show hidden files. Drag the divider to resize the pane.

Drag files, folders or a selection onto a folder, `..`, or blank space in the file list to move them. Blank space means the current directory; empty space inside an expanded folder means that folder. Existing destinations and moves into a folder's own descendants are refused. Open documents keep their buffers and follow the new paths, including when a containing folder moves. **Move to folder…** in File actions also opens a destination picker.

The terminal is an xterm.js terminal connected to a real node-pty shell. It starts even when hidden. A Bash/zsh/fish/PowerShell prompt hook reports the shell's directory; Linux also reads the shell process's actual cwd. The app preserves normal Bash/zsh startup files. File-manager navigation sends a quoted `cd` at the prompt. If a command is running, the most recent navigation waits for the next prompt. Shells without a supported hook have Linux cwd reporting but cannot accept queued file-manager navigation until a prompt hook is supplied. SSH sessions navigate their remote filesystem separately.

Terminal and Eternal render images sent through Kitty’s direct graphics protocol, including the Codex image sidebar. The PTY uses `TERM=xterm-256color` and `TERM_PROGRAM=yhwh-kitty-graphics`.

`yhwh open file` from an app shell targets that same tab through `YHWH_TAB`. In an unrelated shell it opens an app tab. Hiding the terminal keeps its process running; closing it through the command palette or closing its app tab terminates it. `exit` (including an alias such as `x`) disposes the shell and hides the panel immediately. Opening the terminal again starts a fresh usable shell. There are no terminal tabs; Ctrl+Tab and Ctrl+PageUp/Down switch app tabs even when the terminal has focus.

## Documents

Text uses CodeMirror with syntax highlighting, undo, search, selection, and standard editing keys. Markdown opens in **Live Preview**. Ctrl+E toggles Source and Ctrl+R toggles Reading while preserving the buffer. Ctrl/Cmd+click follows a link in the editor. Add Shift to open it in a new tab. In Reading, click to follow or Ctrl/Cmd+click for a new tab. Wiki links support aliases, headings, and either the exact filename or an omitted `.md` suffix. JSON's pretty action validates and indents JSON. HTML uses Prettier.

Click the big filename heading to rename the real file, including its extension. It refuses an existing destination. Saves preserve symbolic links and Unix permissions and reject a file whose content or modification time changed since opening, including same-timestamp edits. Reload or explicitly choose Overwrite from the file menu after reviewing a conflict. Autosave is enabled by default: edits save to the ordinary file 700 ms after typing pauses, when the app loses focus, and before replacing a document, closing a tab, or quitting. Normal autosave does not require a Save/Discard dialog. Disabled autosave, conflicts and write failures retain unsaved-change prompts. Turn it off in Settings → Files & editor or with `autosave=false` in rc. Ctrl+S and Save as remain available. Conflicts and write failures pause autosave and leave the buffer unsaved for review; reload, save elsewhere, or explicitly overwrite to resolve them.

Filename, desktop MIME detection, and content determine highlighting. Open a generated `etc/dict` as `/` to browse its extensionless word files in Reading. Links stay in that folder view. The bottom-right language menu can override the detected language for the open file, a filename, or an extension, globally or under the current directory.

**Help → Dictionary scopes** explains how a word keeps its kernel definitions and can add field definitions ending in `@ [scope]`. Reading lays out one definition per line and shows the scope beside it. Source keeps the wiki links and suffixes editable.

Images, videos, and PDFs open in the workspace. All three viewers have fullscreen and **Open in system app**. Image zoom starts at Fit. Use Left and Right to browse sibling images, `+` and `-` to zoom, `0` to fit, `1` for actual size, and `R` or Shift+R to rotate. Drag a zoomed image to pan. Video uses native controls. Space or K toggles playback, Left and Right seek, Up and Down adjust volume, M mutes, and F toggles fullscreen. Video formats depend on the installed Electron runtime.

PDF pages scroll continuously. Use Ctrl+F to search, the page number to jump, or the outline picker when the document has one. Select text on the page to copy it. Ctrl+wheel over an image or PDF zooms around the pointer. Elsewhere it scales the interface. Settings → Files & editor → Open PDFs offers Preview here, Ask each time, or System app (`pdf_open=preview`, `ask`, or `external` in rc). Ctrl+click or double-click on a PDF row opens it externally. PDFs above 64 MiB use the system opener. The viewer uses a read-only copy of the file.

Audio, Excel/ODS, CSV/TSV, and other attachments use the system’s preferred application. MIME detection uses shared-mime-info, libmagic, and filename fallbacks. External opens leave the current document in place and report launch errors. Editable text is limited to 16 MiB.

## Hierarchical configuration

All of these are optional:

1. `/etc/yhwh`
2. `${XDG_CONFIG_HOME:-~/.config}/yhwh`
3. `~/.yhwh` or `YHWH_USER_PREFIX`
4. `.yhwh` in ancestors, from the filesystem root down to the current directory (and a matching file-specific section)

Browsing never creates a `.yhwh`, `.obsidian`, or other metadata directory. Chromium's application state lives under the user config directory's `state/`, or `YHWH_DATA_DIR`. Override the config directories with `YHWH_CONFIG_HOME` or `YHWH_SYSTEM_CONFIG`.

Each prefix can contain `etc/profile` and a legacy `rc`. Settings saves to the app configuration’s `etc/settings.d/rc`, or `etc/settings.d/@path/@component/rc` for a directory scope. Three uses `rc.three`. These files contain ordinary shell assignments and can be sourced directly.

In a legacy `rc`, an unindented line is a path. Its indented lines are ordinary Bash statements. Comments and empty lines work. A scope applies to itself and descendants, using complete path components. General scopes run before specific scopes. Equally specific legacy sections run in source order, followed by the sourceable settings file for that scope. A child local config wins over an ancestor.

```sh
# ~/.config/yhwh/rc
/
    theme='yhwh'
    energy=100
    font_size=16
    show_hidden=false
    stylesheet='themes/my-theme.css'
    plugins='["plugins/my-plugin"]'

$HOME/Desktop
    title='Desktop — what are we making?'
    bg="$IMAGES/wallpapers/bg.png"
    font_size=18

$PRIVATE/nothing-to-see-here
    bg="$(find "$STUFF/screenshots" -name '*.png' | shuf -n 1)"
```

A local `.../secret/.yhwh/rc` can use relative scopes and paths:

```sh
.
    font_size=17

supersecret/pics
    bg='supersecret/pics/boop.png'
```

For local configs, relative scopes, relative assets, and shell commands use the **directory containing `.yhwh`** as their base. For system/user configs, they use the config directory. Environment expansion comes from the app's launching environment. Commands run with the user's normal permissions, not elevated permissions. No config is executed through sudo.

Bash is the evaluator, rather than an imitation shell language. `set -a` exports assignments to subsequent matching sections/files; command substitutions and commands work. `yhwh_name` can be used instead of `name`; a mangled name wins over the plain name in one layer. Launch-environment `yhwh_*` values override config files. Internal evaluator variables are prefixed `__yhwh_`. Shell errors become visible configuration warnings. Shell evaluation has a five-second/one-MiB limit. Treat rc files as shell startup code: on Unix they must belong to you or root and must not be group/world-writable. Root never executes an ordinary user's rc.

Evaluation is cached until a scope, rc file, or referenced stylesheet/background changes. Commands are startup/configuration hooks, not a command that runs on every keystroke. Settings → Reload configuration forces another evaluation. Backgrounds are local images. Theme CSS is read locally and can use the common Obsidian variables/classes (`--background-primary`, `--background-secondary`, `--text-normal`, `--text-muted`, `--text-accent`, `.theme-dark`, `.workspace`, `.workspace-leaf`). Existing Obsidian themes can be used as a starting point; selectors for Obsidian-specific widgets do not all apply.

Settings saves ordinary sections to user `rc`, preserving handwritten sections and comments. Choose Everywhere or the current directory. More-specific rules still win. Edit the rc to remove old rules. Additional settings include:

```sh
/
    editor_font="'DejaVu Sans Mono', monospace"
    sidebar_width=280
    terminal_height=260
    live_preview=true
    file_manager=true
    terminal=false
    autosave=true
    theme=light
    mode=genesis
    pdf_open=preview
    line_width='820px'
    file_types='[{"extension":"note","language":"markdown"},{"filename":"^boop$","language":"python"}]'
    settings_fields='theme,energy,font_size,editor_font,show_hidden,stylesheet,plugins,layout'
    layout='{"files":"left","terminal":"bottom"}'
```

`settings_fields` determines which settings the menu presents. Arbitrary additional assignments are available in the resolved config; plugins can define their own conventions. `yhwh config /some/path` prints the effective settings, sources, and warnings.

## Plugins and layout

`plugins/hello-world/main.js` is a working example: a command, a movable panel, editable character text, and cleanup. Find **Hello, world** or **Show hello-world plugin panel** in Commands. It is bundled and loaded by default; its panel starts hidden.

User plugins are directories with a `main.js` ES module, listed in `plugins` in rc. A module exports a function receiving the app API and returns a cleanup function:

```js
export default function (app) {
  const removeCommand = app.addCommand({
    id: 'my-command', name: 'My command',
    run: () => app.notice(`Current directory: ${app.getFocus().cwd}`),
  });
  const panel = app.addPanel({
    id: 'my-panel', title: 'My panel', area: 'right',
    render(element) { element.textContent = 'An ordinary DOM element.'; },
  });
  const removeCSS = app.injectCSS('.my-class { color: var(--text-accent); }');
  const unsubscribe = app.on('open', file => console.log(file.path));
  return () => { unsubscribe(); removeCSS(); removeCommand(); panel.remove(); };
}
```

API: `addCommand`, `addPanel`, `movePanel`, `injectCSS`, `notice`, `editWords`, `getFocus`, `getEditor` (CodeMirror), `openFile`, `navigate`, `on`, and `files.read/save`. Events: `tab`, `focus`, `navigate`, `open`, `change`, `save`. Panels use `left`, `right`, `center`, or `bottom`. Core panel IDs are `files`, `document`, and `terminal`. Drag a panel's header onto another area, or use `movePanel`/the `layout` config. Dragging is for the current session; put a layout in rc to keep it. Plugins can use ordinary DOM/CSS/HTML and the same editor API as the app.

Each module is loaded from a local source blob; bundle dependencies into that module (relative module imports are not resolved against its directory). Reload configuration to reload plugins. Plugins are trusted local code with access to this app's UI and explicit disk operations; install code you are willing to run. The renderer itself has no Node integration. Existing Obsidian JavaScript plugins are not binary/API compatible: port them to this small API. This intentionally avoids recreating vault machinery to fake compatibility.

## Personality, help, and Offerings

The title bar's YHWH-ness slider gives each unlocked level its own stop. Switching levels keeps the interface theme, branding, and layout in place. The `mode` setting selects the level and `theme` selects the palette. Older level names in `theme` still select the level if `mode` is unset. Settings → Presence also accepts a free YHWH-ness value through Exodus. **In the margins** starts hidden in Genesis. Its left-ribbon widget opens a focused reading surface showing a random Genesis verse, Nietzsche Family Circus in Nietzsche mode, and is hidden in Dawkins mode. The **Circus** button in the document toolbar also opens the pairing over the workspace. Circus fetches the original site's current cartoon and quote and credits the pairing. Network failure leaves the editor working.

Click **曰** beside the slider, then **Steal Upgrade** to preview YHWH Pro in 曰 (Yue) mode. Click the current level beside the slider and choose **Unsteal Upgrade** to relock it. The app remembers the preview state in this profile. **Set up Stripe** covers sandbox Payment Links and verifying payments before granting an upgrade. The preview collects no payment.

Character writing is based on sampled passages of the user's *We The Nameless*, especially Genesis 3 and 18 and Exodus 3: embodied curiosity, interruptions, bargaining, grand promises, and occasional regret. Routine controls keep their ordinary names.

Character copy lives in **`etc/default/words.json`**. The small pencil beside each passage edits that configuration file directly; the footer text is itself an edit button. These are source edits, not user-local text overrides. A read-only installed copy reports a write error; use a writable development checkout to edit installed default text. The upgrades advertisement is editable and preserves the requested wording. No subscription, dating service, sync service, or pre-order checkout is implied by it.

Edited character text preserves line breaks and blank lines, including on the welcome screen and in dialogs. Text remains plain text; Markdown documents retain their own rendering rules.

## Book verses and citations

Use **In the margins** in the tool ribbon, then **Browse** in the verse box, or **Browse We The Nameless · chapter and verse** in Commands. Choose a book, chapter and verse, type a reference such as `Genesis 18:1`, or use Previous/Next across chapter boundaries. All 50 Genesis chapters are available. Other imported books remain locked for future progression. Combined and split labels retain their manuscript form: `Genesis 2:7` displays the 6–7 block; `Genesis 49:24` displays 24a and 24b. Numbering follows the source book.

Bundled display markup and fonts come from the book’s ebook renderer (`bin/import-verse-style.py`), preserving source colors and historical scripts, including green Paleo-Hebrew J. Cards follow `master.tex`'s horizontal `\Verse` layout: reference between rules, English left, original text right, commentary below. Each card has its own Commentary disclosure and an inline editor. Edits save in the app profile's `verse-commentary.json` and survive relaunch and import refreshes. Empty commentary can be added, edited commentary can be cleared, and **Restore book commentary** removes the local edit. Inbox letters and the optional walk use these same cards beneath their literary adaptations.

The bundled `share/yhwh/verses/we-the-nameless.json` contains 10,196 blocks from 340 matching `.tex` files. Each record includes readable text, the four exact raw TeX fields, book/chapter/label, stable identity, source file/line, and combined/split numeric lookup information. A source manifest records file hashes and counts, including files with no verses. Alternate `14-raw.tex` and apocryphal blocks are retained; ordinary browsing and random selections use the main chapter files. Display text transcribes TeX formatting, lists and footnotes into plain text; raw TeX preserves the manuscript's full formatting and content.

To refresh the import from the vault root:

```sh
node src/tools/import-verses.cjs
# Optional explicit source and output paths:
node src/tools/import-verses.cjs '/path/to/We The Nameless' /path/to/verses.json
```

Normal builds and installed copies use the bundled JSON without access to the book checkout. Layout and control copy live in `etc/default/text-verses.json`. Plugins can embed the same component or open its browser:

```js
element.append(await app.createCitation('Genesis 18:1', { commentary: false, compact: true }));
await app.showVerse('Genesis 28:16–17');
```

The command palette’s About Us link opens `thedynamiclinker.com`. About YHWH links to *Genesis* by The Nameless at the supplied Amazon URL. Offerings has two deliberately unfinished integrations:

- **Burnt Offering:** an in-app setup guide with Stripe signup, account/bank activation, and Payment Link links. It follows [Stripe's Payment Links guide](https://docs.stripe.com/payment-links/create) and [account activation guide](https://docs.stripe.com/get-started/account/activate). After testing and activation, set `stripe_payment_link='https://buy.stripe.com/…'` in rc to expose the external payment button. No secret key is stored in the app. The app does not verify purchases or grant upgrades.
- **Piece Offering:** a native file picker prepares a draft addressed to `yhwh@thedynamiclinker.com` in the user's email app. The user must attach the chosen file and send it. A mailto cannot attach a local file portably. This stub never uploads a file or sends mail. A real upload endpoint can replace this one operation later.

## CLI, installation, and implementation

See [the application guide](../../README.md) for editable and standalone npm installations.

There is one implementation of file operations (`src/lib/files.cjs`) and one config evaluator (`app/config.cjs`) shared by GUI and CLI. Electron's main process owns filesystem/native dialogs/windows; the preload exposes explicit operations. The renderer owns app tabs, CodeMirror buffers, xterm displays, commands, and panel DOM. A small external Node process owns PTYs so node-pty runs with the Node ABI npm built it for instead of Electron's different ABI. No Electron addon rebuild is needed. Shared libraries, support programs, configuration and assets belong to the containing `yhwh/` application.

```sh
make test                 # Config, file operations, CLI, completion, real PTY sync
make test-ui              # Electron UI with isolated temp files/config/state
make test-ui-headless     # Same UI checks on a temporary Xvfb display
make check                # Both
```

The UI checks cover Markdown editing/renaming, pane toggles, app tabs, shell sync, CLI routing, JSON/HTML formatting, detection and overrides, plugins and movement, personality, source-copy editing, offering stubs, persisted settings, and compact layout. Screenshots go to `var/tmp/yhwh/default/screenshots/`. Tests restore edited source copy and never send email or collect payments.

## Need Some Help? and the mounted file views

The single grey “Need Some Help?” button in the status bar opens Man and God, with confirmation before opening a new file-view tab rooted at the checkout’s `mnt/roots` or `mnt/sinai`. `mnt/we` overlays both roots at the same relative paths; shared entries take precedence on collisions, and directories merge. Files stay in their source trees, so reopening reads current content. Parent navigation stops at the selected view root. This is an app file view, not an OS chroot; terminals keep the user’s permissions. Return to ordinary files exits the view.

The command palette also exposes fan mail, an email composer for `root@thedynamiclinker.com`, and the Sinai and Horeb book lists. Preparing email opens a draft in the configured desktop mail app; sending remains in that app. The book lists are parsed on each opening from their original Markdown files, including the Genesis link; unlinked titles are marked coming soon.

Edit character copy and new feature labels in `etc/default/words.json`, using the existing pencil controls or the command palette’s Edit feature copy command. Layout templates and command labels are in `text-renderer.json`; main-process copy is in `text-main.json`. Fan-mail excerpts, attributions, and source links live in `fan-mail.json` and have an in-app edit button. Both book lists have edit buttons that open their original Markdown sources. Preserve this separation when extending these features.

## Abe, seed, and desktop launchers

YHWH calls the user Abe in Genesis, Mo in Exodus, and Josh in 曰. Exodus is
the highest free mode and shows the Wadi el-Hol inscriptions behind the welcome
text. 曰 is the Pro upgrade preview. An OS container or chroot automatically
uses Samuel and calls the user Dave. On the host, YHWH conversation uses the
launching account’s OS permissions, like the terminal.
The inbox brings occasional seed promises during
real work, respecting its switch, mode limits, and five-minute delivery interval.
These letters stay inside the app. Character text, letters, the buried land
registry, team, roadmap, and donation copy are editable in `words.json`.

The status bar’s **Seed funding** button asks for a donation, without equity or
promised returns, and includes the collected Carlin excerpt. It only opens a
payment page when `stripe_payment_link` is configured; otherwise it says checkout
is not connected. About YHWH → About Us contains Our Team and Roadmap.

**About YHWH → YHWH merch!** opens the Fourthwall guide from **YHWH** and
the Printify + Shopify guide from **merch**. Signup, dashboards, and shop
previews open in the workspace window. Enter **Signup details** once per
session and use **Fill address** when the provider opens its address form.
Use **Verification mailbox** to connect the shop’s inbox with a TLS IMAP app
password, then **Use verification email** after the provider sends a message.
Mail verification uses Python 3 on the host (`YHWH_PYTHON` can select it).
Enter any phone code directly on the provider page. **Settings → Presence →
Merch store setup** reopens either guide where you left off. After you save a
public URL, its word in **YHWH merch!** opens the shop. A shop can turn up once
in the local Inbox during work.

From the repo root, `make world-develop` registers a desktop launcher for the
live checkout. `make world-install` registers one for the dedicated package.
Both launchers are named **YHWH**. Both use 曰: light on dark for development,
dark on light for the installed app. Both use the workspace where Make was invoked;
development uses its own app profile. Source `.desktop` templates and scalable
曰 icons live in root `usr/share/`. Installation writes resolved
entries, icons, and launch scripts under `XDG_DATA_HOME` (default
`~/.local/share`) without relying on an interactive shell’s PATH. Modified
launcher files are preserved on update/removal.

**Settings → Advanced → Shell & installation** shows the shared installation
prefix, opens its app log, and provides an editor for `~/.bshrc`.

Inbox uses a newest-first message list. Click a letter to read it, then return with **← Inbox**. Opening the list leaves unread letters unread. The Inbox and archived conversations open in the central reading area. **Focus document** returns to the preserved editor buffer.

Choose **Talk to YHWH** on Welcome or **Eternal** in the terminal menu to
start a session in the current directory. At an empty prompt, `?` shows
the shortcuts and `/` opens `/name` and `/place`. Terminal, Initial,
and Eternal share the same pane size.
**Settings → Eternal** configures the backend agent, permissions, and reasoning.
Codex, YOLO mode, and Maximum are the defaults. A regular account gets
Genesis, effective UID 0 gets Exodus, and a sandbox gets Samuel. Linux
root launches the shared desktop UI through Sinammon. **Saved conversations**
opens transcripts and drafts from the old app composer. See [Eternal](../../doc/presence.md#eternal).

During work, each section of [YHWH Emails](../../var/declarative/yhwh-emails.md)
and then [YHWH Emails Next](../../var/declarative/yhwh-emails-next.md)
arrives as a separate letter in source order. They share the five-minute limit
and respect the inbox switch, sender block and subdued modes. Each Markdown body
is editable in `words.json`.

Between 22:00 and 06:00 on the device’s clock, actual use advances four letters
about 曰: the linked explanation, “Get it?”, “LOOK AT IT!”, and the drunken
“I’M YUE!” return. They share the five-minute delivery limit and inbox/mode
controls, and keep their order across restarts. No letters arrive while the app
is closed or hidden, and no external email is sent. Wording lives in `words.json`;
the shared delivery model is `lib/presence.cjs`.

An additional thirteen-letter startup pitch becomes eligible from 21:17 through
06:12: seed decks, a celestial org chart, Milky Abe, frantic pivots, broken typing,
then the morning after. It shares the existing activity and spacing rules;
unfinished letters continue on later nights. Bodies remain editable in `words.json`.

In **Inbox → ⚙ → Sender controls**, the collapsed sender section lets you block
`yhwh@thedynamiclinker.com`. Existing letters remain. His three follow-ups arrive
from `jewvacation@gmail.com`, `yhwvacation@gmail.com`, and `admin@yahoo.com`, with
an imaginary Yahoo acquisition. Remaining night mail uses the alternate addresses.
The block, sequence and read state survive restarts; **Settings → Presence →
Inbox messages** still silences all senders. `lib/inbox.cjs` supplies this shared
arc and routing for desktop, Three and mobile.
