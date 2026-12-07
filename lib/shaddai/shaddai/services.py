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
    return {match[1] or match[3]: web_destination(match) for match in WEB.finditer(text)}


def web_link_at(line, column):
    for match in WEB.finditer(line):
        if match.start() <= column < match.end():
            return web_destination(match)
    return None


def web_destination(match):
    return match[2] or match[3].rstrip(".,)]")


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
            # --quiet still reports permission errors, such as an unreadable /proc/1/root.
            result = subprocess.run([detector, flag, "--quiet"],
                                    stderr=subprocess.DEVNULL, timeout=1, check=False)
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
    def mail_use_policy(self):
        try:
            return self.config.library.json("default/mail-use.json")
        except FileNotFoundError:
            return {}

    @cached_property
    def mail_sources(self):
        try:
            return self.config.library.json("default/mail-sources.json")
        except FileNotFoundError:
            return {}

    @cached_property
    def letters(self):
        work = self.config.library.json("default/action-letters.json") if self.config.library.etc else {}
        recurring = {key: letter for _, series in self.recurring_mail for key, letter in series.items()}
        local = (*self.mode_letters, *self.mail_use_policy.get("special", []), *self.mail_use_policy.get("invitations", []))
        return work | self.email_letters | {letter["id"]: letter for letter in local} | recurring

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

    def mail_citation(self, letter, fallback=None):
        return self.mail_sources.get(letter.get("id", "").partition(":")[0]) or letter.get("verse") or fallback

    def mail_envelope(self, letter, level_id, index=0):
        profile = self.mode_mail.get("delivery", {}).get(level_id, {})
        to = profile.get("name", letter.get("to", "Abe"))
        if level_id == "genesis" and letter.get("id") == "seedis":
            to = letter["to"]
        return {"to": to, "verse": self.mail_citation(letter, profile.get("verses", [None])[0])}

    def mail_collections(self, level):
        personal = level in ("samuel", "exodus")
        authored = [letter["id"] for letter in self.mode_letters if letter["level"] == level] if personal else list(self.email_letters)
        wayward = [letter["id"] for letter in self.mode_letters if letter.get("mayMisdeliver")
                   and level in self.mode_mail.get("misdelivery", {}).get("levels", [])]
        recurring = [key for config, templates in self.recurring_mail
                     if level == config.get("letter", {}).get("level") for key in templates]
        special = [letter["id"] for letter in self.mail_use_policy.get("special", [])
                   if not personal or "afterBlockMinutes" in letter]
        return authored, wayward, recurring, special

    def preview_mail(self, level):
        level_id = level["id"]
        if level_id == "dawkins":
            return ()
        if level_id == "nietzsche":
            return ("inspect",) if "inspect" in self.letters else ()
        authored, wayward, recurring, special = self.mail_collections(level_id)
        work = () if level_id in ("samuel", "exodus") else tuple(key for key in (*WALK, "offering") if key in self.letters)
        guides = [letter["id"] for letter in self.mail_use_policy.get("invitations", [])
                  if letter["feature"] in self.mail_guide_features]
        return tuple(dict.fromkeys([*authored, *work, *wayward, *recurring, *special, *guides]))

    # Match the feature names exposed by the workspace's own commands.
    mail_guide_features = {"places", "songs", "verses", "terminal", "eternal", "tabs", "search", "hotkeys"}

    def mail_enabled(self):
        return (self.config["agent"]["mail"] and self.config.library.etc
                and self.config.yhwh.values.get("inbox") != "false")

    def record_letter(self, state, candidate, level_id, now):
        letters = state.setdefault("letters", {})
        letter = self.inbox_letter(candidate)
        letters[candidate] = {"read": False, "at": now, "sender": letter.get("sender", SENDER),
                              **self.mail_envelope(letter, level_id)}
        state["last"] = now
        if "afterBlockMinutes" not in letter:
            use = state["mail_use"]
            use["delivered"] += 1
            use.pop("pending", None)

    @staticmethod
    def crossed(previous, current, milestones, repeat, unit=1):
        last = milestones[-1] * unit
        return (any(previous < point * unit <= current for point in milestones)
                or max(0, current - last) // (repeat * unit) > max(0, previous - last) // (repeat * unit))

    def record_mail_use(self, state, level, enabled, feature=None, active_ms=0, read_id=None):
        policy = self.mail_use_policy
        if not policy or not (feature or active_ms > 0 or read_id):
            return False
        letters = state.get("letters", {})
        use = state.setdefault("mail_use", {
            "active_ms": 0, "features": [], "mode_actions": {}, "delivered": 0,
            "read_ids": [key for key, row in letters.items() if row.get("read") and key != read_id],
        })
        changed = earned = False
        if active_ms > 0:
            total = use["active_ms"] + active_ms
            earned = self.crossed(use["active_ms"], total, policy["lifetimeMinutes"],
                                  policy["laterLifetimeMinutes"], 60000)
            use["active_ms"] = total
            changed = True
        if feature:
            if feature not in use["features"]:
                use["features"].append(feature)
                earned = True
            count = use["mode_actions"].get(level, 0)
            use["mode_actions"][level] = count + 1
            earned |= self.crossed(count, count + 1, policy["modeActions"], policy["laterModeActions"])
            changed = True
        if read_id in letters and read_id not in use["read_ids"]:
            count = len(use["read_ids"])
            use["read_ids"].append(read_id)
            earned |= self.crossed(count, count + 1, policy["readCounts"], policy["laterReadCount"])
            changed = True

        if not enabled or state.get("blocked") or level == "dawkins":
            changed |= use.pop("pending", None) is not None
        elif earned and (level != "nietzsche" or feature == "terminal") and use.get("pending", {}).get("level") != level:
            use["pending"] = {"level": level, "feature": feature}
        return changed

    def choose_mail(self, state, level, now, enabled, active):
        if not enabled or level == "dawkins" or now - state.get("last", float("-inf")) < self.config["agent"]["mail_interval"]:
            return None
        received = {key.partition(":")[0] for key in state.get("letters", {})}

        def available(keys):
            return next((key for key in keys if key in self.letters and key not in received
                         and (level != "nietzsche" or key == "inspect")), None)

        policy = self.mail_use_policy
        if state.get("blocked"):
            blocked_at = state.get("blocked_at", float("inf"))
            return available(letter["id"] for letter in policy.get("special", [])
                             if "afterBlockMinutes" in letter and now >= blocked_at + letter["afterBlockMinutes"] * 60)
        use = state.get("mail_use", {})
        pending = use.get("pending", {})
        if not active or not pending or pending.get("level") != level:
            return None
        invitation = available(letter["id"] for letter in policy["invitations"]
                               if letter["feature"] in self.mail_guide_features and letter["feature"] not in use["features"])
        authored, wayward, recurring, special = self.mail_collections(level)
        local = datetime.fromtimestamp(now)
        unlocked_special = []
        for key in special:
            series = self.letters[key].get("series")
            if key == "seedis" and local.hour == local.minute == 0:
                unlocked_special.insert(0, key)
            elif (series == "name" and (local.hour < 6 or local.hour >= 22)
                  or series == "overnight" and (local.hour < 7 or local.hour >= 21)):
                unlocked_special.append(key)
        extra = available([*unlocked_special, *recurring, *wayward])
        if use["delivered"] % 3 == 1 and invitation:
            return invitation
        if use["delivered"] % 3 == 2 and extra:
            return extra
        if level not in ("samuel", "exodus"):
            feature_letters = {"files": "house", "save": "bread", "places": "seed",
                               "terminal": "inspect", "tabs": "covenant"}
            authored = [feature_letters.get(pending.get("feature")), *authored, *WALK, "offering"]
        return available(authored) or invitation or extra

    def delivery(self, feature=None, *, active_ms=0):
        if not self.mail_use_policy:
            return
        active = bool(feature or active_ms > 0)
        if not active:
            inbox = self.state("inbox")
            if not inbox.get("blocked") and "poke_due_at" not in inbox:
                return False
        level = self.current_level().get("id", "genesis")
        enabled = self.mail_enabled()
        delivered = False

        def deliver(state):
            nonlocal delivered
            now = time()
            changed = state.pop("poke_due_at", None) is not None
            changed |= self.record_mail_use(state, level, enabled, feature, active_ms)
            if candidate := self.choose_mail(state, level, now, enabled, active):
                self.record_letter(state, candidate, level, now)
                delivered = True
                return True
            return changed

        self.update("inbox", deliver)
        return delivered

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
        level = self.current_level().get("id", "genesis")
        enabled = self.mail_enabled()
        message = {}

        def mark_read(state):
            receipt = state["letters"][key]
            message.update(receipt)
            if receipt["read"]:
                return False
            receipt["read"] = True
            self.record_mail_use(state, level, enabled, read_id=key)
            now = time()
            if candidate := self.choose_mail(state, level, now, enabled, True):
                self.record_letter(state, candidate, level, now)
            return True

        self.update("inbox", mark_read)
        return self.letter_details(key, message)

    def letter_details(self, key, message):
        letter = self.inbox_letter(key)
        title = address_letter(letter, message, letter["title"])
        body = address_letter(letter, message, self.words[letter["textKey"]])
        to = message.get("to") or letter.get("to") or "Abe"
        envelope = f"From: {message.get('sender') or letter.get('sender') or SENDER}\nTo: {to}"
        for field in ("cc", "bcc"):
            if letter.get(field):
                envelope += f"\n{field.upper()}: {', '.join(letter[field])}"
        if "at" in message:
            date = datetime.fromtimestamp(message["at"]).astimezone().isoformat(timespec="minutes")
            envelope += f"\nDate: {date}"
        return title, f"{envelope}\n\n{body}", self.mail_citation(letter, message.get("verse"))

    def block(self, blocked):
        def change(state):
            if bool(state.get("blocked")) == blocked:
                return False
            state["blocked"] = blocked
            if blocked:
                state["blocked_at"] = time()
                state.get("mail_use", {}).pop("pending", None)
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
        label = (first + (suffix or "")).replace("–", "-")
        exact = [verse for verse in verses if verse["verse"].replace("–", "-") == label]
        requested = range(int(first), int(last or first) + 1)
        return exact or [verse for verse in verses if any(
            number in requested for number in verse["numbers"]
        )]

    def conversation(self, directory):
        return self.state("conversation").get(str(directory), {})
