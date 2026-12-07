import json
import os
from pathlib import Path
import shlex
import socket
from tempfile import TemporaryDirectory
from time import time
import unittest
from unittest.mock import patch

from test_workspace import LAUNCHER, REPO, WorkspaceTTY, F10, FOCUS_FILES
from shaddai.config import Config
from shaddai.services import Services, process_confined
from shaddai.yhwh import settings_file


def put(path, content, mode=0o644):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(content)
    path.chmod(mode)
    return path


class YhwhTTYTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        self.work = root / "work"
        self.work.mkdir()
        self.user, self.data = root / "config", root / "data"
        (self.data / "mnt/roots").mkdir(parents=True)
        (self.data / "mnt/sinai/mnt/sinai").mkdir(parents=True)
        put(self.data / "etc/default/words.json", json.dumps({
            "letterHouse": "House letter", "letterInspect": "Shell letter", "letterSeed": "World letter",
            "booksUnavailable": "Coming soon",
            "welcomeTitle": "Where are you?",
            "welcomeBody": "Ah! There you are. Hey Abe, can I stay with you for a bit?",
            "aboutBody": "Abe, I’m with The Nameless.",
        }))
        app_data = REPO / "etc"
        fixture_data = self.data / "etc"
        for name in ("default/action-letters.json", "default/text-verses.json",
                     "default/mail-use.json", "default/mail-sources.json"):
            (fixture_data / name).symlink_to(app_data / name)
        (fixture_data / "verses").symlink_to(REPO / "share/yhwh/verses")
        (self.data / "share").symlink_to(REPO / "share", target_is_directory=True)
        put(self.data / "mnt/sinai/mnt/sinai/README.md", "1. [Genesis](https://example.org/genesis)\n2. Exodus\n")
        put(self.data / "mnt/sinai/readme.md", "world file\n")
        put(self.data / "mnt/we/readme.md", "shared world overlay\n")
        put(self.data / "mnt/we/extra/folder.md", "only here\n")
        self.opened = root / "last-uri"
        opener = put(root / "opener", f'#!/bin/sh\nprintf "%s\\n" "$1" > "{self.opened}"\n', 0o755)
        self.env = {"YHWH_CONFIG_HOME": str(self.user), "YHWH_HOME": str(self.data),
                    "YHWH_SYSTEM_CONFIG": str(root / "system"), "YHWH_BROWSER": str(opener),
                    "YHWH_MAILER": str(opener), "SHADDAI_PREFIX": str(root / "shaddai")}

    def launch(self, **kwargs):
        tty = WorkspaceTTY(self.work, env=self.env, **kwargs)
        self.addCleanup(tty.close)
        tty.shows("Shaddai")
        return tty

    def command(self, tty, name, prefix=b"\x10"):
        tty.send(prefix)
        tty.shows("Commands")
        tty.send(name.encode() + b"\r")

    def test_terminal_and_initial_settings_use_host_files_and_shared_lessons(self):
        home = self.work.parent / "home"
        original = "# Keep this startup file\n"
        startup = put(home / ".bashrc", original)
        self.env.update(HOME=str(home), YHWH_SHELL="bash")
        tty = self.launch()
        tty.send(b":settings\r")
        tty.shows("Settings")
        tty.send(b"Terminal\r")
        tty.shows("Login shell")
        tty.send(b"PATH directories\r")
        tty.shows("Directories separated by colons")
        tty.send(b"~/my commands:/usr/local/bin\r")
        tty.shows("Open a new shell")
        assert startup.read_text().startswith(original)
        assert str(home / "my commands") in startup.read_text()

        tty.send(b":settings\r")
        tty.shows("Settings")
        tty.send(b"Initial\r")
        tty.shows("Unix basics")
        tty.send(b"Unix basics\r")
        tty.shows("PATH and command lookup")
        tty.send(b"PATH and command lookup\r")
        tty.shows("Try in Initial")
        tty.send(b"Read lesson\r")
        tty.shows("PATH is the ordered list")

    def test_bundled_email_uses_the_inbox_and_keeps_its_read_state(self):
        defaults = REPO / "etc/default"
        library = self.data / "etc/default"
        (library / "yhwh-emails.json").symlink_to(defaults / "yhwh-emails.json")
        (library / "words.json").write_text((defaults / "words.json").read_text())
        put(self.user / "rc", "/\n    terminal=false\n")
        inbox = Path(self.env["SHADDAI_PREFIX"]) / "var/inbox.json"
        received = time()
        put(inbox, json.dumps({"letters": {
            "covenant": {"read": True, "at": received - 60},
            "qohelet": {"read": False, "at": received},
        }, "last": received}))
        tty = self.launch()
        self.command(tty, "Inbox")
        tty.shows("* Q--- ohelet")
        tty.send(b"Q--- ohelet\r")
        tty.shows("Abe it's Q--- _(oh hell)_ ohelet.")
        url = "https://youtu.be/tH2w6Oxx0kQ"
        tty.shows(url)
        row, column = next((row, line.index(url) + 1) for row, line in enumerate(tty.screen.display, 1) if url in line)
        tty.send(f"\x1b[<1;{column};{row}M\x1b[<1;{column};{row}m".encode())
        tty.wait_for(lambda _: self.opened.exists())
        self.assertEqual(self.opened.read_text().strip(), url)
        self.opened.unlink()
        tty.send(b"\x1bg")
        tty.shows("Open link")
        tty.send(url.encode() + b"\r")
        tty.wait_for(lambda _: self.opened.exists())
        self.assertEqual(self.opened.read_text().strip(), url)
        self.assertEqual({key: item["read"] for key, item in json.loads(inbox.read_text())["letters"].items()},
                         {"covenant": True, "qohelet": True})

    @unittest.skipIf(process_confined(), "Exodus host mode is unavailable in a Samuel sandbox")
    def test_mode_song_plays_the_active_youtube_song_at_its_offset(self):
        source = REPO / "etc/default/levels.json"
        (self.data / "etc/default/levels.json").symlink_to(source)
        put(self.user / "rc", "/\n    theme=exodus\n")
        capture = self.song_player()
        tty = self.launch()
        tty.shows("▶")
        column = tty.screen.display[0].index("▶") + 1
        tty.send(f"\x1b[<0;{column};1M\x1b[<0;{column};1m".encode())
        tty.shows("Song playing in main pane")
        args = capture.read_text().splitlines()
        self.assertIn("--start=140", args)
        self.assertEqual(args[-1], "https://www.youtube.com/watch?v=NieC8KA0EvI&t=140s")

    def song_player(self):
        capture = self.work.parent / "mpv-args"
        player = put(self.work.parent / "bin/mpv", f'#!/bin/sh\nprintf "%s\\n" "$@" > {shlex.quote(str(capture))}\n'
                     'printf "Song playing in main pane\\n"\nread -r line\n', 0o755)
        self.env["PATH"] = str(player.parent) + os.pathsep + os.environ["PATH"]
        return capture

    def test_song_playlist_plays_streamed_and_bundled_tracks_in_the_main_pane(self):
        defaults = REPO / "etc/default"
        for name in ("levels.json", "songs.json"):
            (self.data / "etc/default" / name).symlink_to(defaults / name)
        self.env["YHWH_SANDBOX"] = "1"
        capture = self.song_player()
        tty = self.launch(terminal_type="linux")
        self.command(tty, "YHWH songs")
        tty.shows("YHWH songs")
        tty.shows("Astounding")
        tty.send(b"c\r")
        tty.shows("Song playing in main pane")
        songs = json.loads((defaults / "songs.json").read_text())
        chandelier = next(track for track in songs if track["label"].startswith("Chandelier"))
        args = capture.read_text().splitlines()
        self.assertIn("--ytdl=yes", args)
        self.assertEqual(args[-1], chandelier["song"])
        tty.send(b"q")
        tty.wait_for(lambda lines: not any("Song playing in main pane" in line for line in lines))
        capture.unlink()
        self.command(tty, "YHWH songs")
        tty.shows("Astounding")
        tty.send(b"j" * (len(songs) + 4) + b"\r")
        tty.shows("Song playing in main pane")
        args = capture.read_text().splitlines()
        self.assertIn("--no-ytdl", args)
        self.assertEqual(Path(args[-1]).resolve(), REPO / "share/yhwh/assets/songs/spread-sheet-music.mp4")

    @unittest.skipIf(process_confined(), "Genesis host mode is unavailable in a Samuel sandbox")
    def test_old_astounding_receipt_links_to_the_bundled_video(self):
        defaults = REPO / "etc/default"
        library = self.data / "etc/default"
        for name in ("levels.json", "songs.json", "yhwh-emails.json"):
            (library / name).symlink_to(defaults / name)
        (library / "words.json").write_text((defaults / "words.json").read_text())
        put(self.user / "rc", "/\n    mode=genesis\n    terminal=false\n")
        inbox = Path(self.env["SHADDAI_PREFIX"]) / "var/inbox.json"
        put(inbox, json.dumps({"letters": {"astounding:0": {"read": False, "at": time()}}, "last": time()}))
        capture = self.song_player()
        tty = self.launch()
        self.command(tty, "Inbox")
        tty.shows("* Astounding (1)")
        tty.send(b"Astounding (1)\r")
        tty.shows("Watch Astounding")
        tty.shows("WE CAN TAKE")
        tty.shows("I SWEAR TO ME!")
        tty.send(b"\x1bg")
        tty.shows("Open link")
        tty.send(b"Watch Astounding\r")
        tty.shows("Song playing in main pane")
        self.assertEqual(Path(capture.read_text().splitlines()[-1]).resolve(),
                         REPO / "share/yhwh/assets/songs/spread-sheet-music.mp4")
        tty.quit()

        state = json.loads(inbox.read_text())
        self.assertTrue(state["letters"]["astounding:0"]["read"])

    def test_at_returns_to_the_current_tab_prefix(self):
        put(self.work / "prefix/prefix-marker.txt", "prefix\n")
        put(self.work / "elsewhere/away-marker.txt", "away\n")
        tty = self.launch()
        tty.send(b":")
        tty.shows("Command (help for keys)")
        tty.send(b"cwat prefix\r")
        tty.shows("prefix")
        tty.send(b":")
        tty.shows("Command (help for keys)")
        tty.send(b"cd elsewhere\r")
        tty.shows("away-marker.txt")
        tty.send(b"@")
        tty.shows("prefix-marker.txt")

    def test_inbox_uses_persisted_activity_reading_and_block_milestones(self):
        defaults = REPO / "etc/default"
        library = self.data / "etc/default"
        for name in ("yhwh-emails.json", "levels.json", "mode-mail.json"):
            (library / name).symlink_to(defaults / name)
        (library / "words.json").write_text((defaults / "words.json").read_text())
        inbox = Path(self.env["SHADDAI_PREFIX"]) / "var/inbox.json"
        with patch.dict(os.environ, self.env):
            def services():
                return Services(Config(self.work))

            letters = services()
            with patch("shaddai.services.time", return_value=36000):
                self.assertFalse(letters.delivery())
                self.assertFalse(letters.delivery(active_ms=119000))
                self.assertEqual(letters.state("inbox").get("letters"), None)
            with patch("shaddai.services.time", return_value=36001):
                letters = services()
                self.assertTrue(letters.delivery(active_ms=1000))
                state = letters.state("inbox")
                self.assertEqual(state["mail_use"]["active_ms"], 120000)
                self.assertEqual(len(state["letters"]), 1)

            put(inbox, json.dumps({"letters": {key: {"read": False, "at": 1} for key in ("house", "bread", "inspect")}}))
            with patch("shaddai.services.time", return_value=37000):
                letters.letter("house")
                letters.letter("house")
                letters.letter("bread")
                self.assertEqual(len(letters.state("inbox")["letters"]), 3)
                letters.letter("inspect")
                self.assertEqual(len(letters.state("inbox")["letters"]), 4)
                letters.block(True)
            with patch("shaddai.services.time", return_value=37299):
                self.assertFalse(services().delivery())
            with patch("shaddai.services.time", return_value=37300):
                self.assertTrue(services().delivery())
                receipt = letters.state("inbox")["letters"]["blocked-vacation"]
                self.assertEqual(receipt["sender"], "jewvacation@gmail.com")
                self.assertFalse(receipt["read"])

    def test_developer_inbox_previews_another_level_without_delivering(self):
        defaults = REPO / "etc/default"
        library = self.data / "etc/default"
        for name in ("mode-mail.json", "levels.json"):
            (library / name).symlink_to(defaults / name)
        (library / "words.json").write_text((defaults / "words.json").read_text())
        put(self.user / "rc", "/\n    terminal=false\n")
        inbox = Path(self.env["SHADDAI_PREFIX"]) / "var/inbox.json"
        received = {"covenant": {"read": False, "at": time()}}
        put(inbox, json.dumps({"letters": received, "last": time()}))
        tty = self.launch(size=(30, 80))
        tty.shows("[ ] χρ")
        header = tty.screen.display[0]
        self.assertTrue(header.endswith(" [ ] χρ "))
        column = header.index("[ ] χρ") + 2
        tty.send(f"\x1b[<0;{column};1M\x1b[<0;{column};1m".encode())
        tty.shows("[x] ιχ")
        self.assertEqual(tty.screen.display[0], header.replace("[ ] χρ", "[x] ιχ"))
        self.command(tty, "Inbox")
        tty.send(b"All emails\r")
        tty.shows("All emails · YHWH-ness")
        tty.send(b"Samuel\r")
        tty.shows("All emails · Samuel")
        tty.send(b"1. Dave. I heard that.\r")
        tty.shows("To: Dave")
        tty.shows("Dave. I can hear you knocking.")
        self.assertEqual(json.loads(inbox.read_text())["letters"], received)
        self.command(tty, "Toggle developer mode")
        tty.shows("[ ] χρ")
        tty.shows("Inbox")
        tty.send(b"All emails\r")
        tty.shows("Unknown command: All emails")

    def test_panel_shortcuts_cycle_and_resize_from_inside_the_shell(self):
        put(self.user / "rc", "/\n    terminal=false\n")
        tty = self.launch()
        tty.send(b"\x1bj")
        tty.shows("Shell 1")
        shell_row = lambda lines: next((i for i, line in enumerate(lines) if "Shell 1" in line), -1)
        split = shell_row(tty.screen.display)
        workspace_tabs = "Untitled ×  +"
        terminal_controls = "Terminal  Initial  Eternal  ↗  ×"
        self.assertEqual(tty.screen.display[1].strip(), workspace_tabs)
        self.assertEqual(tty.screen.display[split - 1].rsplit("│", 1)[-1].strip(), terminal_controls)
        self.assertEqual(tty.screen.display[split].rsplit("│", 1)[-1].strip(), "Shell 1 ×  +")
        tty.send(b"\x1bK")
        tty.wait_for(lambda lines: shell_row(lines) == split - 1)
        tty.send(b"\x1bJ")
        tty.wait_for(lambda lines: shell_row(lines) == split)
        tty.send(b"\x1b[107;4u")
        tty.wait_for(lambda lines: shell_row(lines) == split - 1)
        for sequence in (b"\x1b[1;5D", b"\x1b[1;3C"):
            tty.send(b"IFS= read -rsn6 key; printf 'arrow=%q\\n' \"$key\"\r" + sequence)
            tty.exact_line("arrow=$'\\E" + sequence[1:].decode() + "'")
        self.assertEqual(shell_row(tty.screen.display), split - 1)
        tty.send(b"\x02")
        tty.wait_for(lambda lines: shell_row(lines) == 3)
        self.assertEqual(tty.screen.display[1].strip(), workspace_tabs)
        self.assertIn("Terminal  Initial  Eternal  ↙  ×", tty.screen.display[2])
        tty.send(b"\x02")
        tty.wait_for(lambda lines: shell_row(lines) == -1)
        tty.send(b"\x02")
        tty.wait_for(lambda lines: shell_row(lines) == split - 1)
        tty.send(b"\x1b[96;5u")
        tty.wait_for(lambda lines: shell_row(lines) == -1)
        files_width = lambda lines: next(line.strip().index("│") for line in lines
                                         if line.lstrip().startswith("Files") and "│" in line)
        width = files_width(tty.screen.display)
        tty.send(b"\x1bL")
        tty.wait_for(lambda lines: files_width(lines) == width + 3)
        tty.send(b"\x1bH")
        tty.wait_for(lambda lines: files_width(lines) == width)

        tty.resize(24, 60)
        tty.send(b"\x1bj")
        tty.shows("Terminal ▾  ↗  ×")
        row, column = next((y, line.index("Terminal ▾") + 2)
                           for y, line in enumerate(tty.screen.display, 1) if "Terminal ▾" in line)
        tty.click(column, row)
        tty.shows("Terminal interface ›")
        tty.send(b"Initial\r")
        tty.shows("Initial ›")

    def test_launcher_uses_the_global_default_directory(self):
        destination = self.work / "Start here"
        put(destination / "launch-marker.md", "# Launcher")
        put(self.user / "rc", f"/\n    default_directory={shlex.quote(str(destination))}\n")
        self.launch(args=["--launcher"]).shows("launch-marker.md")

    def test_chroot_opens_an_ordinary_directory_as_a_folder_tab(self):
        put(self.work / "unfinished/inner.txt", "inside")
        put(self.work / "outside.txt", "outside")
        tty = self.launch()
        self.command(tty, "Focus files")
        tty.send(b":chroot unfinished\r")
        tty.shows("[folder]")
        tty.shows("inner.txt")
        tty.send(b":cd ..\r")
        tty.wait_for(lambda lines: any("inner.txt" in line for line in lines) and not any("outside.txt" in line for line in lines))
        self.command(tty, "Close document tab")
        tty.shows("outside.txt")

    @unittest.skipIf(process_confined(), "Edition selection is unavailable in a Samuel sandbox")
    def test_level_preview_can_be_unlocked_and_relocked_across_restarts(self):
        source = REPO / "etc/default/levels.json"
        put(self.data / "etc/default/levels.json", source.read_text())
        tty = self.launch()
        self.command(tty, "YHWH-ness")
        tty.shows("Upgrade to YHWH Pro")
        tty.send("曰 · Upgrade to YHWH Pro!\r".encode())
        tty.shows("Steal Upgrade")
        tty.send(b"Steal Upgrade\r")
        tty.shows("Hey Josh, take a look around.")
        tty.send(F10)
        tty.wait_exit()
        restarted = self.launch()
        self.command(restarted, "YHWH-ness")
        restarted.shows("YHWH-ness · 曰")
        restarted.send("Genesis · Free\r".encode())
        restarted.shows("Welcome to We.")
        restarted.shows("Where are you?")
        restarted.shows("Hey Abe, can I stay with you for a bit?")
        self.command(restarted, "About YHWH")
        restarted.shows("God is a four letter word.")
        restarted.shows("LD is a four letter word.")
        self.command(restarted, "YHWH-ness")
        restarted.send(b"Dawkins\r")
        restarted.shows("Welcome to We.")
        restarted.shows("God is a meme.")
        self.command(restarted, "YHWH-ness")
        restarted.shows("YHWH-ness · Dawkins")
        restarted.send("曰 · Pro\r".encode())
        restarted.shows("Hey Josh, take a look around.")
        self.command(restarted, "YHWH-ness")
        restarted.shows("Unsteal Upgrade")
        restarted.send(b"Unsteal Upgrade\r")
        restarted.shows("Hey Mo, take a look around.")
        self.command(restarted, "YHWH-ness")
        restarted.shows("Upgrade to YHWH Pro")
        restarted.send(b"\x1b")
        restarted.send(F10)
        restarted.wait_exit()
        locked = self.launch()
        self.command(locked, "YHWH-ness")
        locked.shows("YHWH-ness · Exodus")
        locked.wait_for(lambda lines: any("Upgrade to YHWH Pro" in line for line in lines)
                        and not any("Exodus · Free" in line for line in lines))

    def test_samuel_uses_dave_and_preserves_the_host_profile(self):
        source = REPO / "etc/default/levels.json"
        put(self.data / "etc/default/levels.json", source.read_text())
        profile = Path(self.env["SHADDAI_PREFIX"]) / "var/edition.json"
        saved = '{"selected":140,"unlocked":140}\n'
        put(profile, saved)
        self.env["YHWH_SANDBOX"] = "1"
        tty = self.launch()
        self.command(tty, "YHWH-ness")
        tty.shows("Dave. I’m in the box.")
        self.assertEqual(profile.read_text(), saved)

    def test_shared_config_key_exec_world_overlay_books_email_and_fonts(self):
        put(self.user / "rc", '/\n    terminal=false\n    show_hidden=false\n')
        put(self.user / "etc/profile", "export FROM_PROFILE=shared-profile\n")
        inbox = Path(self.env["SHADDAI_PREFIX"]) / "var/inbox.json"
        put(inbox, json.dumps({"letters": {"inspect": {"read": False, "at": time()}}}))
        project = self.work / "My Project"
        put(project / ".yhwh/rc", '.\n    show_hidden=true\n')
        put(project / ".yhwh/etc/keys/f12", '#!/bin/sh\nprintf "key from %s\\n" "$FROM_PROFILE"\n', 0o755)
        put(project / ".local-note", "hidden by parent\n")
        put(project / "note.md", "# Shared note\n")
        tty = self.launch()
        tty.send(b":cd My Project\r")
        tty.shows(".local-note")
        tty.send(b"\x1b[24~")
        tty.shows("key from shared-profile")
        tty.send(b"q")
        self.command(tty, "Focus terminal")
        tty.shows("Shell 1")
        tty.send(b'printf "%s|%s\\n" "$FROM_PROFILE" "${PWD##*/}"\r')
        tty.exact_line("shared-profile|My Project")
        self.command(tty, "Need Some Help?", b"\x1bp")
        tty.send(b"God\r")
        tty.shows("[God]")
        tty.shows("extra/")
        tty.send(b"G\r")
        tty.shows("shared world overlay")
        self.command(tty, "Leave world")
        tty.shows("My Project")
        self.command(tty, "Books · Sinai")
        # Select the link by title and observe the argument supplied to the browser.
        tty.shows("Genesis")
        tty.send(b"Genesis\r")
        tty.wait_for(lambda _: self.opened.is_file())
        self.assertEqual(self.opened.read_text().strip(), "https://example.org/genesis")
        self.command(tty, "Piece offering")
        tty.shows("File to offer")
        tty.send(b"\x15note.md\r")
        tty.shows("Email draft")
        tty.shows("File to attach")
        tty.send(b"\x1bg")
        tty.shows("Open draft in mail client")
        tty.send(b"Open draft in mail client\r")
        tty.wait_for(lambda _: self.opened.read_text().startswith("mailto:"))
        self.command(tty, "Inbox")
        tty.shows("Back to workspace")
        tty.shows("I came down to look")
        tty.send(b"I came down to look\r")
        tty.shows("Shell letter")
        tty.send(b"\x1b>")
        tty.shows("YHWH's sources")
        self.assertFalse(any(" -We the Nameless." in line for line in tty.screen.display))
        tty.send(b"\r")
        tty.shows("Ok so YHWH mentions that Sodom and Gomorrah are:")
        tty.send(b"\x1b>")
        tty.shows("From Genesis 18:20–21 -We the Nameless.")
        tty.send(b"\x1bg")
        tty.shows("Open link")
        tty.send(b"We the Nameless\r")
        tty.wait_for(lambda _: self.opened.read_text().strip() == "https://www.amazon.com/dp/B0HNQ23QKT")
        self.command(tty, "Settings")
        tty.send(b"Browse console fonts\r")
        tty.shows("Terminal device: /dev/pts/")
        tty.send(F10)
        tty.wait_exit()

    def test_settings_write_directory_scope(self):
        note = put(self.work / ".hidden", "hidden initially\n")
        put(self.user / "rc", '/\n    show_hidden=false\n')
        tty = self.launch()
        self.command(tty, "Settings")
        tty.shows("Files and editor")
        tty.send(b"Files and editor\r")
        tty.shows("Hidden files")
        tty.send(b"Hidden files\r")
        tty.shows("Hidden files")
        tty.send(b"\x15true\r")
        tty.shows("Apply settings to")
        tty.send(os.fsencode(self.work) + b"\r")
        tty.shows(note.name)
        self.assertIn("\nshow_hidden='true'\n", settings_file(self.user, self.work).read_text())
        self.assertEqual((self.user / "rc").read_text(), '/\n    show_hidden=false\n')
        tty.send(F10)
        tty.wait_exit()

    def test_eternal_launches_interactive_codex_in_the_current_folder(self):
        argv = self.work.parent / "argv"
        input_file = self.work.parent / "codex-input"
        codex = put(self.work.parent / "codex test", f"""#!/bin/sh
set -eu
test -t 0 && test -t 1 && test -t 2
test -z "${{YHWH_TAB_ANCHOR-}}${{YHWH_TTY_SOCKET-}}${{YHWH_APP_CONTROL-}}${{YHWH_APP_MAILBOX-}}${{YHWH_MAILBOX-}}"
printf '%s\\0' "$@" >> {shlex.quote(str(argv))}
printf 'Codex in %s\\n' "$PWD"
IFS= read -r line
printf '%s' "$line" > {shlex.quote(str(input_file))}
printf 'Codex received input\\n'
""", 0o755)
        prefix = Path(self.env["SHADDAI_PREFIX"])
        put(prefix / "etc/config.toml", '[agent]\nbackend="command"\ncommand=["false"]\n')
        self.env.update(YHWH_CODEX=f"../../{codex.name}", YHWH_SANDBOX="1", YHWH_APP_CONTROL="inherited",
                        YHWH_APP_MAILBOX="inherited", YHWH_MAILBOX="inherited")
        work = self.work / "sub folder"
        work.mkdir()
        tty = self.launch()
        tty.send(b":")
        tty.shows("Command (help for keys)")
        tty.send(b"cd sub folder\r")
        tty.shows("↗  sub folder")
        tty.send(b"\x14\x1b1")
        self.command(tty, "Eternal")
        tty.shows(f"Codex in {work}")
        chat = REPO / "etc/chat"
        instructions = (chat / "AGENTS.md").read_text(encoding="utf-8").rstrip() + "\n\n" + (chat / "samuel.md").read_text(encoding="utf-8")
        launched_argv = argv.read_bytes()
        self.assertEqual(launched_argv.decode().split("\0")[:-1], [
            "-c", "developer_instructions=" + json.dumps(instructions, ensure_ascii=False),
            "-c", 'model_reasoning_effort="max"',
            "--sandbox", "read-only", "--ask-for-approval", "never",
        ])
        tty.send(b"\x1b[47;6u")
        tty.shows("Configure keys")
        tty.send(b"Shortcut guide\r")
        tty.shows("Help & keys")
        tty.send(b"\x1b")
        tty.shows(f"Codex in {work}")
        tty.wait_for(lambda lines: not any("Help & keys" in line for line in lines))
        tty.send(b"/")
        tty.shows("Slash commands")
        tty.send(b"\x1b")
        tty.shows(f"Codex in {work}")
        tty.wait_for(lambda lines: not any("Slash commands" in line for line in lines))
        def terminal_row():
            return next(i for i, line in enumerate(tty.screen.display) if " Initial " in line and " Eternal " in line)

        original_row = terminal_row()
        tty.send(b"\x1bK")
        tty.wait_for(lambda lines: terminal_row() == original_row - 1)
        tty.send(b"\x1b2")
        tty.wait_for(lambda lines: not any(f"Codex in {work}" in line for line in lines))
        tty.send(b"\x1b[49;5u")
        tty.shows(f"Codex in {work}")
        self.command(tty, "Terminal · shell", prefix=b"\x1bp")
        tty.shows("Shell 1")
        self.assertEqual(terminal_row(), original_row - 1)
        self.command(tty, "Eternal", prefix=b"\x1bp")
        tty.shows(f"Codex in {work}")
        self.assertEqual(terminal_row(), original_row - 1)
        self.assertEqual(argv.read_bytes(), launched_argv)
        tty.send(b"?\x1b[47;5u")
        tty.shows("Slash commands")
        tty.send(b"\x1b")
        tty.wait_for(lambda lines: not any("Slash commands" in line for line in lines))
        tty.send(b"\x10Hello Codex?\r")
        tty.shows("Codex received input")
        self.assertEqual(input_file.read_bytes(), b"?\x10Hello Codex?")
        tty.shows("Enter Back")
        tty.send(b"\r")
        tty.send(FOCUS_FILES)
        tty.send(b":")
        tty.shows("Command (help for keys)")
        tty.send(b"eternal\r")
        tty.shows(f"Codex in {work}")
        tty.send(F10)
        tty.wait_exit()

    def test_saved_conversations_open_as_an_archive(self):
        prefix = Path(self.env["SHADDAI_PREFIX"])
        archive = {
            str(self.work): {"messages": [{"role": "assistant", "content": "An old Codex reply."}],
                             "draft": "An old draft."},
        }
        put(prefix / "var/conversation.json", json.dumps(archive))
        tty = self.launch()
        self.command(tty, "Saved conversations")
        tty.shows("An old Codex reply.")
        tty.shows("An old draft.")
        tty.send(F10)
        tty.wait_exit()

    def test_autosave_updates_disk_and_stops_on_external_edit(self):
        put(self.user / "rc", '/\n    autosave=true\n')
        note = put(self.work / "notes.md", "# Note\r\n")
        note.write_bytes(b"# Note\r\n")
        tty = self.launch(args=[note])
        tty.send(b"iFirst ")
        tty.wait_for(lambda _: note.read_bytes() == b"First # Note\r\n")
        note.write_bytes(b"external\r\n")
        tty.send(b"Second ")
        tty.shows("Changed on disk.")
        self.assertEqual(note.read_bytes(), b"external\r\n")
        tty.send(F10)
        tty.shows("Discard unsaved edits")
        tty.send(b"y\r")
        tty.wait_exit()

    def test_open_from_the_embedded_shell_routes_to_the_same_workspace_tab(self):
        with TemporaryDirectory() as temp, socket.socket(socket.AF_UNIX) as probe:
            try:
                probe.bind(str(Path(temp) / "open.sock"))
            except PermissionError as error:
                self.skipTest(f"Unix socket bind is restricted: {error}")
        put(self.user / "rc", '/\n    terminal=true\n')
        note = put(self.work / "a note.md", "# Opened through the socket\n")
        tty = self.launch()
        self.command(tty, "Focus terminal")
        tty.shows("Shell 1")
        tty.send(shlex.join([str(LAUNCHER), str(note)]).encode() + b"\r")
        tty.shows("# Opened through the socket")
        tty.shows("Shell 1")
        tty.send(b"\x1b]")  # one workspace tab still exists
        tty.shows("# Opened through the socket")
        tty.send(F10)
        tty.wait_exit()

    def test_console_font_picker_restores_snapshot_on_cancel(self):
        root = self.work
        helper = LAUNCHER.with_name("shaddai-fonts")
        log = root / "setfont.log"
        put(root / "fake-bin/tty", "#!/bin/sh\necho /dev/tty9\n", 0o755)
        put(root / "fake-bin/setfont", """#!/bin/sh
printf '%s\\n' "$*" >> "$FONT_TEST_LOG"
if [ "$3" = "-O" ]; then
    printf snapshot > "$4"
fi
""", 0o755)
        first = put(root / "fonts/First.psf", "")
        second = put(root / "more-fonts/Second.psf", "")
        tty = WorkspaceTTY(root, launch=helper, args=["--initial", "Second.psf", first.parent, second.parent],
                           env={"PATH": f"{root}/fake-bin:{os.environ['PATH']}", "FONT_TEST_LOG": str(log)})
        self.addCleanup(tty.close)
        tty.shows("Second.psf")
        tty.send(b"p")
        tty.shows("First.psf")
        tty.send(b"q")
        tty.wait_exit()
        commands = log.read_text().splitlines()
        self.assertIn("-O", commands[0])
        self.assertTrue(commands[1].endswith(str(second)))
        self.assertTrue(commands[2].endswith(str(first)))
        self.assertTrue(commands[3].endswith("original.psf"))
