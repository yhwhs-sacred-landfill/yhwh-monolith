"""YHWH's filesystem and shell contracts. No desktop runtime is needed."""

from dataclasses import dataclass, replace
import json
import os
from pathlib import Path
import re
from shlex import quote
import shutil
from stat import S_ISREG
import subprocess
from tempfile import TemporaryFile

from .common import DEFAULTS, VALUES, call, runtime


def config_home():
    return Path(os.environ.get("YHWH_CONFIG_HOME") or
                Path(os.environ.get("XDG_CONFIG_HOME") or Path.home() / ".config") / "yhwh").expanduser().absolute()


def user_prefix():
    return Path(os.environ.get("YHWH_USER_PREFIX") or os.environ.get("YHWH_CONFIG_HOME") or
                Path.home() / ".yhwh").expanduser().absolute()


KEY_DIRECTIVE = re.compile(r"\s*#\s*yhwh-key\s+(\S+)\s+([a-z0-9][a-z0-9-]*)(?:\s+(files|editor|terminal|video))?\s*")


def key_directive(line):
    match = KEY_DIRECTIVE.fullmatch(line)
    if not match:
        return None
    stroke, command, pane = match.groups()
    *modifiers, key = stroke.lower().replace("+", "/").split("/")
    order = ("ctrl", "alt", "shift", "meta")
    aliases = {"control": "ctrl", "option": "alt", "command": "meta", "cmd": "meta", "esc": "escape"}
    modifiers = [aliases.get(part, part) for part in modifiers]
    key = aliases.get(key, key)
    if len(set(modifiers)) != len(modifiers) or set(modifiers) - set(order) or key in order or not re.fullmatch(r"[a-z0-9][a-z0-9_-]*", key):
        return None
    return "/".join([*(part for part in order if part in modifiers), key]), command, pane or ""


def home_key_bindings(source, path):
    return {name: KeyFile(name, path, path.parent, 0, "disabled" if command == "off" else "command",
                          "" if command == "off" else command, when)
            for line in source.splitlines() if (fields := key_directive(line))
            for name, command, when in (fields,)}


