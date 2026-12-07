#define _XOPEN_SOURCE 700

#include "config.h"

#include <ctype.h>
#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <poll.h>
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <sys/stat.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

#define KEY_LENGTH 96
#define RC_LIMIT (1024 * 1024)

static const char *const mods[] = { "ctrl", "alt", "shift", "meta" };
static const char *const scopes[] = { "files", "editor", "terminal", "video" };

static char *join(const char *base, const char *relative)
{
    size_t base_length = strlen(base);
    size_t n = base_length + strlen(relative) + 2;
    char *path = malloc(n);
    if (path)
        snprintf(path, n, "%s%s%s", base, base_length && base[base_length - 1] == '/' ? "" : "/", relative);
    return path;
}

static char *trim(char *line)
{
    while (isspace((unsigned char)*line))
        line++;
    char *end = line + strlen(line);
    while (end > line && isspace((unsigned char)end[-1]))
        *--end = '\0';
    return line;
}

static bool valid_name(const char *name, bool key)
{
    if (!*name || !isalnum((unsigned char)*name))
        return false;
    for (; *name; name++) {
        if ((*name < 'a' || *name > 'z') && (*name < '0' || *name > '9')
            && *name != '-' && !(key && *name == '_'))
            return false;
    }
    return true;
}

static bool valid_scope(const char *scope)
{
    if (!*scope)
        return true;
    for (size_t i = 0; i < sizeof scopes / sizeof scopes[0]; i++)
        if (strcmp(scope, scopes[i]) == 0)
            return true;
    return false;
}

static const char *key_alias(const char *name)
{
    static const char *const aliases[][2] = {
        { "control", "ctrl" }, { "command", "meta" }, { "cmd", "meta" }, { "option", "alt" },
        { "esc", "escape" }, { "del", "delete" }, { "arrowup", "up" }, { "arrowdown", "down" },
        { "arrowleft", "left" }, { "arrowright", "right" }, { "`", "backtick" },
        { ",", "comma" }, { ".", "period" }, { "[", "bracketleft" }, { "]", "bracketright" },
        { "\\", "backslash" }, { "-", "minus" }, { "=", "equal" }, { ";", "semicolon" }, { "'", "quote" },
    };
    for (size_t i = 0; i < sizeof aliases / sizeof aliases[0]; i++)
        if (strcmp(name, aliases[i][0]) == 0)
            return aliases[i][1];
    return name;
}

static bool canonical(const char *source, char result[KEY_LENGTH])
{
    char buffer[KEY_LENGTH];
    if (strlen(source) >= sizeof buffer)
        return false;
    strcpy(buffer, source);
    for (char *p = buffer; *p; p++)
        *p = *p == '+' ? '/' : (char)tolower((unsigned char)*p);
    char *extension = strrchr(buffer, '.');
    if (extension && (!strcmp(extension, ".js") || !strcmp(extension, ".sh") || !strcmp(extension, ".py")))
        *extension = '\0';

    bool seen[4] = { false };
    const char *key = NULL;
    char *state;
    for (char *value = strtok_r(buffer, "/", &state); value; value = strtok_r(NULL, "/", &state)) {
        const char *name = key_alias(value);
        size_t i = 0;
        while (i < sizeof mods / sizeof mods[0] && strcmp(name, mods[i]) != 0)
            i++;
        if (i == sizeof mods / sizeof mods[0]) {
            if (key || !valid_name(name, true))
                return false;
            key = name;
        } else {
            if (seen[i])
                return false;
            seen[i] = true;
        }
    }
    if (!key)
        return false;
    int written = snprintf(result, KEY_LENGTH, "%s%s%s%s%s",
        seen[0] ? "ctrl/" : "", seen[1] ? "alt/" : "",
        seen[2] ? "shift/" : "", seen[3] ? "meta/" : "", key);
    return written > 0 && written < KEY_LENGTH;
}

static void binding_free(struct ShdiBinding *binding)
{
    free(binding->combo);
    free(binding->scope);
    free(binding->action);
    free(binding->executable);
}

