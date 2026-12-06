# Desired app state

These Markdown files describe what belongs in YHWH. They are standing project
instructions for future changes. Related implementation and tests show what is
currently available. Changes reconcile the affected behavior with these files
and update an existing declaration when the user changes the desired state.
Running the same request again converges on the same result.

The checkout and installed system use the same prefix layout.
Commands live in `bin/`, editable defaults in `etc/`, shell and terminal
support in `lib/`, shared assets in `share/`, and app implementation in `src/`.
The root Makefile owns build, launch, and test targets.
`make health-install` installs the existing YHWH Health debug APK on a connected
Android device using `adb install -r`.

On Unix, `make install` copies commands to `$PREFIX/bin`, libraries to
`$PREFIX/lib`, configuration to `$PREFIX/etc`, and man pages to
`$PREFIX/usr/share/man`. `make develop` uses the same layout with links
to checkout files. Both honor `DESTDIR` for staging and preserve unrelated
or locally modified files. `PREFIX` comes from the environment, then
the Terminal settings in the active shell's user startup file, then
`~/.bshrc`, and defaults to `~/.global`. The starter `~/.bshrc` sets
`PREFIX` to that default and prepends the prefix's command, library, and
manual paths with plain shell exports.
`yhwh prefix --json` reports the resolved paths for any Unix interface.

The Python release installs the Unix prefix with its launchers, shell
integration, Shaddai, and prebuilt interfaces. Platform-specific Electron
and PTY binaries live in a per-user runtime cache. `make pypi` prepares
and checks the wheel and source archive. Twine uploads are explicit.

- [Interface](interface.md), [World and conversation](world-and-conversation.md),
  and [YHWH in the interface](yhwh-character.md) describe the shared app.
- [Ten Is Time](ten-is-time.md) describes YHWH's standalone Android alarm clock.
- [YHWH merch](merch.md) describes shop discovery, setup, and fulfillment.
- [Read We — The First Amazon Review](read-we-the-first-amazon-review.md)
  preserves the review and its secrets.
- [Tetragrammaton](tetragrammaton.md) describes editions and preserves the
  edition text. [Presence](../../doc/presence.md) covers the shared mechanics.
- [YHWH Emails](yhwh-emails.md) and [YHWH Emails Next](yhwh-emails-next.md)
  are the two ordered sets of authored letters. [Presence](../../doc/presence.md)
  and [Overnight mail](../../doc/overnight-mail.md) cover delivery.
- [Samuel and Exodus mail](yhwh-mode-mail.md) contains the Dave and Mo series.
- [Executable English](executable-english.md) describes the command-line workflow and the LD / LM pitch.
- [Redact](redact.md) describes the R and RJE text-merging commands.
- [New Human School](new-human-school.md) describes the quiz, curriculum, and
  the project goals behind them.

[Workflow records](../README.md) describes how accepted changes and their
declarations are stored.
