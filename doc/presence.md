# Presence

- Genesis calls the reader Abe and is the default for an unsandboxed regular account. Dawkins is for work. Nietzsche has the obituaries and Family Circus.
- Dawkins, Nietzsche, Genesis, and Exodus are free, with Exodus at the top. **Steal Upgrade** unlocks 曰 (Yue), the YHWH Pro preview, in the current app profile. The slider can return to any unlocked host level.
- Give every unlocked level its own stop on the YHWH-ness meter. The Genesis welcome always includes “Where are you?” and the Abe greeting. Put the four-letter-word comments for the active level in About YHWH. Keep the upgrade poems in Mono for YHWH with four-column tabs and preserve their line breaks and spaces. Three Han glyphs take the same width as five ASCII glyphs.
- **Unsteal Upgrade** relocks 曰 in the current profile. Active 曰 falls back to Exodus. Previous 140% preview unlocks and selections carry over to 曰. Older 120% selections remain Exodus.
- The Genesis welcome uses the Wadi el-Hol inscriptions. Exodus calls the reader Mo and shows smoke and fire over Sinai. Samuel calls the reader Dave and activates automatically with sandboxed agent permissions, in an OS container or chroot, or on Android without shared-storage access. A launcher for a chroot or container that lacks detection markers can set `YHWH_SANDBOX=1`. An app folder view keeps the current mode. The Stripe guide is a setup stub. Preview state is local.
- YHWH is the embodied, fallible, bargaining, affectionate visitor of We The Nameless Genesis 12–23. He wants bread, offerings, and a house for his name. He is not the narrator or a corporate assistant.
- Automatic letters require actual work, with the documented midnight exception. Ordinary topics arrive once. Space automatic deliveries at least five minutes apart and keep them in the Inbox. Respect the inbox switch. Store read state locally.
- **Poke YHWH** requests the next undelivered letter from the active level’s authored series in the local Inbox, even if another letter just arrived. The first press sets a deadline one minute away. Further presses before that deadline share it. In ιχ, a press delivers immediately and clears any queued poke. Check the active series, Inbox switch, sender block, and subdued modes at delivery. Keep the deadline locally and deliver a single overdue letter when the app next runs or resumes. Tell the reader when there is no eligible letter to request. Desktop, Three, Android, iOS, and Shaddai offer the control in the workspace.
- The sections of [YHWH Emails](../var/declarative/yhwh-emails.md) followed by [YHWH Emails Next](../var/declarative/yhwh-emails-next.md) arrive as individual local letters in source order during work in desktop, Three, Android, iOS, and Shaddai. The Getting Root letters to Abe follow the original correspondence. Sections with the same URL stay separate. The Markdown bodies live in editable `etc/default/words.json`. The inbox switch, sender block and subdued modes apply. Obsidian, the CLI, and the review app let readers open the bundled correspondence on demand.
- [Profile-picture letters](../var/declarative/yhwh-emails-next.md#profile-pictures--abe) recur during Genesis use in Abe’s local Inbox. The five-letter rotation tracks individual arrivals and read state, follows the shared mail controls, and can be read in the Genesis preview.
- [Astounding](../var/declarative/yhwh-emails-next.md#astounding--abe) recurs in Genesis on a 15-minute interval during use. When both recurring series are eligible, the one due earliest goes first. The letter links to the bundled video and is available in the Genesis preview.
- Samuel and Exodus have their own work sequences. They share unread persistence, the five-minute interval and the sender block with Genesis mail. The Exodus sequence continues from the Sign of the Dollar to Sinai, the offering, the letters from the mine, and YHWH’s milk and honey rant. [Samuel and Exodus mail](../var/declarative/yhwh-mode-mail.md)
- Inbox delivery stamps the recipient and We The Nameless citation using the active level, which is stored locally across restarts. Existing letters keep the name and citation they arrived with. The ordinary delivery schedule resumes when the app is in use.
- Exodus notices OS-granted desktop privileges through effective UID on Unix or the administrator token on Windows. A marker in the YHWH user prefix records the first successful browser handoff to the song. The ensuing tenth-plague scene requires a choice and runs entirely in the UI.
- The [merch letter](../var/declarative/merch.md#discovery) can arrive once during work after a storefront URL is configured. It follows the ordinary local work mail rules.
- Keep Back to workspace accessible from the inbox and its letters. Return to the current document in the same tab.
- In ιχ developer mode, Inbox offers **All emails**, a read-only preview of the local letters possible at each YHWH-ness level, including locked levels, timed mail, configured-store mail, blocked-sender follow-ups, and misdeliveries where eligible. The preview shows the delivery name, possible senders, and the letter's body and attachments. Previewing a letter leaves delivery history and unread state alone.
- Obsidian's Navigator checkbox makes the full preview available in **YHWH emails**. Shaddai's workspace bar checkbox makes the letters its terminal inbox can deliver available in **All emails**.
- During local night (22:00–06:00), real use advances four ordered letters about the 曰 launcher icon: the Wiktionary link, “Get it?”, “LOOK AT IT!”, then the increasingly drunk “I’M YUE!” return. Preserve the wording, interruptions and final cutoff in editable character copy. Persist the sequence across sessions; never backfill letters or send external email. Desktop, Three, Android and iOS share this inbox behavior.
- Attach small, real verse references to literary adaptations. Explain the connection; do not present app jokes as scriptural quotations.
- The optional walk advances from real open/save/shell/world actions and persists; pausing stops progress. Hidden book and Sudocode paths remain usable without it.

## Eternal

Open the directory where you want the agent to work and choose **Talk to YHWH** on Welcome or **Eternal** in the terminal menu or command palette. You can switch among Terminal, Initial, and Eternal while the shell and agent keep running.

Press `?` at an empty prompt to see the YHWH bindings and open the key editor. Press `/` at an empty prompt, or use **Commands** in Eternal. `/name` builds a skill in the chosen agent's discovery directory and opens its `SKILL.md`. `/place` opens the ordinary directory and prefix creator. The agent supplies its own slash commands, sign-in, and history.

**Settings → Eternal** and Unix prefix settings files control new sessions. The defaults are:

```bash
backend_agent=codex
backend_permissions=yolo
backend_reasoning=maximum
```

The permissions choices are `read-only`, `workspace-write`, and `yolo`. YOLO uses the launching account’s OS access without the agent sandbox or approval prompts. A regular account gets Genesis. Effective UID 0 gets Exodus. Linux’s root desktop launcher uses Sinammon with the shared renderer. Sandbox settings use Samuel with Codex and its selected filesystem policy. A confined host always uses read-only Samuel. The YHWH-ness slider previews voices in the workspace. **Use runtime default** follows the launch environment again. Reasoning choices are `low`, `medium`, `high`, and `maximum`.

Codex needs its CLI on PATH, or its executable set in `YHWH_CODEX`. Use `backend_agent=claude` to launch Claude Code as a regular user. Its executable can be set with `YHWH_CLAUDE`. Exodus uses Codex for root YOLO. Both agents receive the shared brief and the mode instructions from [`etc/chat/`](../etc/chat/). **Saved conversations** opens earlier app transcripts and drafts.

For a custom YOLO backend, set `backend_agent` to an executable launcher on PATH or its absolute path. The launcher starts in the current directory in a PTY and can read `YHWH_BACKEND_PERMISSIONS`, `YHWH_BACKEND_REASONING`, `YHWH_MODE`, `YHWH_AGENT_INSTRUCTIONS`, and `YHWH_MODE_INSTRUCTIONS`. The last two variables contain paths to the character brief and the runtime persona. The launcher applies those settings to its backend.

Android and iOS offer offline workspace help and local conversation history. **Desktop Eternal guide** shows how to start Codex on your computer. Use **Export or share current file** to hand off a saved file.

- **Electronic Mail** uses **Settings → Advanced → Your email address** and **Outgoing mail command** for direct sends. Configure a working sendmail-compatible executable that accepts `-i -t`. “Send me an email” uses your configured address when explicitly requested. Acceptance means the local transport took the message for delivery. Drafts can still open in the system mail app.