void shdi_config_free(struct ShdiConfig *config)
{
    for (size_t i = 0; i < config->binding_count; i++)
        binding_free(&config->bindings[i]);
    for (size_t i = 0; i < config->setting_count; i++) {
        free(config->settings[i].name);
        free(config->settings[i].value);
    }
    free(config->bindings);
    free(config->settings);
    *config = (struct ShdiConfig){0};
}

static bool bind_key(struct ShdiConfig *config, const char *combo, const char *scope,
                     const char *action, const char *executable, bool layer)
{
    struct ShdiBinding binding = {
        .combo = strdup(combo), .scope = strdup(scope), .action = strdup(action),
        .executable = executable ? strdup(executable) : NULL,
    };
    if (!binding.combo || !binding.scope || !binding.action || (executable && !binding.executable)) {
        binding_free(&binding);
        return false;
    }
    struct ShdiBinding *next = realloc(config->bindings, (config->binding_count + 1) * sizeof *next);
    if (!next) {
        binding_free(&binding);
        return false;
    }
    config->bindings = next;
    size_t j = 0;
    for (size_t i = 0; i < config->binding_count; i++) {
        if (!strcmp(next[i].combo, combo) &&
            (layer || !*scope || !strcmp(next[i].scope, scope))) {
            binding_free(&next[i]);
            continue;
        }
        next[j++] = next[i];
    }
    next[j++] = binding;
    config->binding_count = j;
    return true;
}

static bool merge_layer(struct ShdiConfig *config, struct ShdiConfig *layer)
{
    bool ok = true;
    for (size_t i = 0; ok && i < layer->binding_count; i++) {
        const struct ShdiBinding *binding = &layer->bindings[i];
        ok = bind_key(config, binding->combo, binding->scope, binding->action, binding->executable, false);
        if (ok)
            config->bindings[config->binding_count - 1].from_home = binding->from_home;
    }
    shdi_config_free(layer);
    return ok;
}

static bool set_value(struct ShdiConfig *config, const char *name, const char *value)
{
    char *copy = strdup(value);
    if (!copy)
        return false;
    for (size_t i = 0; i < config->setting_count; i++) {
        if (!strcmp(config->settings[i].name, name)) {
            free(config->settings[i].value);
            config->settings[i].value = copy;
            return true;
        }
    }
    char *key = strdup(name);
    if (!key) {
        free(copy);
        return false;
    }
    struct ShdiSetting *next = realloc(config->settings, (config->setting_count + 1) * sizeof *next);
    if (!next) {
        free(key);
        free(copy);
        return false;
    }
    config->settings = next;
    config->settings[config->setting_count++] = (struct ShdiSetting){ key, copy };
    return true;
}

const char *shdi_config_value(const struct ShdiConfig *config, const char *name)
{
    char environment[96];
    int written = snprintf(environment, sizeof environment, "yhwh_%s", name);
    if (written > 0 && (size_t)written < sizeof environment) {
        const char *value = getenv(environment);
        if (value)
            return value;
    }
    for (size_t i = 0; i < config->setting_count; i++)
        if (!strcmp(config->settings[i].name, name))
            return config->settings[i].value;
    return NULL;
}

bool shdi_config_bool(const struct ShdiConfig *config, const char *name, bool fallback)
{
    const char *value = shdi_config_value(config, name);
    if (!value) return fallback;
    if (!strcasecmp(value, "true") || !strcasecmp(value, "on") || !strcasecmp(value, "yes") || !strcmp(value, "1"))
        return true;
    if (!strcasecmp(value, "false") || !strcasecmp(value, "off") || !strcasecmp(value, "no") || !strcmp(value, "0"))
        return false;
    return fallback;
}

int shdi_config_integer(const struct ShdiConfig *config, const char *name, int fallback, int min, int max)
{
    const char *value = shdi_config_value(config, name);
    if (!value || !*value) return fallback;
    char *end;
    errno = 0;
    long number = strtol(value, &end, 10);
    if (errno || *end || number < min || number > max) return fallback;
    return (int)number;
}

