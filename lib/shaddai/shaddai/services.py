"""Local letters and readers for shared YHWH data."""

from datetime import datetime
import fcntl
from functools import cached_property
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
from time import time

from .config import atomic_write


SENDER = "yhwh@thedynamiclinker.com"
WALK = {
    "house": "Open a file", "bread": "Save a file", "seed": "Visit another world",
    "inspect": "Open the terminal", "covenant": "Open another tab", "navigate": "Explore a directory",
}
WEB = re.compile(r"\[([^\]\n]+)\]\((https?://[^\s)]+)\)|(https?://[^\s<>]+)")
HEBREW_MARKS = re.compile(r"[\u0591-\u05bd\u05bf\u05c1\u05c2\u05c4\u05c5\u05c7]")


def address_letter(letter, receipt, text):
    original = (letter.get("level") and letter.get("to")) or "Abe"
    to = receipt.get("to")
    if not to or to in (original, letter.get("to")):
        return text
    return re.sub(rf"\b{re.escape(original)}\b(?![’']s\b| inbox\b)", lambda _: to, text, flags=re.I)


def web_links(text):
    return {match[1] or match[3]: match[2] or match[3].rstrip(".,)]")
            for match in WEB.finditer(text)}


def read_json(path, default):
    try:
        return json.loads(path.read_text())
    except FileNotFoundError:
        return default


def process_confined():
    if os.environ.get("YHWH_SANDBOX") == "1" or os.environ.get("APP_SANDBOX_CONTAINER_ID"):
        return True
    if sys.platform != "linux":
        return False
    if os.environ.get("container") or any(Path(path).exists() for path in (
        "/.dockerenv", "/.flatpak-info", "/run/.containerenv", "/run/systemd/container",
    )):
        return True
    try:
        if not Path("/").samefile("/proc/1/root"):
            return True
    except OSError:
        pass
    if os.geteuid() == 0:
        try:
            if Path("/proc/self/uid_map").read_text().split() != ["0", "0", "4294967295"]:
                return True
        except OSError:
            pass
    try:
        groups = Path("/proc/1/cgroup").read_text()
    except OSError:
        groups = ""
    if re.search(r"(?:^|[/.:\-])(?:docker|libpod|kubepods|lxc|containerd)(?:[/.:\-]|$)", groups, re.M):
        return True
    detector = shutil.which("systemd-detect-virt",
                            path="/run/wrappers/bin:/run/current-system/sw/bin:/usr/bin:/bin:/usr/sbin:/sbin")
    if not detector:
        return False
    for flag in ("--container", "--chroot"):
        try:
            result = subprocess.run([detector, flag, "--quiet"],
                                    timeout=1, check=False)
        except (OSError, subprocess.TimeoutExpired):
            return False
        if result.returncode == 0:
            return True
    return False


