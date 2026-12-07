#define _XOPEN_SOURCE 700

#include "config.h"

#include <ctype.h>
#include <dirent.h>
#include <fcntl.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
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
    if (!bind_key(layer, combo, scope ? scope : "", action, NULL, true))
        return false;
    layer->bindings[layer->binding_count - 1].from_home = true;
    return true;
}

static char *literal(char *word)
{
    if (*word == '\'' || *word == '"') {
        char quote = *word++;
        char *end = strchr(word, quote);
        if (!end || (*trim(end + 1) && *trim(end + 1) != '#'))
            return NULL;
        *end = '\0';
        if (quote == '"' && strpbrk(word, "$`\\"))
            return NULL;
        return word;
    }
    char *end = word + strcspn(word, " \t");
    if (*end && *trim(end) != '#')
        return NULL;
    *end = '\0';
    return strpbrk(word, "$`\\;|&<>(){}\x27\"") ? NULL : word;
}

static bool read_home(struct ShdiConfig *config, struct ShdiConfig *bindings, const char *home)
{
    char *filename = join(home, ".bshrc");
    if (!filename)
        return false;
    FILE *file = open_text(filename, true);
    free(filename);
    if (!file)
        return true;
    char *line = NULL;
    size_t capacity = 0;
    bool ok = true, in_array = false;
    while (ok && getline(&line, &capacity, file) >= 0) {
        char *text = trim(line);
        if (*text == '#') {
            text = trim(text + 1);
            if (!strncmp(text, "yhwh-key", 8) && isspace((unsigned char)text[8]))
                ok = rc_binding(bindings, text + 9);
            continue;
        }
        if (in_array) {
            if (*text == ')') {
                in_array = false;
            } else if ((*text == '\'' || *text == '"') && (text = literal(text))) {
                ok = rc_binding(bindings, text);
            }
            continue;
        }
        if (!strncmp(text, "export ", 7))
            text = trim(text + 7);
        else if (!strncmp(text, "declare -a ", 11))
            text = trim(text + 11);
        if (strncmp(text, "yhwh_", 5))
            continue;
        char *equals = strchr(text + 5, '=');
        if (!equals)
            continue;
        *equals = '\0';
        const char *name = text + 5;
        char *value = equals + 1;
        if (!strcmp(name, "keys") && *value == '(' && (!*trim(value + 1) || *trim(value + 1) == '#')) {
            in_array = true;
        } else if (valid_name(name, true) && (value = literal(value))) {
            ok = set_value(config, name, value);
        }
    }
    free(line);
    fclose(file);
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

bool shdi_config_load(struct ShdiConfig *config, const char *root, const char *cwd)
{
    *config = (struct ShdiConfig){0};
    struct ShdiConfig home_bindings = {0};
    const char *home = getenv("HOME");
    const char *system = getenv("YHWH_SYSTEM_CONFIG");
    const char *user = getenv("YHWH_CONFIG_HOME");
    const char *prefix = getenv("YHWH_USER_PREFIX");
    const char *xdg = getenv("XDG_CONFIG_HOME");
    char *home_user = xdg && *xdg ? join(xdg, "yhwh") : home && *home ? join(home, ".config/yhwh") : NULL;
    char *home_prefix = home && *home ? join(home, ".yhwh") : NULL;
    bool ok = !home || !*home || read_home(config, &home_bindings, home);
    const char *keydir = shdi_config_value(config, "keys_directory");
    if (!keydir || !*keydir)
        keydir = "etc/keys";

    ok = ok && bind_key(config, "f10", "", "quit", NULL, false)
        && bind_key(config, "alt/p", "", "palette", NULL, false)
        && scan_keys(config, root, "etc/keys")
        && scan_keys(config, system && *system ? system : "/etc/yhwh", keydir);
    const char *user_dir = user && *user ? user : home_user;
    const char *user_prefix = prefix && *prefix ? prefix : home_prefix;
    if (ok && user_dir)
        ok = scan_keys(config, user_dir, keydir);
    if (ok && user_prefix && (!user_dir || strcmp(user_dir, user_prefix)))
        ok = scan_keys(config, user_prefix, keydir);
    if (ok && *keydir != '/')
        ok = load_ancestors(config, cwd, keydir) && load_panels(config);
    else if (ok)
        ok = load_panels(config);
    bool merged = merge_layer(config, &home_bindings);
    free(home_user);
    free(home_prefix);
    if (!ok || !merged) {
        shdi_config_free(config);
        return false;
    }
    return true;
}