const struct ShdiBinding *shdi_binding_entry(const struct ShdiConfig *config,
                                             const char *combo, const char *scope)
{
    for (size_t n = config->binding_count; n > 0; n--) {
        const struct ShdiBinding *binding = &config->bindings[n - 1];
        if (!strcmp(binding->combo, combo)
            && (!*binding->scope || (scope && !strcmp(binding->scope, scope))))
            return binding;
    }
    return NULL;
}

const char *shdi_binding(const struct ShdiConfig *config, const char *combo, const char *scope)
{
    const struct ShdiBinding *binding = shdi_binding_entry(config, combo, scope);
    if (!binding || binding->executable || !strcmp(binding->action, "off"))
        return NULL;
    if (scope && !strcmp(scope, "terminal")) {
        const char *action = binding->action;
        /* Match the GUI's pass-through for ordinary input in a running shell. */
        if (!strcmp(action, "move-left") || !strcmp(action, "move-right")
            || !strcmp(action, "move-up") || !strcmp(action, "move-down"))
            return NULL;
        if (!binding->from_home && !*binding->scope &&
            (!strcmp(action, "location") || !strcmp(action, "back") || !strcmp(action, "forward")
             || !strcmp(action, "view-mode") || !strcmp(action, "markdown-source")))
            return NULL;
    }
    return binding->action;
}

static bool trusted(const struct stat *info)
{
    return S_ISREG(info->st_mode) && (info->st_uid == getuid() || info->st_uid == 0)
        && !(info->st_mode & (S_IWGRP | S_IWOTH));
}

static FILE *open_text(const char *path, bool require_trusted)
{
    int fd = open(path, O_RDONLY | O_NONBLOCK | O_CLOEXEC);
    if (fd < 0)
        return NULL;
    struct stat info;
    if (fstat(fd, &info) == 0 && S_ISREG(info.st_mode)
        && (!require_trusted || trusted(&info)) && info.st_size <= RC_LIMIT) {
        FILE *file = fdopen(fd, "r");
        if (file)
            return file;
    }
    close(fd);
    return NULL;
}

static bool read_key(struct ShdiConfig *layer, const char *path, const char *combo)
{
    FILE *file = open_text(path, false);
    if (!file)
        return true;
    char first[KEY_LENGTH], second[KEY_LENGTH], code[KEY_LENGTH * 2], expected[KEY_LENGTH * 2];
    bool ok = true;
    if (!fgets(first, sizeof first, file) || strncmp(first, "// command: ", 12)
        || !fgets(second, sizeof second, file))
        goto close;
    const char *command = trim(first + 12);
    const char *scope = "";
    char *source = second;
    if (!strncmp(second, "// when: ", 9)) {
        scope = trim(second + 9);
        if (!fgets(code, sizeof code, file))
            goto close;
        source = code;
    }
    snprintf(expected, sizeof expected, "export default api => api.run('%s');", command);
    if (valid_name(command, false) && valid_scope(scope) && !strcmp(trim(source), expected)
        && fgetc(file) == EOF)
        ok = bind_key(layer, combo, scope, command, NULL, true);
close:
    fclose(file);
    return ok;
}

static bool scan(struct ShdiConfig *layer, const char *directory, const char *relative,
                 unsigned depth, unsigned rank)
{
    struct dirent **entries;
    int count = scandir(directory, &entries, NULL, alphasort);
    if (count < 0)
        return true;
    bool ok = true;
    for (int i = 0; i < count; i++) {
        const char *name = entries[i]->d_name;
        if (!ok || name[0] == '.')
            continue;
        char *path = join(directory, name);
        char key[KEY_LENGTH], combo[KEY_LENGTH];
        int written = snprintf(key, sizeof key, "%s%s%s", relative, *relative ? "/" : "", name);
        struct stat info;
        if (!path)
            ok = false;
        else if (written > 0 && (size_t)written < sizeof key && stat(path, &info) == 0) {
            if (S_ISDIR(info.st_mode) && depth < 4)
                ok = scan(layer, path, key, depth + 1, rank);
            else if (S_ISREG(info.st_mode) && canonical(key, combo)) {
                const char *extension = strrchr(name, '.');
                bool executable = (info.st_mode & (S_IXUSR | S_IXGRP | S_IXOTH)) != 0;
                if (rank == 2 && executable && trusted(&info) && access(path, X_OK) == 0)
                    ok = bind_key(layer, combo, "", "exec", path, true);
                else if (!executable && info.st_size == 0 &&
                         rank == (extension ? 0U : 1U))
                    ok = bind_key(layer, combo, "", "off", NULL, true);
                else if (!rank && !executable && extension && !strcmp(extension, ".js"))
                    ok = read_key(layer, path, combo);
            }
        }
        free(path);
    }
    for (int i = 0; i < count; i++)
        free(entries[i]);
    free(entries);
    return ok;
}