class Services:
    def __init__(self, config):
        self.config = config

    @cached_property
    def confined(self):
        return process_confined()

    @property
    def samuel(self):
        return self.host_mode == "samuel"

    @property
    def host_mode(self):
        if self.confined or self.config.yhwh.values.get("backend_permissions", "yolo") != "yolo":
            return "samuel"
        return "exodus" if os.geteuid() == 0 else "genesis"

    @property
    def words(self):
        return self.config.library.json("default/words.json")

    @cached_property
    def authored_mail(self):
        try:
            return self.config.library.json("default/yhwh-emails.json")
        except FileNotFoundError:
            return {}

    @cached_property
    def email_letters(self):
        return {letter["id"]: letter for letter in self.authored_mail.get("messages", [])}

    @cached_property
    def profile_picture_mail(self):
        return self.authored_mail.get("profilePictures", {})

    @cached_property
    def profile_picture_letters(self):
        config = self.profile_picture_mail
        return {letter["id"]: config["letter"] | letter for letter in config.get("messages", [])}

    @cached_property
    def recurring_mail(self):
        series = [(self.profile_picture_mail, self.profile_picture_letters)]
        if config := self.authored_mail.get("astounding"):
            letter = config["letter"]
            series.append((config, {letter["id"]: letter}))
        return series

    @cached_property
    def mode_mail(self):
        try:
            return self.config.library.json("default/mode-mail.json")
        except FileNotFoundError:
            return {}

    @property
    def mode_letters(self):
        return self.mode_mail.get("messages", [])

    @cached_property
    def letters(self):
        work = self.config.library.json("default/action-letters.json") if self.config.library.etc else {}
        recurring = {key: letter for _, series in self.recurring_mail for key, letter in series.items()}
        return work | self.email_letters | {letter["id"]: letter for letter in self.mode_letters} | recurring

    def inbox_letter(self, key):
        return self.letters.get(key.partition(":")[0])

    @cached_property
    def levels(self):
        return self.config.library.json("default/levels.json")

    def song_playlist(self):
        try:
            modes = [level for level in self.levels["levels"] if level.get("song")]
        except FileNotFoundError:
            modes = []
        active = self.current_level().get("id")
        first = next((index for index, level in enumerate(modes) if level["id"] == active), 0)
        try:
            extras = self.config.library.json("default/songs.json")
        except FileNotFoundError:
            extras = []
        return modes[first:] + modes[:first] + extras

    def level_options(self, state=None):
        if state is None:
            state = self.state("edition")
        levels = self.levels["levels"]
        if self.samuel:
            return [level for level in levels if level["id"] == "samuel"]
        levels = [level for level in levels if level["id"] != "samuel"]
        free = [level for level in levels if "offer" not in level]
        return free + [level for level in levels if "offer" in level and level["energy"] == state.get("unlocked")]

    def current_level(self):
        state = self.state("edition")
        try:
            choices = self.level_options(state)
        except FileNotFoundError:
            return {}
        if self.samuel:
            return choices[0]
        values = self.config.yhwh.values
        genesis = next(level for level in choices if level["id"] == "genesis")
        automatic = next(level for level in choices if level["id"] == self.host_mode)
        selected = state.get("selected")
        previous = next((level for level in self.levels["levels"] if level["energy"] == selected), None)
        if previous and previous["id"] == "samuel":
            return genesis
        for level in choices:
            if level["energy"] == selected:
                return level
        if values.get("mode") == "samuel" or values.get("theme") == "samuel":
            return genesis
        if values.get("mode") == "auto":
            return automatic
        for level in choices:
            if "offer" not in level and level["id"] == values.get("mode"):
                return level
        amount = self.energy(values)
        theme = values.get("theme")
        theme = {"pro": "exodus", "yhwh": "genesis"}.get(theme, theme)
        if theme == "exodus":
            return next(level for level in choices if level["id"] == theme)
        if theme == "dawkins" or amount == 0:
            return choices[0]
        if theme == "nietzsche" or amount < 100:
            return next(level for level in choices if level["id"] == "nietzsche")
        return automatic

    def select_level(self, level, *, unlock=False):
        if self.samuel:
            if not unlock and level["id"] == "samuel":
                return
            raise ValueError("Samuel is active in this sandbox.")

        def select(state):
            energy = level["energy"]
            options = self.level_options(state)
            edition = next((item for item in self.levels["levels"] if "offer" in item and item not in options), None)
            if unlock:
                if edition != level:
                    raise ValueError("Reopen the upgrade preview to see the current offer.")
                state["unlocked"] = energy
            elif level not in options:
                raise ValueError("That edition is locked.")
            state["selected"] = energy
            return True
        self.update("edition", select)

    def unsteal_upgrade(self, level):
        if self.samuel:
            raise ValueError("Samuel is active in this sandbox.")

        def relock(state):
            options = self.level_options(state)
            if options[-1] != level or "offer" not in level:
                raise ValueError("Reopen YHWH-ness to see the unlocked upgrades.")
            previous = options[-2]
            state["unlocked"] = previous["energy"]
            if state.get("selected") == level["energy"]:
                state["selected"] = previous["energy"]
            return True
        self.update("edition", relock)

    def address(self, text, name_index=0):
        names = self.current_level().get("names")
        return re.sub(r"\bAbe\b", lambda _: names[name_index % len(names)], text, flags=re.I) if names else text

    def state(self, name):
        return read_json(self.config.state / f"{name}.json", {})

    def update(self, name, change):
        # A second workspace may receive a letter or save a draft concurrently.
        directory = self.config.state
        directory.mkdir(mode=0o700, parents=True, exist_ok=True)
        fd = os.open(directory / f"{name}.lock", os.O_CREAT | os.O_RDWR, 0o600)
        with os.fdopen(fd, "r+b") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            state = self.state(name)
            if change(state):
                atomic_write(directory / f"{name}.json", (json.dumps(state, indent=2, ensure_ascii=True) + "\n").encode())

    @staticmethod
    def energy(values):
        try:
            return min(100, max(0, int(values.get("energy", "100"))))
        except ValueError:
            return 100

    def pending_letters(self, level_id, energy, work):
        if level_id in ("samuel", "exodus"):
            return tuple(letter["id"] for letter in self.mode_letters if letter["level"] == level_id)
        if energy >= 100:
            return (*work, *self.email_letters)
        return ("inspect",) if energy > 0 and "inspect" in work else ()

    def misdelivery_for(self, level_id):
        config = self.mode_mail.get("misdelivery", {})
        return config if level_id in config.get("levels", []) else None

    def mail_envelope(self, letter, level_id, index):
        profile = self.mode_mail.get("delivery", {}).get(level_id)
        to, verse = letter.get("to", "Abe"), letter.get("verse")
        if profile:
            to = profile["name"]
            if not verse or not verse.startswith(tuple(book + " " for book in profile["books"])):
                choices = profile["verses"]
                verse = choices[index % len(choices)]
        return {"to": to, "verse": verse}

    def preview_mail(self, level):
        work = tuple(key for key in WALK if key in self.letters)
        choices = self.pending_letters(level["id"], level["energy"], work)
        if self.misdelivery_for(level["id"]):
            choices += tuple(letter["id"] for letter in self.mode_letters if letter.get("mayMisdeliver"))
        for config, templates in self.recurring_mail:
            if level["id"] == config.get("letter", {}).get("level"):
                choices += tuple(templates)
        return tuple(dict.fromkeys(choices))

    def mail_enabled(self):
        return (self.config["agent"]["mail"] and self.config.library.etc
                and self.config.yhwh.values.get("inbox") != "false")

    def record_letter(self, state, candidate, level_id, now):
        letters = state.setdefault("letters", {})
        letter = self.inbox_letter(candidate)
        letters[candidate] = {"read": False, "at": now, **self.mail_envelope(letter, level_id, len(letters))}
        state["last"] = now

    def poke(self, *, pressed=False, immediate=False):
        if not pressed and self.state("inbox").get("poke_due_at") is None:
            return "", None
        enabled = self.mail_enabled()
        level = self.current_level() if enabled else {}
        level_id = level.get("id")
        energy = level.get("energy", self.energy(self.config.yhwh.values))
        pending = self.pending_letters(level_id, energy, ()) if enabled else ()
        message, due = "", None

        def update(state):
            nonlocal message, due
            now = time()
            due = state.get("poke_due_at")
            changed = False

            def next_letter():
                if not state.get("blocked"):
                    return next((key for key in pending if key not in state.get("letters", {})), None)

            if due is not None and now >= due and not immediate:
                del state["poke_due_at"]
                due, changed = None, True
                if candidate := next_letter():
                    self.record_letter(state, candidate, level_id, now)
                    message = "YHWH sent you a letter."
            if not pressed:
                return changed
            candidate = next_letter()
            if candidate is None:
                message = "No YHWH letter is available in this mode with the current Inbox settings."
                return changed
            if immediate:
                state.pop("poke_due_at", None)
                due = None
                self.record_letter(state, candidate, level_id, now)
                message = "YHWH sent you a letter."
                return True
            if due is not None:
                message = "A letter from YHWH is already queued."
                return changed
            due = state["poke_due_at"] = now + 60
            message = "YHWH will send a letter in one minute."
            return True

        self.update("inbox", update)
        return message, due

    def next_recurring_letter(self, letters, level_id, now):
        due_letters = []
        for config, templates in self.recurring_mail:
            if not templates or level_id != config["letter"]["level"]:
                continue
            previous = next((key for key in reversed(letters)
                             if key.partition(":")[0] in templates and key.partition(":")[2].isdigit()), None)
            since = letters.get(previous, next(iter(letters.values()), {})).get("at")
            if since is None:
                continue
            due = since + config["intervalMinutes"] * 60
            if now >= due:
                sequence = int(previous.partition(":")[2]) + 1 if previous else 0
                key = f"{tuple(templates)[sequence % len(templates)]}:{sequence}"
                due_letters.append((due, key))
        if due_letters:
            return min(due_letters, key=lambda entry: entry[0])[1]

    def delivery(self, key):
        if not self.mail_enabled():
            return
        shared_config = self.config.yhwh.active
        if not shared_config and not os.environ.get("YHWH_HOME"):
            return
        values = self.config.yhwh.values
        level = self.current_level()
        level_id = level.get("id")
        energy = level.get("energy", self.energy(values))
        pending = self.pending_letters(level_id, energy, (key,) if shared_config else ())
        misdelivery = self.misdelivery_for(level_id)
        misdelivery_interval = misdelivery["intervalMinutes"] * 60 if misdelivery else None
        if not pending and misdelivery_interval is None:
            return

        def deliver(state):
            now = time()
            if state.get("blocked") or now - state.get("last", 0) < self.config["agent"]["mail_interval"]:
                return False
            letters = state.setdefault("letters", {})
            candidate = None
            if misdelivery_interval is not None:
                first_arrival = next(iter(letters.values()), {}).get("at")
                since = state.get("last_misdelivery", first_arrival)
                if since is not None and now - since >= misdelivery_interval:
                    candidate = next((letter["id"] for letter in self.mode_letters
                                      if letter.get("mayMisdeliver") and letter["id"] not in letters), None)
                    if candidate is not None:
                        state["last_misdelivery"] = now
            if candidate is None:
                candidate = (key if key in pending and key not in letters
                             else self.next_recurring_letter(letters, level_id, now))
            if candidate is None and state.get("poke_due_at") is None:
                candidate = next((letter_id for letter_id in pending if letter_id not in letters), None)
            if candidate is None:
                return False
            self.record_letter(state, candidate, level_id, now)
            return True

        self.update("inbox", deliver)

    def walk(self, key):
        if self.config.yhwh.values.get("narrative") != "true":
            return

        def record(state):
            steps = state.setdefault("steps", [])
            if key in steps:
                return False
            steps.append(key)
            return True

        self.update("walk", record)

    def letter(self, key):
        def mark_read(state):
            state["letters"][key]["read"] = True
            return True

        message = self.state("inbox")["letters"][key]
        self.update("inbox", mark_read)
        return self.letter_details(key, message)

    def letter_details(self, key, message):
        letter = self.inbox_letter(key)
        title = address_letter(letter, message, letter["title"])
        body = address_letter(letter, message, self.words[letter["textKey"]])
        to = message.get("to") or letter.get("to") or "Abe"
        envelope = f"From: {SENDER}\nTo: {to}"
        if "at" in message:
            date = datetime.fromtimestamp(message["at"]).astimezone().isoformat(timespec="minutes")
            envelope += f"\nDate: {date}"
        return title, f"{envelope}\n\n{body}", message.get("verse", letter.get("verse"))

    def block(self, blocked):
        def change(state):
            state["blocked"] = blocked
            return True

        self.update("inbox", change)

    @cached_property
    def verses(self):
        data = self.config.library.json("verses/we-the-nameless.json")
        if data["schemaVersion"] != 1:
            raise ValueError("Unsupported verse library format")
        books = {}
        for verse in data["verses"]:
            if not verse["variant"] and verse["chapter"]:
                books.setdefault(verse["book"], {}).setdefault(verse["chapter"], []).append(verse)
        return books

    def commentary(self, verse):
        return self.state("verse-commentary").get("commentaries", {}).get(verse["id"], {}).get("text", verse["commentary"])

    @cached_property
    def mail_display(self):
        try:
            return self.config.library.json("verses/mail-display.json")
        except FileNotFoundError:
            return {}

    def mail_original(self, verse):
        original = self.mail_display.get(verse["id"], {}).get("originalText")
        return original if original is not None else HEBREW_MARKS.sub("", verse["original"])

    def cited_verses(self, reference):
        match = re.fullmatch(r"(.+) (\d+):(\d+)([a-z]|[-–](\d+))?", reference)
        if not match:
            return []
        book, chapter, first, suffix, last = match.groups()
        verses = self.verses.get(book, {}).get(chapter, [])
        exact = [verse for verse in verses if verse["verse"] == first + (suffix or "")]
        requested = range(int(first), int(last or first) + 1)
        return exact or [verse for verse in verses if any(
            number in requested for number in verse["numbers"]
        )]

    def conversation(self, directory):
        return self.state("conversation").get(str(directory), {})