def save_home_key(path, combo, action, expected, starter, *, when=""):
    from .config import atomic_write

    target = path.resolve()
    lock = target.with_name(f"{target.name}.yhwh-lock")
    fd = os.open(lock, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    try:
        exists = target.exists()
        if exists:
            info = target.lstat()
            if not trusted_file(target) or info.st_uid != os.getuid() or not S_ISREG(info.st_mode):
                raise OSError(f"{path} is managed or shared. Open it in the editor to make changes.")
            if info.st_size > 1024 * 1024:
                raise OSError(f"{path} exceeds 1 MiB.")
            data = target.read_bytes()
        else:
            data = starter.read_bytes()
        source = data.decode()
        if home_key_bindings(source, path).get(combo) != expected:
            raise ValueError("This binding changed on disk. Reload keys before editing.")
        if action is None and not expected:
            return
        updated = "".join(line for line in source.splitlines(keepends=True)
                          if not (fields := key_directive(line)) or fields[0] != combo)
        if action is not None:
            newline = "\r\n" if "\r\n" in source else "\n"
            if updated and not updated.endswith("\n"):
                updated += newline
            scope = f" {when}" if when else ""
            updated += f"# yhwh-key {combo} {action}{scope}{newline}"
        if exists:
            after = target.lstat()
            if (after.st_dev, after.st_ino, after.st_mtime_ns) != (info.st_dev, info.st_ino, info.st_mtime_ns) or target.read_bytes() != data:
                raise ValueError(f"{path} changed on disk. Reload it and try again.")
        atomic_write(target, updated.encode(), info.st_mode & 0o777 if exists else 0o600, replace=exists)
    finally:
        os.close(fd)
        lock.unlink()


def settings_file(prefix, scope):
    return prefix.joinpath("etc/settings.d", *("@" + part for part in Path(scope).absolute().parts[1:]), "rc")


def trusted_file(path):
    try:
        info = path.stat()
    except (FileNotFoundError, NotADirectoryError):
        return False
    if not S_ISREG(info.st_mode):
        return False
    if info.st_uid not in (os.getuid(), 0) or info.st_mode & 0o022:
        raise OSError(f"{path}: shell configuration must be owned by you or root and writable only by its owner")
    return True


def oci_root(path):
    try:
        fd = os.open(path / ".yhwh-oci", os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        with os.fdopen(fd, "rb") as marker:
            return S_ISREG(os.fstat(fd).st_mode) and marker.read(6) == b"image "
    except OSError:
        return False


def sections(text):
    result = []
    for number, line in enumerate(text.splitlines(), 1):
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        if not line[0].isspace():
            result.append((line.strip(), []))
        elif not result:
            raise ValueError(f"line {number}: shell statements need a path above them")
        else:
            result[-1][1].append(re.sub(r"^(?:\t| {1,4})", "", line))
    return result


def shell_output(code, cwd, env):
    # Bash owns expansion. A dedicated descriptor keeps profile output separate.
    with TemporaryFile() as output, TemporaryFile() as errors:
        env = {key: val for key, val in env.items() if key != "BASH_ENV"}
        try:
            result = subprocess.run(
                [os.environ.get("YHWH_BASH") or "bash", "--noprofile", "--norc", "-c",
                 code.replace(">&__OUTPUT__", f">&{output.fileno()}")],
                cwd=cwd, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                stderr=errors, pass_fds=(output.fileno(),), timeout=5,
            )
        except subprocess.TimeoutExpired as error:
            raise ValueError("config shell exceeded 5 seconds") from error
        if result.returncode:
            errors.seek(0)
            raise ValueError(os.fsdecode(errors.read(8000)).strip() or f"shell exited {result.returncode}")
        output.seek(0)
        data = output.read(1024 * 1024 + 1)
        if len(data) > 1024 * 1024:
            raise ValueError("config shell returned over 1 MiB")
        return os.fsdecode(data).split("\0")[:-1]


def assignment_name(key):
    return key.removeprefix("yhwh_")


class Prefixes:
    def __init__(self, path, *, global_only=False):
        self.user = user_prefix()
        config = config_home()
        self.bridge = runtime()
        self.dispatch = None
        self.files, self.warnings = [], []
        if self.bridge:
            try:
                result = call(self.bridge, "config", path, *(["--global"] if global_only else ()))
                self.locations = [(Path(item["directory"]), Path(item["base"])) for item in result["locations"]]
                self.target, self.values, self.environment = path, result["values"], result["environment"]
                self.files = list(map(Path, result["files"]))
                self.warnings = result["warnings"]
                self.bindings = {item["combo"]: KeyFile.from_json(item) for item in result["keys"]}
                self.dispatch = {pane: [KeyFile.from_json(item) for item in bindings]
                                 for pane, bindings in result["dispatch"].items()}
                return
            except (OSError, ValueError, subprocess.TimeoutExpired) as error:
                self.warnings.append(f"YHWH workspace service: {error}")
                self.bridge = None
        system = Path(os.environ.get("YHWH_SYSTEM_CONFIG") or "/etc/yhwh").absolute()
        self.locations = [(prefix, prefix) for prefix in dict.fromkeys((system, config, self.user))]
        if not global_only:
            physical = path.resolve()
            imported = {parent for parent in (physical, *physical.parents) if oci_root(parent)}
            for parent in reversed((path, *path.parents)):
                if oci_root(parent) or (imported and parent.resolve() in imported):
                    break
                if parent / ".yhwh" not in (config, self.user):
                    self.locations.append((parent / ".yhwh", parent))
        self.target = path
        self.environment = dict(os.environ)
        self.values = VALUES.copy()
        home = Path.home() / ".bshrc"
        try:
            if os.environ.get("YHWH_NO_SHELL_RC") != "1" and trusted_file(home):
                self.files.append(home)
                output = shell_output(f"set -a\n. {quote(str(home))}\ncommand env -0 >&__OUTPUT__", home.parent,
                                      {**self.environment, "YHWH_CONFIG_ONLY": "1"})
                for item in output:
                    key, _, value = item.partition("=")
                    if key.startswith("yhwh_") and value != self.environment.get(key):
                        self.values[assignment_name(key)] = value
        except (OSError, ValueError) as error:
            self.warnings.append(f"{home}: {error}")
        for prefix, base in self.locations:
            self.read(prefix / "etc/profile", base, profile=True)
            self.read(prefix / "rc", base)
        for key, value in os.environ.items():
            if key.startswith("yhwh_"):
                self.values[assignment_name(key)] = value

    @property
    def active(self):
        return (any(path.name != ".bshrc" for path in self.files)
                or any(VALUES.get(key) != value for key, value in self.values.items())
                or any(prefix.is_dir() for prefix, _ in self.locations))

    def interactive(self):
        lines, seen = [], set()
        for prefix, _ in self.locations:
            profile = prefix / "etc/profile"
            bashrc = prefix / self.values.get("bashrc_file", "etc/bashrc")
            completions = prefix / self.values.get("completions_directory", "lib/bash/completions")
            for path in (profile, bashrc, *sorted(completions.glob("*"))):
                try:
                    if path not in seen and trusted_file(path):
                        seen.add(path)
                        lines.extend([f"export YHWH_PREFIX={quote(str(prefix))}", f". {quote(str(path))}"])
                except OSError as error:
                    self.warnings.append(str(error))
        return lines

    def keys(self):
        if self.dispatch is not None:
            return self.bindings
        directory = self.values.get("keys_directory", "etc/keys")
        effective = {}
        for folder, prefix in [(DEFAULTS / "keys", DEFAULTS), *((prefix / directory, prefix) for prefix, _ in self.locations)]:
            layer = {}
            for binding in key_files(folder, prefix):
                previous = layer.get(binding.name)
                if previous is None or binding.priority >= previous.priority:
                    layer[binding.name] = binding
            for name, binding in layer.items():
                effective[name] = replace(binding, inherited=effective.get(name)) if binding.when else binding
        home = Path.home() / ".bshrc"
        try:
            if trusted_file(home) and home.stat().st_size <= 1024 * 1024:
                for name, binding in home_key_bindings(home.read_text(), home).items():
                    effective[name] = replace(binding, inherited=effective.get(name)) if binding.when else binding
        except (OSError, ValueError) as error:
            self.warnings.append(f"{home}: {error}")
        return effective

    def save(self, scope, key, value):
        if self.bridge:
            return call(self.bridge, "settings:save", scope, key, value)
        return save_setting(scope, key, value)

    def read(self, filename, base, profile=False):
        try:
            assigned = set()
            env = self.environment
            if profile:
                if not trusted_file(filename):
                    return
                self.files.append(filename)
                env = {**env, "YHWH_PREFIX": str(filename.parent.parent)}
                code = ". " + quote(str(filename))
            else:
                target = self.target
                matches = []
                try:
                    if trusted_file(filename):
                        self.files.append(filename)
                        entries = sections(filename.read_text())
                        expanded = shell_output("\n".join(
                            f'printf "%s\\0" "{scope}" >&__OUTPUT__' for scope, _ in entries), base, env)
                        matches.extend((scope, lines, lines) for (_, lines), value in zip(entries, expanded)
                                       if target.is_relative_to(scope := Path(os.path.abspath(base / value))))
                except (OSError, ValueError) as error:
                    self.warnings.append(f"{filename}: {error}")
                if (filename.parent / "etc/settings.d").is_dir():
                    for scope in reversed((target, *target.parents)):
                        source = settings_file(filename.parent, scope)
                        try:
                            if trusted_file(source):
                                self.files.append(source)
                                matches.append((scope, [". " + quote(str(source))], source.read_text().splitlines()))
                        except (OSError, ValueError) as error:
                            self.warnings.append(f"{source}: {error}")
                if not matches:
                    return
                assigned = {match[1] for _, _, lines in matches for line in lines
                            if (match := re.match(r"^\s*(?:export\s+)?([a-zA-Z_]\w*)=", line))}
                code = "\n".join(line for _, lines, _ in sorted(matches, key=lambda item: len(str(item[0]))) for line in lines)
            result = dict(entry.split("=", 1) for entry in shell_output(
                "set -ae\n" + code + "\ncommand env -0 >&__OUTPUT__", base, env) if "=" in entry)
            for key in sorted(result, key=lambda key: key.startswith("yhwh_")):
                if key in {"PWD", "OLDPWD", "SHLVL", "_", "YHWH_PREFIX", "SHELLOPTS"} or key.startswith("__yhwh_"):
                    continue
                if result[key] != env.get(key) or key in assigned:
                    self.values[assignment_name(key)] = result[key]
            self.environment = result
        except (OSError, ValueError) as error:
            self.warnings.append(f"{filename}: {error}")


@dataclass(frozen=True)
class KeyFile:
    name: str
    path: Path
    prefix: Path
    priority: int
    kind: str
    command: str = ""
    when: str = ""
    action: str = ""
    files_action: str = ""
    inherited: "KeyFile | None" = None

    @classmethod
    def from_json(cls, item):
        inherited = cls.from_json(item["inherited"]) if item.get("inherited") else None
        return cls(item["combo"], Path(item.get("filename") or "."), Path(item.get("prefix") or "."),
                   0, item["kind"], item.get("command", ""), item.get("when", ""), item.get("action", ""),
                   inherited=inherited)

    def for_context(self, context):
        binding = self
        while binding and binding.when and binding.when != context:
            binding = binding.inherited
        return binding

    def command_for(self, context):
        return self.action or (self.files_action if context == "files" else "") or (self.command if self.kind == "command" else "")


def key_files(folder, prefix, relative=Path(), ancestors=frozenset()):
    aliases = {"control": "ctrl", "option": "alt", "esc": "escape", "command": "meta", "cmd": "meta",
               "del": "delete", "`": "backtick", ",": "comma", ".": "period", "+": "plus", "\\": "backslash"}
    modifiers = ("ctrl", "alt", "shift", "meta")
    try:
        physical = folder.resolve(strict=True)
        if physical in ancestors:
            return
        entries = sorted(folder.iterdir())
    except (OSError, RuntimeError):
        return
    for path in entries:
        if path.is_dir():
            if len(relative.parts) < len(modifiers):
                yield from key_files(path, prefix, relative / path.name, ancestors | {physical})
            continue
        ext = path.suffix in (".js", ".sh", ".py")
        parts = [aliases.get(part, part) for part in (*relative.parts, path.stem if ext else path.name)]
        if (len(set(parts)) != len(parts) or any(part not in modifiers for part in parts[:-1])
                or not re.fullmatch(r"[a-z0-9][a-z0-9_-]*", parts[-1])):
            continue
        name = "/".join([*(part for part in modifiers if part in parts[:-1]), parts[-1]])
        try:
            if not trusted_file(path):
                continue
            info = path.stat()
            if info.st_mode & 0o111:
                yield KeyFile(name, path, prefix, 3 if ext else 4, "exec")
            elif info.st_size == 0:
                yield KeyFile(name, path, prefix, 0 if ext else 2, "disabled")
            elif path.suffix == ".js" and info.st_size <= 1024 * 1024:
                source = path.read_text().splitlines()
                command = re.fullmatch(r"// command: ([a-z0-9-]+)", source[0]) if source else None
                when = re.fullmatch(r"// when: (files|terminal|editor|video)", source[1]) if len(source) > 1 else None
                if command and source[2 if when else 1:] == [f"export default api => api.run('{command[1]}');"]:
                    yield KeyFile(name, path, prefix, 0, "command", command[1], when[1] if when else "")
                elif command and len(source) == 2 and (dispatch := re.fullmatch(
                        rf"export default api => api\.run\(api\.keyContext === 'files' \? '([a-z0-9-]+)' : '{command[1]}'\);", source[1])):
                    yield KeyFile(name, path, prefix, 0, "command", command[1], files_action=dispatch[1])
                else:
                    yield KeyFile(name, path, prefix, 0, "module")
        except (OSError, ValueError):
            continue


def save_setting(scope, key, value):
    if not re.fullmatch(r"[a-zA-Z_][a-zA-Z0-9_]*", key) or any(c in value for c in "\0\r\n"):
        raise ValueError("Use the rc editor for multiline settings.")
    filename = settings_file(config_home(), scope)
    filename.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    trusted_file(filename)
    data = f"\n{key}={quote(value)}\n"
    fd = os.open(filename, os.O_APPEND | os.O_CREAT | os.O_WRONLY | os.O_NONBLOCK, 0o600)
    with os.fdopen(fd, "a") as stream:
        stream.write(data)


@dataclass(frozen=True)
class Library:
    """Installations can point at a plain mnt/ and etc/ tree."""
    mount: Path | None
    etc: Path | None
    command: str | None

    @classmethod
    def find(cls, cwd):
        override = os.environ.get("YHWH_COMMAND")
        on_path = shutil.which("yhwh")
        executable = override
        explicit = os.environ.get("YHWH_HOME")
        if explicit:
            homes = [Path(explicit).expanduser().absolute()]
        else:
            homes = [cwd, *cwd.parents, Path("/usr/local/share/yhwh"), Path("/usr/share/yhwh"),
                     Path.home() / "obsidian/YHWH"]
            if on_path:
                homes.append(Path(on_path).resolve().parent.parent)
        mount = etc = None
        for home in homes:
            if not mount and (home / "mnt/roots").is_dir() and (home / "mnt/sinai").is_dir():
                mount = home / "mnt"
            for base in (home, home / "src", home / "yhwh"):
                if (base / "etc/default/words.json").is_file():
                    etc = etc or base / "etc"
                    if not executable and os.access(base / "bin/yhwh", os.X_OK):
                        executable = str(base / "bin/yhwh")
                    break
            if mount and etc:
                break
        return cls(mount, etc, executable or on_path)

    def shared_file(self, name):
        root = self.etc.parent / "share/yhwh"
        return (root if root.is_dir() else self.etc) / name

    def data(self, name):
        if self.etc:
            path = self.etc / name
            if path.is_file():
                return path
            path = self.shared_file(name)
            if path.is_file():
                return path
        raise FileNotFoundError(f"YHWH data file {name} is unavailable. Set YHWH_HOME to its data directory.")

    def json(self, name):
        return json.loads(self.data(name).read_text())

    def books(self, name):
        if not self.mount:
            raise FileNotFoundError("YHWH mnt/ is unavailable. Set YHWH_HOME to the directory containing it.")
        source = self.mount / {"Sinai": "sinai/mnt/sinai/README.md", "Horeb": "roots/mnt/horeb/READWE.md"}[name]
        items = []
        for line in source.read_text().splitlines():
            if match := re.fullmatch(r"\d+\.\s+(?:\[([^\]]+)\]\((https?://[^)]+)\)|(.+))", line.strip()):
                items.append((match[1] or match[3], match[2]))
        return source, items


@dataclass(frozen=True)
class World:
    name: str
    root: Path
    shared: Path

    def directory(self, path):
        if path.is_relative_to(self.shared):
            return self.root / path.relative_to(self.shared)
        return path if path.is_relative_to(self.root) else self.root

    def physical(self, path):
        if path.is_relative_to(self.root):
            overlay = self.shared / path.relative_to(self.root)
            if os.path.lexists(overlay):
                return overlay
        return path

    def entries(self, directory):
        overlay = self.shared / directory.relative_to(self.root)
        entries = {}
        for source in (directory, overlay):
            try:
                for entry in source.iterdir():
                    entries[entry.name] = entry
            except (FileNotFoundError, NotADirectoryError):
                if source == overlay and not entries and not directory.is_dir() and not overlay.is_dir():
                    raise
        return entries.values()


@dataclass(frozen=True)
class FolderRoot:
    root: Path
    name = "folder"

    @property
    def shared(self):
        return self.root

    def directory(self, path):
        return path if path.is_relative_to(self.root) else self.root

    def physical(self, path):
        return path

    def entries(self, directory):
        return self.physical(directory).iterdir()