static bool scan_keys(struct ShdiConfig *config, const char *prefix, const char *relative)
{
    char *directory = relative[0] == '/' ? strdup(relative) : join(prefix, relative);
    if (!directory)
        return false;
    struct ShdiConfig layer = {0};
    bool ok = true;
    for (unsigned rank = 0; ok && rank < 3; rank++)
        ok = scan(&layer, directory, "", 0, rank);
    free(directory);
    bool merged = merge_layer(config, &layer);
    return ok && merged;
}

static bool rc_binding(struct ShdiConfig *layer, char *line)
{
    char combo[KEY_LENGTH], *state;
    const char *keys = strtok_r(line, " \t", &state);
    const char *action = strtok_r(NULL, " \t", &state);
    const char *scope = strtok_r(NULL, " \t", &state);
    if (!keys || !action || !valid_name(action, false) || (scope && !valid_scope(scope))
        || strtok_r(NULL, " \t", &state) || !canonical(keys, combo))
        return true;
    if (!bind_key(layer, combo, scope ? scope : "", action, NULL, false))
        return false;
    layer->bindings[layer->binding_count - 1].from_home = true;
    return true;
}

static bool read_comments(struct ShdiConfig *bindings, const char *path)
{
    FILE *file = path ? open_text(path, true) : NULL;
    if (!file)
        return true;
    char *line = NULL;
    size_t capacity = 0;
    bool ok = true;
    while (ok && getline(&line, &capacity, file) >= 0) {
        char *text = trim(line);
        if (*text != '#') continue;
        text = trim(text + 1);
        if (!strncmp(text, "yhwh-key", 8) && isspace((unsigned char)text[8]))
            ok = rc_binding(bindings, text + 9);
    }
    free(line);
    fclose(file);
    return ok;
}

static const char config_script[] =
    "__yhwh_startup=$1; shift\n"
    "if [[ -r $__yhwh_startup ]]; then . \"$__yhwh_startup\" 3>&-; fi\n"
    "for __yhwh_name in ${!yhwh_@}; do\n"
    "  [[ $__yhwh_name == yhwh_keys ]] || builtin printf 'S%s=%s\\0' \"${__yhwh_name#yhwh_}\" \"${!__yhwh_name-}\" >&3\n"
    "done\n"
    "builtin printf 'K%s\\0' \"${yhwh_keys[@]}\" >&3\n"
    "builtin printf '\\0' >&3\n"
    "builtin trap - EXIT\n";

static void config_child(int output, const char *root, const char *cwd, const char *startup)
{
    int null = open("/dev/null", O_RDWR);
    if (setsid() < 0 || null < 0 || chdir(cwd) < 0 || dup2(null, STDIN_FILENO) < 0
        || dup2(null, STDOUT_FILENO) < 0 || dup2(null, STDERR_FILENO) < 0)
        _exit(126);
    if (null > STDERR_FILENO) close(null);
    if (dup2(output, 3) < 0) _exit(126);
    if (output != 3) close(output);
    setenv("YHWH_CONFIG_ONLY", "1", 1);
    setenv("YHWH_RUNTIME_ROOT", root, 1);
    unsetenv("BASH_ENV");
    const char *bash = getenv("YHWH_BASH");
    if (!bash || !*bash) bash = "bash";
    execlp(bash, bash, "--noprofile", "--norc", "-c", config_script, "yhwh-config", startup, (char *)NULL);
    _exit(127);
}

static int64_t monotonic_ms(void)
{
    struct timespec now = {0};
    clock_gettime(CLOCK_MONOTONIC, &now);
    return (int64_t)now.tv_sec * 1000 + now.tv_nsec / 1000000;
}

static bool read_shell(struct ShdiConfig *config, struct ShdiConfig *bindings, const char *root,
                       const char *cwd, const char *startup)
{
    int fd[2];
    if (pipe(fd) < 0) return true;
    pid_t child = fork();
    if (child == 0) {
        close(fd[0]);
        config_child(fd[1], root, cwd, startup);
    }
    close(fd[1]);
    if (child < 0) {
        close(fd[0]);
        return true;
    }
    char *data = malloc(RC_LIMIT);
    const int64_t deadline = monotonic_ms() + 5000;
    size_t size = 0;
    bool complete = false;
    while (data && size < RC_LIMIT) {
        int64_t remaining = deadline - monotonic_ms();
        if (remaining <= 0) break;
        struct pollfd ready = { .fd = fd[0], .events = POLLIN };
        int polled = poll(&ready, 1, (int)remaining);
        if (polled < 0 && errno == EINTR) continue;
        if (polled <= 0) break;
        ssize_t bytes = read(fd[0], data + size, RC_LIMIT - size);
        if (bytes < 0 && errno == EINTR) continue;
        if (bytes <= 0) break;
        size += (size_t)bytes;
        if (size >= 2 && !data[size - 1] && !data[size - 2]) {
            complete = true;
            break;
        }
    }
    close(fd[0]);
    pid_t finished = 0;
    const struct timespec delay = { .tv_nsec = 1000000 };
    while (complete && !finished && monotonic_ms() < deadline) {
        finished = waitpid(child, NULL, WNOHANG);
        if (finished < 0 && errno == EINTR) finished = 0;
        if (!finished) nanosleep(&delay, NULL);
    }
    if (!finished) {
        kill(-child, SIGKILL);
        kill(child, SIGKILL);
        while (waitpid(child, NULL, 0) < 0 && errno == EINTR) {}
    }
    bool ok = data != NULL;
    for (size_t offset = 0; ok && complete && offset < size && data[offset];) {
        char *entry = data + offset;
        offset += strlen(entry) + 1;
        if (*entry == 'K') ok = rc_binding(bindings, entry + 1);
        if (*entry != 'S') continue;
        char *equals = strchr(entry + 1, '=');
        if (equals) {
            *equals = '\0';
            if (valid_name(entry + 1, true)) ok = set_value(config, entry + 1, equals + 1);
        }
    }
    free(data);
    return ok;
}

static bool load_shell_config(struct ShdiConfig *config, struct ShdiConfig *bindings,
                              const char *root, const char *cwd, const char *home)
{
    const char *skip = getenv("YHWH_NO_SHELL_RC");
    bool use_home = home && *home && (!skip || strcmp(skip, "1"));
    char *bashrc = use_home ? join(home, ".bashrc") : NULL;
    char *bshrc = use_home ? join(home, ".bshrc") : NULL;
    char *startup = join(root, "etc/shell/workspace-rc");
    const char *shared_rc = getenv("YHWH_RC");
    char *scoped_rc = shared_rc && *shared_rc
        ? (*shared_rc == '/' ? strdup(shared_rc) : join(cwd, shared_rc)) : NULL;
    const char *host_rc = getenv("yhwh_home_rc");
    bool read_bashrc = !host_rc || strcmp(host_rc, "no");
    bool ok = startup && read_shell(config, bindings, root, cwd, startup)
        && (!read_bashrc || read_comments(bindings, bashrc))
        && read_comments(bindings, bshrc) && read_comments(bindings, scoped_rc);
    free(bashrc);
    free(bshrc);
    free(startup);
    free(scoped_rc);
    return ok;
}

static bool load_ancestors(struct ShdiConfig *config, const char *cwd, const char *keydir)
{
    if (access("/.yhwh-oci", F_OK) == 0)
        return true;
    char *directory = realpath(cwd, NULL);
    if (!directory)
        return true;
    bool ok = scan_keys(config, "/.yhwh", keydir);
    if (!strcmp(directory, "/")) {
        free(directory);
        return ok;
    }
    for (char *p = directory + 1; ok; p++) {
        char next = *p;
        if (next == '/' || !next) {
            *p = '\0';
            char *local = join(directory, ".yhwh");
            char *guest = join(directory, ".yhwh-oci");
            bool imported = guest && access(guest, F_OK) == 0;
            ok = local && guest && (imported || scan_keys(config, local, keydir));
            free(local);
            free(guest);
            *p = next;
            if (!next || imported)
                break;
        }
    }
    free(directory);
    return ok;
}

static bool load_panels(struct ShdiConfig *config)
{
    static const char *const panels[][3] = {
        { "key_terminal_expand", "off", "terminal-expand" },
        { "key_terminal_collapse", "off", "terminal-collapse" },
        { "key_files_expand", "off", "files-expand" },
        { "key_files_collapse", "off", "files-collapse" },
        { "key_terminal_grow", "alt/shift/k", "terminal-grow" },
        { "key_terminal_shrink", "alt/shift/j", "terminal-shrink" },
        { "key_files_grow", "alt/shift/l", "files-grow" },
        { "key_files_shrink", "alt/shift/h", "files-shrink" },
    };
    for (size_t i = 0; i < sizeof panels / sizeof panels[0]; i++) {
        const char *setting = shdi_config_value(config, panels[i][0]);
        const char *key = setting && *setting ? setting : panels[i][1];
        char combo[KEY_LENGTH];
        if (strcmp(key, "off") && canonical(key, combo)
            && ((setting && *setting) || !shdi_binding_entry(config, combo, NULL))
            && !bind_key(config, combo, "", panels[i][2], NULL, false))
            return false;
    }
    return true;
}

static bool load_legacy_keys(struct ShdiConfig *config, const char *cwd, const char *keydir, const char *home)
{
    if (keydir[0] == '/') return scan_keys(config, "", keydir);
    const char *system = getenv("YHWH_SYSTEM_CONFIG");
    const char *user = getenv("YHWH_CONFIG_HOME");
    const char *prefix = getenv("YHWH_USER_PREFIX");
    const char *xdg = getenv("XDG_CONFIG_HOME");
    char *home_user = xdg && *xdg ? join(xdg, "yhwh") : home && *home ? join(home, ".config/yhwh") : NULL;
    char *home_prefix = home && *home ? join(home, ".yhwh") : NULL;
    const char *user_dir = user && *user ? user : home_user;
    const char *user_prefix = prefix && *prefix ? prefix : home_prefix;
    bool ok = scan_keys(config, system && *system ? system : "/etc/yhwh", keydir)
        && (!user_dir || scan_keys(config, user_dir, keydir))
        && (!user_prefix || (user_dir && !strcmp(user_dir, user_prefix)) || scan_keys(config, user_prefix, keydir))
        && load_ancestors(config, cwd, keydir);
    free(home_user);
    free(home_prefix);
    return ok;
}

bool shdi_config_load(struct ShdiConfig *config, const char *root, const char *cwd)
{
    *config = (struct ShdiConfig){0};
    struct ShdiConfig home_bindings = {0};
    const char *home = getenv("HOME");
    bool ok = load_shell_config(config, &home_bindings, root, cwd, home);
    const char *keydir = shdi_config_value(config, "keys_directory");
    ok = ok && bind_key(config, "f10", "", "quit", NULL, false)
        && bind_key(config, "alt/p", "", "palette", NULL, false)
        && scan_keys(config, root, "etc/keys")
        && (!keydir || !*keydir || load_legacy_keys(config, cwd, keydir, home))
        && load_panels(config);
    bool merged = merge_layer(config, &home_bindings);
    if (!ok || !merged) {
        shdi_config_free(config);
        return false;
    }
    return true;
}
