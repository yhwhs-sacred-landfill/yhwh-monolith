#define _GNU_SOURCE
#define _XOPEN_SOURCE 700
#include "shdi.h"
#include "input.h"
#include "raster.h"

#include <errno.h>
#include <fcntl.h>
#include <locale.h>
#include <poll.h>
#include <signal.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <sys/ioctl.h>
#include <sys/socket.h>
#include <sys/un.h>
#include <sys/wait.h>
#include <termios.h>
#include <time.h>
#include <unistd.h>

const char *const edition_ids[] = {"dawkins", "nietzsche", "genesis", "exodus", "yue"};
const char *const edition_names[] = {"Dawkins", "Nietzsche", "Genesis", "Exodus", "曰"};

const Action commands[] = {
    {"new-tab", "New tab"}, {"close-tab", "Close tab"}, {"reopen-tab", "Reopen closed tab"},
    {"next-tab", "Next tab"}, {"previous-tab", "Previous tab"},
    {"move-tab-left", "Move tab left"}, {"move-tab-right", "Move tab right"},
    {"open-file", "Open file"}, {"open-directory", "Open directory"},
    {"new-file", "New file"}, {"new-directory", "New directory"}, {"add-name", "Add name"},
    {"save", "Save file"}, {"save-as", "Save as…"}, {"reload-file", "Reload from disk"},
    {"toggle-files", "Toggle Files"}, {"expand-files", "Expand or restore Files"},
    {"focus-files", "Focus Files"}, {"focus-editor", "Focus document"},
    {"focus-terminal", "Focus terminal"}, {"focus-next", "Focus next pane"},
    {"focus-previous", "Focus previous pane"}, {"maximize", "Maximize or restore the focused pane"},
    {"toggle-focus-area", "Toggle focus area"}, {"location", "Go to location"},
    {"filter", "Filter files"}, {"toggle-hidden", "Show or hide hidden files"},
    {"files-view-icons", "Files: icon view"}, {"files-view-list", "Files: list view"},
    {"home", "Go to home directory"}, {"anchor-directory", "Go to working bookmark"},
    {"root-directory", "Go to root directory"}, {"anchor-set", "Set working bookmark"},
    {"root-set", "Set Files root"}, {"files-rename", "Rename selected file"},
    {"files-copy", "Copy selected files"}, {"files-cut", "Cut selected files"},
    {"files-paste", "Paste files"}, {"files-trash", "Move selected files to Trash"},
    {"cycle-terminal", "Cycle terminal"}, {"toggle-terminal", "Toggle terminal"},
    {"toggle-maximized-terminal", "Toggle maximized terminal"}, {"new-shell", "New shell"},
    {"terminal", "Terminal"}, {"initial", "Initial"}, {"eternal", "Eternal"},
    {"files-shrink", "Move Files divider left"}, {"files-grow", "Move Files divider right"},
    {"terminal-shrink", "Move terminal divider down"}, {"terminal-grow", "Move terminal divider up"},
    {"view-mode", "Cycle document view"}, {"choose-view-mode", "Choose document view"},
    {"inbox", "Inbox"}, {"mail-catalog", "All emails"}, {"yhwh-songs", "YHWH songs"},
    {"play-mode-song", "Play or pause YHWH song"}, {"stop-yhwh-songs", "Stop YHWH songs"},
    {"modes", "YHWH-ness"}, {"settings", "Settings"}, {"hotkeys", "Hotkeys"},
    {"open-shared-rc", "Open ~/.bshrc"}, {"refresh", "Reload configuration and keys"},
    {"merch", "YHWH merch!"}, {"seed-funding", "Seed funding"},
    {"toggle-screen-recording", "Start or stop workspace recording"},
    {"places", "Places"}, {"logos", "logos"}, {"shortcut-guide", "Keyboard shortcuts"},
    {"help", "Help"}, {"about", "About YHWH"}, {"quit", "Quit"},
};
const size_t command_count = sizeof commands / sizeof commands[0];

static volatile sig_atomic_t exit_signal, resized;
static struct termios original;
static bool terminal_active, extended_input, xterm_input;

static void signal_event(int number)
{
    if (number == SIGWINCH) resized = 1;
    else exit_signal = number;
}

int64_t milliseconds(void)
{
    struct timespec now;
    clock_gettime(CLOCK_MONOTONIC, &now);
    return (int64_t)now.tv_sec * 1000 + now.tv_nsec / 1000000;
}

void app_notice(App *app, const char *format, ...)
{
    va_list args;
    va_start(args, format);
    vsnprintf(app->notice, sizeof app->notice, format, args);
    va_end(args);
    app->notice_until = milliseconds() + 3800;
    app->dirty = true;
}

static bool equal(const char *left, const char *right)
{
    return left && right && !strcmp(left, right);
}

static int bounded(int value, int min, int max)
{
    return value < min ? min : value > max ? max : value;
}

static void terminal_restore(void)
{
    if (!terminal_active) return;
    if (extended_input) fputs("\033[<u", stdout);
    if (xterm_input) fputs("\033[>4;0m", stdout);
    fputs("\033[0m\033[?7h\033[?25h\033[?1002l\033[?1006l\033[?2004l\033[?1049l", stdout);
    fflush(stdout);
    tcsetattr(STDIN_FILENO, TCSAFLUSH, &original);
    terminal_active = false;
}

static bool terminal_enter(const char *name)
{
    if (tcgetattr(STDIN_FILENO, &original) < 0) return false;
    struct termios raw = original;
    cfmakeraw(&raw);
    raw.c_cc[VMIN] = 0;
    raw.c_cc[VTIME] = 0;
    if (tcsetattr(STDIN_FILENO, TCSAFLUSH, &raw) < 0) return false;
    terminal_active = true;
    atexit(terminal_restore);
    fputs("\033[?1049h\033[?25l\033[?7l\033[?2004h", stdout);
    if (!equal(name, "linux")) {
        fputs("\033[?1002h\033[?1006h", stdout);
        extended_input = name && (strstr(name, "kitty") || strstr(name, "ghostty") || strstr(name, "foot") || getenv("WEZTERM_PANE"));
        xterm_input = !extended_input && name && strstr(name, "xterm") != NULL;
        if (extended_input) fputs("\033[>1u", stdout);
        if (xterm_input) fputs("\033[>4;2m", stdout);
    }
    fflush(stdout);
    return true;
}

static bool config_refresh(App *app, Tab *tab)
{
    struct ShdiConfig next = {0};
    if (!shdi_config_load(&next, app->root, tab->browser.cwd)) return false;
    shdi_config_free(&tab->config);
    tab->config = next;
    if (tab->content)
        shdi_content_background(tab->content, shdi_config_value(&tab->config, "genesis_background"));
    const char *resize_pixels = shdi_config_value(&tab->config, "panel_resize_pixels");
    int pixels = resize_pixels ? atoi(resize_pixels) : 24;
    if (pixels <= 0) pixels = 24;
    app->resize_cells_x = bounded((pixels + 5) / 10, 1, 50);
    app->resize_cells_y = bounded((pixels + 9) / 18, 1, 28);
    return true;
}

static void tab_close(Tab *tab)
{
    if (!tab) return;
    for (size_t i = 0; i < tab->shell_count; i++) shdi_terminal_close(tab->shells[i]);
    if (tab->eternal) shdi_terminal_close(tab->eternal);
    shdi_content_free(tab->content);
    browser_close(&tab->browser);
    document_close(&tab->document);
    shdi_config_free(&tab->config);
    free(tab->shell_sync);
    free(tab);
}

static Tab *tab_new(App *app, const char *cwd)
{
    Tab *tab = calloc(1, sizeof *tab);
    if (!tab) return NULL;
    tab->focus = DOCUMENT;
    tab->recent[0] = DOCUMENT;
    tab->recent[1] = FILES;
    tab->recent[2] = TERMINAL;
    tab->expanded = NO_PANE;
    tab->last_click = -1;
    if (!browser_start(&tab->browser, cwd) || !config_refresh(app, tab) ||
        !(tab->content = shdi_content_new(app->root))) {
        tab_close(tab);
        return NULL;
    }
    tab->files = !equal(shdi_config_value(&tab->config, "file_manager"), "false");
    tab->terminal = equal(shdi_config_value(&tab->config, "terminal"), "true");
    const char *width = shdi_config_value(&tab->config, "sidebar_width");
    const char *height = shdi_config_value(&tab->config, "terminal_height");
    tab->files_width = width ? bounded(atoi(width) / 10, 18, 110) : app->view.raster ? 26 : 31;
    tab->terminal_height = height ? bounded(atoi(height) / 18, 5, 40) : 13;
    shdi_content_open(tab->content, SHDI_CONTENT_WELCOME, NULL);
    shdi_content_mode(tab->content, edition_ids[app->edition], app->developer);
    shdi_content_background(tab->content, shdi_config_value(&tab->config, "genesis_background"));
    return tab;
}

static bool add_tab(App *app, const char *cwd)
{
    if (app->count == TAB_LIMIT) {
        app_notice(app, "Maximum of %d open tabs", TAB_LIMIT);
        return false;
    }
    Tab *tab = tab_new(app, cwd);
    if (!tab) {
        app_notice(app, "Could not open workspace: %s", cwd);
        return false;
    }
    app->tabs[app->count] = tab;
    app->current = app->count++;
    return true;
}

ShdiTerminal *tab_terminal(Tab *tab)
{
    if (tab->mode == ETERNAL_MODE) return tab->eternal;
    return tab->mode == SHELL_MODE && tab->shell_count ? tab->shells[tab->shell] : NULL;
}

static bool open_shell(App *app, Tab *tab, char *const argv[])
{
    if (tab->shell_count == SHELL_LIMIT) {
        app_notice(app, "Maximum of %d shells in this tab", SHELL_LIMIT);
        return false;
    }
    int rows = app->shell_rows.h > 0 ? app->shell_rows.h : tab->terminal_height;
    int cols = app->shell_rows.w > 0 ? app->shell_rows.w : 80;
    const char *shell = shdi_config_value(&tab->config, "shell");
    ShdiTerminal *terminal = argv ? shdi_terminal_open_program(tab->browser.cwd, argv, rows, cols) :
        shdi_terminal_open(tab->browser.cwd, shell, rows, cols);
    if (!terminal) {
        app_notice(app, "Could not start shell: %s", strerror(errno));
        return false;
    }
    tab->shell = tab->shell_count;
    tab->shells[tab->shell_count++] = terminal;
    return true;
}

static bool visible(const Tab *tab, Pane pane)
{
    if (tab->expanded != NO_PANE)
        return tab->expanded == pane || (tab->expanded == TERMINAL && pane == FILES && tab->files);
    return pane == DOCUMENT || (pane == FILES && tab->files) || (pane == TERMINAL && tab->terminal);
}

static void focus(App *app, Pane pane)
{
    Tab *tab = active(app);
    if (tab->expanded != NO_PANE && tab->expanded != pane) tab->expanded = NO_PANE;
    if (pane == FILES) tab->files = true;
    if (pane == TERMINAL) {
        tab->terminal = true;
        if (tab->mode == SHELL_MODE && !tab->shell_count && !app->snapshot) open_shell(app, tab, NULL);
    }
    size_t i = 0;
    while (i < 2 && tab->recent[i] != pane) i++;
    for (; i; i--) tab->recent[i] = tab->recent[i - 1];
    tab->recent[0] = pane;
    tab->focus = pane;
}

static void restore_focus(App *app)
{
    Tab *tab = active(app);
    for (size_t i = 0; i < 3; i++) {
        if (visible(tab, tab->recent[i])) {
            focus(app, tab->recent[i]);
            return;
        }
    }
    focus(app, DOCUMENT);
}

static void cycle_focus(App *app, int direction)
{
    static const Pane order[] = {FILES, TERMINAL, DOCUMENT};
    size_t index = 0;
    while (index < 2 && order[index] != active(app)->focus) index++;
    focus(app, order[(index + (direction < 0 ? 2u : 1u)) % 3]);
}

static void focus_direction(App *app, const char *direction)
{
    Tab *tab = active(app);
    Pane pane = tab->focus;
    if (equal(direction, "left") && pane != FILES) focus(app, FILES);
    else if (equal(direction, "right") && pane == FILES) focus(app, DOCUMENT);
    else if (equal(direction, "down") && pane != TERMINAL) focus(app, TERMINAL);
    else if (equal(direction, "up") && pane == TERMINAL) {
        for (size_t i = 0; i < 3; i++) {
            if (tab->recent[i] == DOCUMENT || (tab->recent[i] == FILES && tab->files)) {
                focus(app, tab->recent[i]);
                break;
            }
        }
    }
}

static void switch_tab(App *app, size_t index)
{
    if (index < app->count) {
        Tab *before = active(app);
        if (before != app->tabs[index] && shdi_content_active_view(before->content) == SHDI_CONTENT_VIDEO &&
            shdi_content_playing(before->content) && !shdi_content_paused(before->content))
            shdi_content_action(before->content, "video-toggle-play");
        app->current = index;
        restore_focus(app);
    }
}

static void move_tab(App *app, size_t from, size_t to)
{
    if (from >= app->count || to >= app->count || from == to) return;
    Tab *selected = active(app), *tab = app->tabs[from];
    if (from < to)
        memmove(&app->tabs[from], &app->tabs[from + 1], (to - from) * sizeof tab);
    else
        memmove(&app->tabs[to + 1], &app->tabs[to], (from - to) * sizeof tab);
    app->tabs[to] = tab;
    for (size_t i = 0; i < app->count; i++) if (app->tabs[i] == selected) app->current = i;
}

static void reveal_terminal(App *app, TerminalMode mode)
{
    Tab *tab = active(app);
    tab->mode = mode;
    focus(app, TERMINAL);
    shdi_content_activity(tab->content, mode == INITIAL_MODE ? "initial" : "terminal");
}

static void hide_terminal(App *app)
{
    Tab *tab = active(app);
    tab->terminal = false;
    if (tab->expanded == TERMINAL) tab->expanded = NO_PANE;
    if (tab->focus == TERMINAL) restore_focus(app);
}

static void queue_cwd(Tab *tab)
{
    ShdiTerminal *shell = tab_terminal(tab);
    if (shell && tab->mode == SHELL_MODE && shdi_terminal_chdir(shell, tab->browser.cwd)) {
        free(tab->shell_sync);
        tab->shell_sync = strdup(tab->browser.cwd);
        tab->sync_until = milliseconds() + 1500;
    }
}

static void go(App *app, const char *path, bool from_shell)
{
    Tab *tab = active(app);
    if (!path || !browser_go(&tab->browser, path)) {
        app_notice(app, "Could not open directory: %s", path ? path : "");
        return;
    }
    tab->last_click = -1;
    config_refresh(app, tab);
    if (!from_shell) queue_cwd(tab);
    shdi_content_activity(tab->content, "navigate");
}

static char *resolve_input(Tab *tab, const char *name)
{
    const char *home = getenv("HOME");
    if (home && name[0] == '~' && (!name[1] || name[1] == '/'))
        return path_join(home, name[1] ? name + 2 : "");
    if (name[0] == '@' && (!name[1] || name[1] == '/'))
        return path_join(tab->browser.anchor, name[1] ? name + 2 : "");
    if (!strcmp(name, "/")) return strdup(tab->browser.root);
    return path_join(tab->browser.cwd, name);
}

static enum shdi_content_view media_file(const char *path)
{
    static const char *const videos[] = {".mp4", ".mkv", ".webm", ".mov", ".avi", ".mp3", ".flac", ".ogg", ".wav"};
    static const char *const images[] = {".png", ".jpeg", ".jpg", ".webp", ".gif", ".bmp", ".tiff", ".tif", ".avif", ".svg"};
    const char *extension = strrchr(path_leaf(path), '.');
    if (extension) {
        if (!strcasecmp(extension, ".pdf")) return SHDI_CONTENT_PDF;
        for (size_t i = 0; i < sizeof images / sizeof images[0]; i++) if (!strcasecmp(extension, images[i])) return SHDI_CONTENT_IMAGE;
        for (size_t i = 0; i < sizeof videos / sizeof videos[0]; i++) if (!strcasecmp(extension, videos[i])) return SHDI_CONTENT_VIDEO;
    }
    return SHDI_CONTENT_NONE;
}

static void begin_overlay(App *app, Overlay kind, const char *title)
{
    app->overlay = kind;
    app->dialog_title = title;
    app->dialog_action = NULL;
    app->entry[0] = app->payload[0] = '\0';
    app->entry_at = app->dialog_at = app->dialog_scroll = 0;
}

static void prompt(App *app, const char *title, const char *action, const char *initial)
{
    begin_overlay(app, PROMPT, title);
    app->dialog_action = action;
    if (initial) snprintf(app->entry, sizeof app->entry, "%s", initial);
    app->entry_at = strlen(app->entry);
}

static void confirm(App *app, const char *title, const char *action, const char *payload)
{
    begin_overlay(app, CONFIRM, title);
    app->dialog_action = action;
    if (payload) snprintf(app->payload, sizeof app->payload, "%s", payload);
}

static void choices(App *app, const char *title, const Action *rows, size_t count)
{
    begin_overlay(app, CHOICE, title);
    app->choices = rows;
    app->choice_count = count;
}

static void message(App *app, const char *title, const char *text)
{
    begin_overlay(app, MESSAGE, title);
    snprintf(app->payload, sizeof app->payload, "%s", text);
}

static void open_path(App *app, const char *path, bool create, bool force)
{
    Tab *tab = active(app);
    struct stat info;
    if (!stat(path, &info) && S_ISDIR(info.st_mode)) {
        go(app, path, false);
        focus(app, FILES);
        return;
    }
    enum shdi_content_view media = media_file(path);
    if (media != SHDI_CONTENT_NONE) {
        if (shdi_content_open(tab->content, media, path)) {
            tab->songs = false;
            if (media == SHDI_CONTENT_VIDEO) {
                shdi_content_action(app->player, "pause-mode-song");
                hide_terminal(app);
            }
            focus(app, DOCUMENT);
        } else app_notice(app, "%s", shdi_content_status(tab->content));
        return;
    }
    if (equal(tab->document.path, path) && !force) {
        tab->songs = false;
        shdi_content_open(tab->content, SHDI_CONTENT_NONE, NULL);
        focus(app, DOCUMENT);
        return;
    }
    if (tab->document.modified && !force) {
        confirm(app, "Discard unsaved edits?", create ? "force-new" : "force-open", path);
        return;
    }
    if (!document_open(&tab->document, path, create)) {
        app_notice(app, "%s: %s", path_leaf(path), strerror(errno));
        return;
    }
    tab->songs = false;
    tab->selection_active = false;
    shdi_content_open(tab->content, SHDI_CONTENT_NONE, NULL);
    shdi_content_activity(tab->content, "files");
    focus(app, DOCUMENT);
}

static void save_document(App *app, const char *new_path, bool force)
{
    Tab *tab = active(app);
    const char *path = new_path ? new_path : tab->document.path;
    if (!path) return;
    if (!document_save(&tab->document, path, force)) {
        if (errno == EEXIST && !force) confirm(app, "File changed on disk. Overwrite?", "force-save", path);
        else app_notice(app, "Could not save %s: %s", path_leaf(path), strerror(errno));
        return;
    }
    browser_read(&tab->browser);
    shdi_content_activity(tab->content, "save");
    app_notice(app, "Saved %s", path_leaf(tab->document.path));
}

static void close_tab(App *app, size_t index, bool force)
{
    Tab *tab = app->tabs[index];
    if (tab->document.modified && !force) {
        char number[32];
        snprintf(number, sizeof number, "%zu", index);
        confirm(app, "Discard unsaved edits and close tab?", "force-close", number);
        return;
    }
    Tab *replacement = app->count == 1 ? tab_new(app, tab->browser.cwd) : NULL;
    if (app->count == 1 && !replacement) return;
    tab_close(app->recently_closed);
    app->recently_closed = tab;
    if (app->initial_job == tab) app->initial_job = NULL;
    for (size_t i = 0; i < tab->shell_count; i++) shdi_terminal_close(tab->shells[i]);
    tab->shell_count = tab->shell = 0;
    if (tab->eternal) shdi_terminal_close(tab->eternal);
    tab->eternal = NULL;
    shdi_content_action(tab->content, "stop-yhwh-songs");
    if (replacement) app->tabs[0] = replacement;
    else {
        memmove(&app->tabs[index], &app->tabs[index + 1], (app->count - index - 1) * sizeof tab);
        app->count--;
        if (app->current > index || app->current >= app->count) app->current--;
    }
    restore_focus(app);
}

static void close_shell(App *app, size_t index)
{
    Tab *tab = active(app);
    if (index >= tab->shell_count) return;
    shdi_terminal_close(tab->shells[index]);
    memmove(&tab->shells[index], &tab->shells[index + 1], (tab->shell_count - index - 1) * sizeof tab->shells[0]);
    tab->shell_count--;
    if (tab->shell && (tab->shell > index || tab->shell == tab->shell_count)) tab->shell--;
    if (!tab->shell_count) hide_terminal(app);
}

static bool selected_files(const Browser *browser)
{
    for (size_t i = 0; i < browser->count; i++)
        if (browser->entries[i].selected && !equal(browser->entries[i].name, "..")) return true;
    return false;
}

static void open_selection(App *app)
{
    Tab *tab = active(app);
    Browser *browser = &tab->browser;
    if (!selected_files(browser)) {
        Entry *row = browser_entry(browser, browser->selection);
        if (row) {
            char *path = strdup(row->path);
            if (path) open_path(app, path, false, false);
            free(path);
        }
        return;
    }
    Strings selection = {0};
    for (size_t i = 0; i < browser->count; i++)
        if (browser->entries[i].selected && !equal(browser->entries[i].name, ".."))
            strings_add(&selection, browser->entries[i].path);
    if (selection.count == 1) open_path(app, selection.items[0], false, false);
    else for (size_t i = 0; i < selection.count; i++) {
        if (!add_tab(app, tab->browser.cwd)) break;
        open_path(app, selection.items[i], false, false);
    }
    strings_clear(&selection);
}

const Action *filtered_choice(const App *app, size_t index)
{
    const Action *items = app->overlay == PALETTE ? commands : app->choices;
    size_t count = app->overlay == PALETTE ? command_count : app->choice_count;
    for (size_t i = 0; i < count; i++) {
        if ((app->overlay != PALETTE || strcasestr(items[i].label, app->entry) || strcasestr(items[i].id, app->entry)) && !index--)
            return &items[i];
    }
    return NULL;
}

const struct ShdiBinding *filtered_binding(const App *app, size_t index)
{
    const struct ShdiConfig *config = &app->tabs[app->current]->config;
    for (size_t i = 0; i < config->binding_count; i++) {
        const struct ShdiBinding *binding = &config->bindings[i];
        if ((strcasestr(binding->combo, app->entry) || strcasestr(binding->action, app->entry)) && !index--)
            return binding;
    }
    return NULL;
}

static bool run_job(App *app, const char *title, char *const argv[], const char *input, const struct ShdiBinding *binding)
{
    if (app->job > 0) {
        app_notice(app, "%s is still running", app->job_title);
        return false;
    }
    int output[2];
    if (pipe2(output, O_CLOEXEC) < 0) return false;
    FILE *context = input ? tmpfile() : NULL;
    if (input && (!context || fputs(input, context) == EOF || fflush(context) || fseek(context, 0, SEEK_SET))) {
        if (context) fclose(context);
        close(output[0]);
        close(output[1]);
        return false;
    }
    pid_t pid = fork();
    if (pid == 0) {
        setpgid(0, 0);
        int in = context ? fileno(context) : open("/dev/null", O_RDONLY);
        if (in < 0 || dup2(in, STDIN_FILENO) < 0 || dup2(output[1], STDOUT_FILENO) < 0 ||
            dup2(output[1], STDERR_FILENO) < 0 || chdir(active(app)->browser.cwd) < 0)
            _exit(125);
        close(output[0]);
        close(output[1]);
        if (binding) {
            char tab_id[32];
            snprintf(tab_id, sizeof tab_id, "%zu", app->current + 1);
            setenv("YHWH_KEY", binding->combo, 1);
            setenv("YHWH_TAB", tab_id, 1);
        }
        execvp(argv[0], argv);
        perror(argv[0]);
        _exit(127);
    }
    if (context) fclose(context);
    close(output[1]);
    if (pid < 0) {
        close(output[0]);
        return false;
    }
    setpgid(pid, pid);
    fcntl(output[0], F_SETFL, O_NONBLOCK);
    app->job = pid;
    app->job_fd = output[0];
    app->job_length = 0;
    app->job_output[0] = '\0';
    snprintf(app->job_title, sizeof app->job_title, "%s", title);
    return true;
}

static void service_job(App *app)
{
    if (app->job <= 0) return;
    char buffer[512];
    ssize_t n = -1;
    while (app->job_fd >= 0 && (n = read(app->job_fd, buffer, sizeof buffer)) > 0) {
        size_t limit = sizeof app->job_output - 1;
        size_t keep = (size_t)n < limit - app->job_length ? (size_t)n : limit - app->job_length;
        memcpy(app->job_output + app->job_length, buffer, keep);
        app->job_length += keep;
        app->job_output[app->job_length] = '\0';
    }
    if (app->job_fd >= 0 && n == 0) {
        close(app->job_fd);
        app->job_fd = -1;
    }
    int status = 0;
    if (waitpid(app->job, &status, WNOHANG) <= 0) return;
    if (app->job_fd >= 0) close(app->job_fd);
    app->job_fd = -1;
    app->job = 0;
    browser_read(&active(app)->browser);
    if (app->initial_job) {
        Tab *tab = app->initial_job;
        app->initial_job = NULL;
        if (app->job_length)
            snprintf(tab->initial_output, sizeof tab->initial_output, "%.*s", (int)sizeof tab->initial_output - 1, app->job_output);
        else if (WIFEXITED(status))
            snprintf(tab->initial_output, sizeof tab->initial_output, "Exit %d", WEXITSTATUS(status));
        else
            snprintf(tab->initial_output, sizeof tab->initial_output, "Command stopped");
    } else if (app->job_length) message(app, app->job_title, app->job_output);
    else if (!WIFEXITED(status) || WEXITSTATUS(status)) app_notice(app, "%s failed", app->job_title);
    else app_notice(app, "%s complete", app->job_title);
    app->dirty = true;
}

static void copy_files(App *app, bool cut)
{
    Browser *browser = &active(app)->browser;
    strings_clear(&app->clipboard);
    bool all = selected_files(browser);
    for (size_t i = 0; i < browser->count; i++)
        if (!equal(browser->entries[i].name, "..") && (all ? browser->entries[i].selected : i == browser->selection))
            strings_add(&app->clipboard, browser->entries[i].path);
    app->cut = cut;
    if (app->clipboard.count)
        app_notice(app, "%zu %s to clipboard", app->clipboard.count, cut ? "cut" : "copied");
}

static void paste_files(App *app)
{
    size_t count = app->clipboard.count;
    if (!count) return;
    char **argv = calloc(count + 6, sizeof *argv);
    if (!argv) return;
    argv[0] = app->cut ? "mv" : "cp";
    argv[1] = app->cut ? "-n" : "-an";
    argv[2] = "--";
    for (size_t i = 0; i < count; i++) argv[3 + i] = app->clipboard.items[i];
    argv[3 + count] = active(app)->browser.cwd;
    if (run_job(app, app->cut ? "Move files" : "Copy files", argv, NULL, NULL) && app->cut)
        strings_clear(&app->clipboard);
    free(argv);
}

static void trash_files(App *app)
{
    Browser *browser = &active(app)->browser;
    char **argv = calloc(browser->count + 4, sizeof *argv);
    if (!argv) return;
    argv[0] = "gio";
    argv[1] = "trash";
    argv[2] = "--";
    size_t at = 3;
    bool all = selected_files(browser);
    for (size_t i = 0; i < browser->count; i++)
        if (!equal(browser->entries[i].name, "..") && (all ? browser->entries[i].selected : i == browser->selection))
            argv[at++] = browser->entries[i].path;
    if (at > 3) run_job(app, "Move to Trash", argv, NULL, NULL);
    free(argv);
}

static void edition_set(App *app, int edition)
{
    app->edition = bounded(edition, 0, 4);
    shdi_content_mode(app->player, edition_ids[app->edition], app->developer);
    for (size_t i = 0; i < app->count; i++)
        shdi_content_mode(app->tabs[i]->content, edition_ids[app->edition], app->developer);
}

static void adjust_split(App *app, bool files, int amount)
{
    Tab *tab = active(app);
    if (tab->expanded != NO_PANE || (files ? !tab->files : !tab->terminal)) return;
    if (files) tab->files_width = bounded(tab->files_width + amount, 18, app->view.cols > 48 ? app->view.cols - 30 : 18);
    else tab->terminal_height = bounded(tab->terminal_height + amount, 5, app->view.rows > 14 ? app->view.rows - 11 : 5);
}

static void set_mark(App *app, bool root)
{
    Browser *browser = &active(app)->browser;
    const Entry *entry = browser_entry(browser, browser->selection);
    const char *path = entry && entry->directory ? entry->path : browser->cwd;
    char *copy = strdup(path);
    if (!copy) return;
    char **mark = root ? &browser->root : &browser->anchor;
    free(*mark);
    *mark = copy;
    app_notice(app, "%s set to %s", root ? "Root" : "Working bookmark", copy);
}

static void terminal_start_eternal(App *app)
{
    Tab *tab = active(app);
    if (tab->eternal && shdi_terminal_fd(tab->eternal) >= 0) return;
    if (tab->eternal) shdi_terminal_close(tab->eternal);
    const char *agent = shdi_config_value(&tab->config, "backend_agent");
    const char *command = equal(agent, "claude") ? getenv("YHWH_CLAUDE") : equal(agent, "codex") ? getenv("YHWH_CODEX") : agent;
    char *argv[] = {(char *)(command && *command ? command : equal(agent, "claude") ? "claude" : "codex"), NULL};
    tab->eternal = shdi_terminal_open_program(tab->browser.cwd, argv,
        app->shell_rows.h > 0 ? app->shell_rows.h : 12, app->shell_rows.w > 0 ? app->shell_rows.w : 80);
    if (!tab->eternal) app_notice(app, "Could not open Eternal: %s", strerror(errno));
}

static bool open_https(App *app, const char *title, const char *url)
{
    if (!url || strncmp(url, "https://", 8) || !url[8] || strpbrk(url, " \r\n\t")) return false;
    char *argv[] = {"xdg-open", (char *)url, NULL};
    return run_job(app, title, argv, NULL, NULL);
}

static void show_word(App *app, const char *title, const char *key, const char *fallback)
{
    char *word = shdi_content_word(active(app)->content, key);
    message(app, title, word ? word : fallback);
    free(word);
}

static void stop_recording(App *app)
{
    char path[4096];
    bool saved = shdi_record_stop(app->recorder, path, sizeof path);
    app->recorder = NULL;
    app->recording = false;
    if (saved) app_notice(app, "Recording saved to %s", path);
    else app_notice(app, "Recording could not be saved");
}

static void toggle_recording(App *app)
{
    if (app->recorder) {
        stop_recording(app);
        return;
    }
    const char *directory = shdi_config_value(&active(app)->config, "recordings_directory");
    app->recorder = shdi_record_start(app->view.cols, app->view.rows, app->font, directory);
    app->recording = app->recorder != NULL;
    if (app->recording) app_notice(app, "Recording shdi workspace");
    else app_notice(app, "Recording unavailable: %s", strerror(errno));
}

static void copy_editor(App *app)
{
    Tab *tab = active(app);
    Document *doc = &tab->document;
    if (!doc->text || !tab->selection_active) return;
    size_t start = tab->selection_start < doc->cursor ? tab->selection_start : doc->cursor;
    size_t end = tab->selection_start > doc->cursor ? tab->selection_start : doc->cursor;
    char *copy = strndup(doc->text + start, end - start);
    if (copy) {
        free(app->text_clipboard);
        app->text_clipboard = copy;
        app_notice(app, "Copied selection");
    }
}

static bool markdown(const char *path)
{
    const char *suffix = path ? strrchr(path_leaf(path), '.') : NULL;
    return suffix && (!strcasecmp(suffix, ".md") || !strcasecmp(suffix, ".markdown") || !strcasecmp(suffix, ".mdown"));
}

static void replace_selection(Tab *tab)
{
    Document *doc = &tab->document;
    if (!doc->text || !tab->selection_active) return;
    size_t start = tab->selection_start < doc->cursor ? tab->selection_start : doc->cursor;
    size_t end = tab->selection_start > doc->cursor ? tab->selection_start : doc->cursor;
    if (end > doc->length) end = doc->length;
    if (start < end) {
        memmove(doc->text + start, doc->text + end, doc->length - end + 1);
        doc->length -= end - start;
        doc->cursor = start;
        doc->modified = true;
    }
    tab->selection_active = false;
}

static bool run_action(App *app, const char *id)
{
    Tab *tab = active(app);
    Browser *browser = &tab->browser;
    Entry *entry = browser_entry(browser, browser->selection);
    bool focus_was_visible = visible(tab, tab->focus);
    if (!id || equal(id, "off")) return false;
    if (equal(id, "quit") || equal(id, "quit-workspace")) {
        for (size_t i = 0; i < app->count; i++) if (app->tabs[i]->document.modified) {
            confirm(app, "Discard unsaved edits and quit?", "force-quit", NULL);
            return true;
        }
        app->running = false;
    } else if (equal(id, "new-tab")) add_tab(app, browser->cwd);
    else if (equal(id, "close-tab")) close_tab(app, app->current, false);
    else if (equal(id, "reopen-tab")) {
        if (app->recently_closed && app->count < TAB_LIMIT) {
            app->tabs[app->count] = app->recently_closed;
            app->recently_closed = NULL;
            app->current = app->count++;
            restore_focus(app);
        }
    } else if (equal(id, "next-tab")) switch_tab(app, (app->current + 1) % app->count);
    else if (equal(id, "previous-tab")) switch_tab(app, (app->current + app->count - 1) % app->count);
    else if (!strncmp(id, "tab-", 4) && id[4] >= '1' && id[4] <= '9' && !id[5]) switch_tab(app, (size_t)(id[4] - '1'));
    else if (equal(id, "move-tab-left") && app->current) move_tab(app, app->current, app->current - 1);
    else if (equal(id, "move-tab-right")) move_tab(app, app->current, app->current + 1);
    else if (equal(id, "focus-next")) cycle_focus(app, 1);
    else if (equal(id, "focus-previous")) cycle_focus(app, -1);
    else if (equal(id, "focus-files")) focus(app, FILES);
    else if (equal(id, "focus-editor") || equal(id, "focus-document")) {
        if (equal(id, "focus-document")) {
            tab->songs = false;
            shdi_content_open(tab->content, tab->document.path ? SHDI_CONTENT_NONE : SHDI_CONTENT_WELCOME, NULL);
        }
        focus(app, DOCUMENT);
    } else if (equal(id, "focus-terminal")) focus(app, TERMINAL);
    else if (equal(id, "focus-left") || equal(id, "focus-down") || equal(id, "focus-right") || equal(id, "focus-up"))
        focus_direction(app, id + 6);
    else if (equal(id, "toggle-files") || equal(id, "toggle-navigation")) {
        tab->files = !tab->files;
        if (tab->files) focus(app, FILES);
        else {
            if (tab->expanded == FILES) tab->expanded = NO_PANE;
            if (tab->focus == FILES) restore_focus(app);
        }
    } else if (equal(id, "expand-files") || equal(id, "files-expand")) {
        bool expanded = tab->expanded == FILES;
        focus(app, FILES);
        tab->expanded = expanded ? NO_PANE : FILES;
    } else if (equal(id, "files-collapse")) {
        if (tab->expanded == FILES) tab->expanded = NO_PANE;
        else {
            tab->files = false;
            restore_focus(app);
        }
    } else if (equal(id, "maximize")) {
        tab->expanded = tab->expanded == NO_PANE ? tab->focus : NO_PANE;
    } else if (equal(id, "toggle-focus-area")) {
        if (!tab->zoomed) {
            tab->restore_files = tab->files;
            tab->restore_terminal = tab->terminal;
            tab->files = tab->terminal = false;
            tab->expanded = NO_PANE;
            focus(app, DOCUMENT);
        } else {
            tab->files = tab->restore_files;
            tab->terminal = tab->restore_terminal;
        }
        tab->zoomed = !tab->zoomed;
    } else if (equal(id, "cycle-terminal")) {
        if (!visible(tab, TERMINAL)) focus(app, TERMINAL);
        else if (tab->expanded == TERMINAL) hide_terminal(app);
        else {
            focus(app, TERMINAL);
            tab->expanded = TERMINAL;
        }
    } else if (equal(id, "toggle-terminal")) {
        if (tab->terminal) hide_terminal(app); else focus(app, TERMINAL);
    } else if (equal(id, "toggle-maximized-terminal") || equal(id, "expand-terminal") || equal(id, "terminal-expand")) {
        if (tab->expanded == TERMINAL) {
            if (equal(id, "toggle-maximized-terminal")) hide_terminal(app); else tab->expanded = NO_PANE;
        } else {
            focus(app, TERMINAL);
            tab->expanded = TERMINAL;
        }
    } else if (equal(id, "terminal-collapse") || equal(id, "terminal-bottom")) {
        if (tab->expanded == TERMINAL) tab->expanded = NO_PANE; else if (equal(id, "terminal-collapse")) hide_terminal(app);
    } else if (equal(id, "files-grow")) adjust_split(app, true, app->resize_cells_x);
    else if (equal(id, "files-shrink")) adjust_split(app, true, -app->resize_cells_x);
    else if (equal(id, "terminal-grow")) adjust_split(app, false, app->resize_cells_y);
    else if (equal(id, "terminal-shrink")) adjust_split(app, false, -app->resize_cells_y);
    else if (equal(id, "toggle-screen-recording")) toggle_recording(app);
    else if (equal(id, "terminal")) reveal_terminal(app, SHELL_MODE);
    else if (equal(id, "initial")) reveal_terminal(app, INITIAL_MODE);
    else if (equal(id, "eternal") || equal(id, "talk-to-yhwh")) reveal_terminal(app, ETERNAL_MODE);
    else if (equal(id, "eternal-start")) terminal_start_eternal(app);
    else if (equal(id, "new-shell")) {
        tab->mode = SHELL_MODE;
        open_shell(app, tab, NULL);
        focus(app, TERMINAL);
    } else if (equal(id, "terminal-interface")) {
        static const Action items[] = {{"terminal", "Terminal"}, {"initial", "Initial"}, {"eternal", "Eternal"}};
        choices(app, "Terminal", items, 3);
    } else if (equal(id, "history-back") || equal(id, "files-back") || equal(id, "back") || equal(id, "forward")) {
        if (equal(id, "back") && shdi_content_active_view(active_content(app)) != SHDI_CONTENT_NONE &&
            shdi_content_active_view(active_content(app)) != SHDI_CONTENT_WELCOME &&
            shdi_content_action(active_content(app), "escape")) return true;
        if (browser_history(browser, equal(id, "forward") ? 1 : -1)) {
            tab->last_click = -1;
            config_refresh(app, tab);
            queue_cwd(tab);
        }
        focus(app, FILES);
    } else if (equal(id, "parent")) {
        char *path = path_parent(browser->cwd);
        if (path) go(app, path, false);
        free(path);
        focus(app, FILES);
    } else if (equal(id, "home") || equal(id, "anchor-directory") || equal(id, "root-directory")) {
        const char *path = equal(id, "home") ? getenv("HOME") : equal(id, "anchor-directory") ? browser->anchor : browser->root;
        go(app, path, false);
        focus(app, FILES);
    } else if (equal(id, "anchor-set") || equal(id, "root-set")) set_mark(app, equal(id, "root-set"));
    else if (equal(id, "open-file") || equal(id, "open-directory") || equal(id, "location"))
        prompt(app, equal(id, "open-file") ? "Open file" : "Open directory", id, equal(id, "location") ? browser->cwd : NULL);
    else if (equal(id, "new-file") || equal(id, "add-name") || equal(id, "new-directory"))
        prompt(app, equal(id, "new-directory") ? "New directory" : "New file", equal(id, "add-name") ? "new-file" : id, NULL);
    else if (equal(id, "filter")) prompt(app, "Filter files…", "filter", browser->filter);
    else if (equal(id, "toggle-hidden")) { browser->hidden = !browser->hidden; browser_read(browser); }
    else if (equal(id, "files-view-list") || equal(id, "files-view-icons")) { browser->icons = equal(id, "files-view-icons"); focus(app, FILES); }
    else if (equal(id, "files-select-all")) {
        for (size_t i = 0; i < browser->count; i++) browser->entries[i].selected = !equal(browser->entries[i].name, "..");
    } else if (equal(id, "files-rename") && entry && !equal(entry->name, "..")) prompt(app, "Rename", id, entry->name);
    else if (equal(id, "files-copy") || equal(id, "files-cut")) copy_files(app, equal(id, "files-cut"));
    else if (equal(id, "files-paste")) paste_files(app);
    else if (equal(id, "files-trash") && entry && (!equal(entry->name, "..") || selected_files(browser)))
        confirm(app, "Move selected files to Trash?", "force-trash", NULL);
    else if (equal(id, "save")) save_document(app, NULL, false);
    else if (equal(id, "save-as") && tab->document.path) prompt(app, "Save as…", id, tab->document.path);
    else if (equal(id, "reload-file") && tab->document.path) open_path(app, tab->document.path, false, !tab->document.modified);
    else if (equal(id, "markdown-source")) tab->document.view = tab->document.view == SOURCE ? LIVE_PREVIEW : SOURCE;
    else if (equal(id, "view-mode")) tab->document.view = (DocumentView)((tab->document.view + 1) % 3);
    else if (equal(id, "follow-editor-link") || equal(id, "markdown-link")) {
        if (equal(id, "markdown-link")) {
            replace_selection(tab);
            document_insert(&tab->document, "[text](url)", 11);
        } else prompt(app, "Open link or local file", "open-file", NULL);
    } else if (equal(id, "terminal-copy")) copy_editor(app);
    else if (equal(id, "terminal-paste")) {
        if (app->text_clipboard) {
            ShdiTerminal *terminal = tab_terminal(tab);
            if (tab->focus == TERMINAL && terminal) shdi_terminal_write(terminal, app->text_clipboard, strlen(app->text_clipboard));
            else if (tab->document.text) { replace_selection(tab); document_insert(&tab->document, app->text_clipboard, strlen(app->text_clipboard)); }
        }
    } else if (equal(id, "refresh")) {
        browser_read(browser);
        config_refresh(app, tab);
        app_notice(app, "Configuration and keys reloaded");
    } else if (equal(id, "inbox") || equal(id, "mail-catalog") || equal(id, "mail-settings") || equal(id, "mail-back")) {
        tab->songs = false;
        shdi_content_action(tab->content, id);
        focus(app, DOCUMENT);
    } else if (equal(id, "yhwh-songs")) {
        shdi_content_action(app->player, id);
        tab->songs = shdi_content_active_view(app->player) == SHDI_CONTENT_SONGS;
        shdi_content_activity(tab->content, "songs");
        focus(app, DOCUMENT);
    } else if (equal(id, "play-mode-song") || equal(id, "repeat-mode-song") || equal(id, "open-song-video") || equal(id, "stop-yhwh-songs")) {
        shdi_content_action(app->player, id);
        if (equal(id, "open-song-video")) { tab->songs = true; focus(app, DOCUMENT); }
        if (*shdi_content_status(app->player)) app_notice(app, "%s", shdi_content_status(app->player));
    } else if (equal(id, "developer-mode")) { app->developer = !app->developer; edition_set(app, app->edition); }
    else if (equal(id, "modes") || equal(id, "upgrade")) {
        static const Action items[] = {{"edition-0", "Dawkins"}, {"edition-1", "Nietzsche"}, {"edition-2", "Genesis"},
            {"edition-3", "Exodus"}, {"edition-4", "曰"}};
        choices(app, "YHWH-ness", items, 5);
    } else if (!strncmp(id, "edition-", 8) && id[8] >= '0' && id[8] <= '4' && !id[9]) edition_set(app, id[8] - '0');
    else if (equal(id, "palette") || equal(id, "slash-commands")) begin_overlay(app, PALETTE, "Commands");
    else if (equal(id, "hotkeys") || equal(id, "shortcut-guide")) begin_overlay(app, HOTKEYS, "Hotkeys");
    else if (equal(id, "settings") || equal(id, "profiles")) {
        static const Action items[] = {
            {"theme", "Appearance · Toggle light or dark"}, {"choose-view-mode", "Files & editor · Document view"},
            {"hotkeys", "Hotkeys"}, {"terminal-interface", "Terminal, Initial & Eternal"},
            {"open-shared-rc", "Shell & installation · Open ~/.bshrc"}, {"refresh", "Reload configuration and keys"},
        };
        choices(app, "Settings", items, sizeof items / sizeof items[0]);
    } else if (equal(id, "theme")) app->light = !app->light;
    else if (equal(id, "choose-view-mode")) {
        static const Action items[] = {{"view-source", "Source"}, {"view-live", "Live Preview"}, {"view-reading", "Reading"}};
        choices(app, "Document view", items, 3);
    } else if (equal(id, "view-source") || equal(id, "view-live") || equal(id, "view-reading")) {
        tab->document.view = equal(id, "view-source") ? SOURCE : equal(id, "view-live") ? LIVE_PREVIEW : READING;
    } else if (equal(id, "open-shared-rc")) {
        const char *home = getenv("HOME");
        char *path = home ? path_join(home, ".bshrc") : NULL;
        if (path) open_path(app, path, true, false);
        free(path);
    } else if (equal(id, "logos")) {
        static const Action items[] = {{"initial", "Initial"}, {"places", "Places"}, {"run-command", "Run a shell command"},
            {"open-shared-rc", "Edit the shell startup file"}};
        choices(app, "logos", items, 4);
    } else if (equal(id, "places") || equal(id, "directory-actions")) {
        static const Action items[] = {{"location", "Go to location"}, {"home", "~   Home"}, {"anchor-directory", "@   Working bookmark"},
            {"root-directory", "/   Root"}, {"anchor-set", "Set working bookmark"}, {"root-set", "Set root"}};
        choices(app, "Places", items, sizeof items / sizeof items[0]);
    } else if (equal(id, "file-menu") || equal(id, "file-row-menu")) {
        static const Action items[] = {{"files-rename", "Rename"}, {"files-copy", "Copy"}, {"files-cut", "Cut"},
            {"files-paste", "Paste"}, {"anchor-set", "Set @"}, {"files-trash", "Move to Trash"}};
        choices(app, "File actions", items, sizeof items / sizeof items[0]);
    } else if (equal(id, "run-command")) prompt(app, "Run a shell command", id, NULL);
    else if (equal(id, "help") || equal(id, "higher-help")) {
        static const Action items[] = {{"shortcut-guide", "Keyboard shortcuts"}, {"places", "Places"},
            {"palette", "Commands"}, {"about", "About YHWH"}};
        choices(app, "Help from a higher power", items, 4);
    } else if (equal(id, "about")) show_word(app, "About YHWH", "aboutBody", "YHWH · שדי");
    else if (equal(id, "edit-footer") || equal(id, "margins"))
        show_word(app, "In the margins", "footer", "God is a four letter word.");
    else if (equal(id, "merch")) {
        static const Action items[] = {{"merch-fourthwall", "YHWH · Fourthwall"}, {"merch-shopify", "merch · Printify + Shopify"}};
        choices(app, "YHWH merch!", items, 2);
    } else if (equal(id, "merch-fourthwall") || equal(id, "merch-shopify")) {
        bool fourthwall = equal(id, "merch-fourthwall");
        const char *key = fourthwall ? "merch_fourthwall_url" : "merch_shopify_url";
        if (!open_https(app, "Open store", shdi_config_value(&tab->config, key))) {
            char text[192];
            snprintf(text, sizeof text, "Set yhwh_%s to the public HTTPS storefront in ~/.bshrc.", key);
            message(app, fourthwall ? "Fourthwall" : "Printify + Shopify", text);
        }
    } else if (equal(id, "seed-funding")) {
        if (shdi_config_value(&tab->config, "stripe_payment_link")) {
            static const Action items[] = {{"seed-note", "Read YHWH's note"}, {"seed-payment", "Give YHWH money ↗"}};
            choices(app, "Seed funding", items, 2);
        } else show_word(app, "Seed funding", "seedBody", "Seed funding");
    } else if (equal(id, "seed-note")) show_word(app, "Seed funding", "seedBody", "Seed funding");
    else if (equal(id, "seed-payment")) {
        if (!open_https(app, "Open funding page", shdi_config_value(&tab->config, "stripe_payment_link")))
            app_notice(app, "Set a public HTTPS Stripe payment link in ~/.bshrc");
    }
    else if (!strncmp(id, "video-", 6)) return shdi_content_action(active_content(app), id);
    else return false;
    if (!focus_was_visible && app->count && !visible(active(app), active(app)->focus)) restore_focus(app);
    return true;
}

static void overlay_accept(App *app, size_t index)
{
    Tab *tab = active(app);
    Overlay overlay = app->overlay;
    const char *id = app->dialog_action;
    char input[sizeof app->entry], payload[sizeof app->payload];
    memcpy(input, app->entry, sizeof input);
    memcpy(payload, app->payload, sizeof payload);
    if (overlay == CHOICE || overlay == PALETTE) {
        const Action *action = filtered_choice(app, index);
        if (!action) return;
        app->overlay = CLOSED;
        run_action(app, action->id);
        return;
    }
    if (overlay == HOTKEYS) {
        const struct ShdiBinding *binding = filtered_binding(app, index);
        if (!binding) return;
        char text[384];
        snprintf(text, sizeof text, "%s  →  %s\n\nUse the shared ~/.bshrc to rebind this chord.\nOpen it from Commands → Open ~/.bshrc, then use F5.",
                 binding->combo, binding->action);
        message(app, "Binding", text);
        return;
    }
    app->overlay = CLOSED;
    if (overlay == CONFIRM) {
        if (equal(id, "force-quit")) app->running = false;
        else if (equal(id, "force-close")) close_tab(app, (size_t)strtoul(payload, NULL, 10), true);
        else if (equal(id, "force-open") || equal(id, "force-new")) open_path(app, payload, equal(id, "force-new"), true);
        else if (equal(id, "force-save")) save_document(app, payload, true);
        else if (equal(id, "force-trash")) trash_files(app);
        return;
    }
    if (overlay != PROMPT) return;
    if (equal(id, "pdf-find")) {
        shdi_content_pdf_find(active_content(app), input);
        return;
    }
    if (equal(id, "filter")) {
        snprintf(tab->browser.filter, sizeof tab->browser.filter, "%.*s", (int)sizeof tab->browser.filter - 1, input);
        tab->browser.scroll = tab->browser.selection = 0;
        browser_read(&tab->browser);
        focus(app, FILES);
        return;
    }
    if (!*input) return;
    if (equal(id, "run-command")) {
        char *argv[] = {"sh", "-c", input, NULL};
        open_shell(app, tab, argv);
        reveal_terminal(app, SHELL_MODE);
        return;
    }
    char *path = resolve_input(tab, input);
    if (!path) return;
    if (equal(id, "location") || equal(id, "open-directory")) {
        go(app, path, false);
        focus(app, FILES);
    } else if (equal(id, "new-directory")) {
        if (mkdir(path, 0777) == 0) browser_read(&tab->browser);
        else app_notice(app, "Could not create directory: %s", strerror(errno));
    } else if (equal(id, "files-rename")) {
        Entry *entry = browser_entry(&tab->browser, tab->browser.selection);
        if (entry && !equal(entry->name, "..")) {
            char *directory = path_parent(entry->path);
            char *target = directory ? path_join(directory, input) : NULL;
            struct stat status;
            if (target && !lstat(target, &status)) app_notice(app, "A file with that name already exists");
            else if (target && errno == ENOENT && rename(entry->path, target) == 0) {
                if (equal(tab->document.path, entry->path)) {
                    free(tab->document.path);
                    tab->document.path = strdup(target);
                }
                browser_read(&tab->browser);
            } else app_notice(app, "Could not rename: %s", strerror(errno));
            free(directory);
            free(target);
        }
    } else if (equal(id, "save-as")) save_document(app, path, false);
    else open_path(app, path, equal(id, "new-file"), false);
    free(path);
}

static size_t next_byte(const char *text, size_t cursor, size_t length)
{
    if (cursor < length) do { cursor++; } while (cursor < length && ((unsigned char)text[cursor] & 0xc0) == 0x80);
    return cursor;
}

static size_t previous_byte(const char *text, size_t cursor)
{
    if (cursor) do { cursor--; } while (cursor && ((unsigned char)text[cursor] & 0xc0) == 0x80);
    return cursor;
}

static size_t input_text(const Input *input, char text[8])
{
    if (input->mouse || input->mods & (MOD_ALT | MOD_CTRL | MOD_META) || input->codepoint < 32 || input->codepoint == 127)
        return 0;
    if (input->encoded) {
        if (input->codepoint >= 57344 && input->codepoint <= 63743) return 0;
        wchar_t ch = (wchar_t)input->codepoint;
        if (ch >= L'a' && ch <= L'z' && input->mods & MOD_SHIFT) ch -= L'a' - L'A';
        mbstate_t state = {0};
        size_t size = wcrtomb(text, ch, &state);
        return size == (size_t)-1 || size > 8 ? 0 : size;
    }
    if (input->length > 8) return 0;
    memcpy(text, input->bytes, input->length);
    return input->length;
}

static bool edit_field(char *field, size_t capacity, size_t *cursor, const Input *input)
{
    size_t length = strlen(field);
    if (*cursor > length) *cursor = length;
    if (equal(input->name, "left")) *cursor = previous_byte(field, *cursor);
    else if (equal(input->name, "right")) *cursor = next_byte(field, *cursor, length);
    else if (equal(input->name, "home") || equal(input->combo, "ctrl/a")) *cursor = 0;
    else if (equal(input->name, "end") || equal(input->combo, "ctrl/e")) *cursor = length;
    else if (equal(input->combo, "ctrl/u")) {
        memmove(field, field + *cursor, length - *cursor + 1);
        *cursor = 0;
    } else if (equal(input->name, "backspace") || equal(input->name, "delete")) {
        bool backward = equal(input->name, "backspace");
        size_t start = backward ? previous_byte(field, *cursor) : *cursor;
        size_t end = backward ? *cursor : next_byte(field, *cursor, length);
        memmove(field + start, field + end, length - end + 1);
        *cursor = start;
    } else {
        char bytes[8];
        size_t n = input_text(input, bytes);
        if (!n || length + n >= capacity) return false;
        memmove(field + *cursor + n, field + *cursor, length - *cursor + 1);
        memcpy(field + *cursor, bytes, n);
        *cursor += n;
    }
    return true;
}

static void overlay_input(App *app, const Input *input)
{
    if (equal(input->name, "escape") || equal(input->combo, "ctrl/g")) {
        app->overlay = CLOSED;
        return;
    }
    if (equal(input->name, "enter")) { overlay_accept(app, app->dialog_at); return; }
    if (app->overlay == CONFIRM) {
        if (equal(input->combo, "y")) overlay_accept(app, 0);
        else if (equal(input->combo, "n")) app->overlay = CLOSED;
        return;
    }
    if (app->overlay == MESSAGE) {
        if (equal(input->name, "up") && app->dialog_scroll) app->dialog_scroll--;
        else if (equal(input->name, "down")) app->dialog_scroll++;
        else if (equal(input->combo, "q")) app->overlay = CLOSED;
        return;
    }
    if (app->overlay != PROMPT) {
        bool list = app->overlay == CHOICE;
        bool up = equal(input->name, "up") || (list && equal(input->combo, "k"));
        bool down = equal(input->name, "down") || (list && equal(input->combo, "j"));
        if (up && app->dialog_at) app->dialog_at--;
        if (down && (app->overlay == HOTKEYS ? filtered_binding(app, app->dialog_at + 1) != NULL :
            filtered_choice(app, app->dialog_at + 1) != NULL)) app->dialog_at++;
        if (up || down || list) return;
    }
    if (edit_field(app->entry, sizeof app->entry, &app->entry_at, input) && app->overlay != PROMPT)
        app->dialog_at = app->dialog_scroll = 0;
}

static void editor_input(App *app, const Input *input)
{
    Tab *tab = active(app);
    Document *doc = &tab->document;
    if (!doc->text) return;
    if (equal(input->combo, "ctrl/a")) { tab->selection_start = 0; tab->selection_active = true; doc->cursor = doc->length; return; }
    if (equal(input->combo, "ctrl/c")) { copy_editor(app); return; }
    if (equal(input->combo, "ctrl/x")) { copy_editor(app); replace_selection(tab); return; }
    if (equal(input->combo, "ctrl/v")) { run_action(app, "terminal-paste"); return; }
    if (equal(input->combo, "ctrl/z")) { document_undo(doc); tab->selection_active = false; return; }
    const char *key = input->name;
    if (equal(key, "left") || equal(key, "right") || equal(key, "up") || equal(key, "down") ||
        equal(key, "home") || equal(key, "end") || equal(key, "pageup") || equal(key, "pagedown")) {
        if ((input->mods & MOD_SHIFT) && !tab->selection_active) {
            tab->selection_start = doc->cursor;
            tab->selection_active = true;
        } else if (!(input->mods & MOD_SHIFT)) tab->selection_active = false;
        document_move(doc, key, !strncmp(key, "page", 4) ? bounded(app->editor_rows.h - 2, 1, 80) : 1);
        return;
    }
    if (doc->view == READING) return;
    if (markdown(doc->path) && (equal(input->combo, "ctrl/b") || equal(input->combo, "ctrl/i"))) {
        bool bold = equal(input->combo, "ctrl/b");
        if (tab->selection_active) {
            size_t start = tab->selection_start < doc->cursor ? tab->selection_start : doc->cursor;
            size_t end = tab->selection_start > doc->cursor ? tab->selection_start : doc->cursor;
            doc->cursor = end;
            document_insert(doc, bold ? "**" : "*", bold ? 2 : 1);
            doc->cursor = start;
            document_insert(doc, bold ? "**" : "*", bold ? 2 : 1);
            tab->selection_active = false;
        } else if (document_insert(doc, bold ? "****" : "**", bold ? 4 : 2)) doc->cursor -= bold ? 2 : 1;
    } else if (equal(key, "backspace") || equal(key, "delete")) {
        if (tab->selection_active) replace_selection(tab); else document_delete(doc, equal(key, "backspace"));
    } else if (equal(key, "enter") || equal(key, "tab")) {
        replace_selection(tab);
        document_insert(doc, equal(key, "enter") ? "\n" : "\t", 1);
    } else {
        char text[8];
        size_t length = input_text(input, text);
        if (length) {
            replace_selection(tab);
            document_insert(doc, text, length);
        }
    }
}

static void move_file(App *app, int delta, bool select)
{
    Browser *browser = &active(app)->browser;
    if (browser->count) {
        if (select) browser->entries[browser->selection].selected = true;
        browser->selection = (size_t)bounded((int)browser->selection + delta, 0, (int)browser->count - 1);
        if (select) browser->entries[browser->selection].selected = true;
    }
    active(app)->last_click = -1;
}

static bool file_input(App *app, const Input *input, const char *action)
{
    Browser *browser = &active(app)->browser;
    Entry *entry = browser_entry(browser, browser->selection);
    const char *key = input->name;
    bool shift = input->mods & MOD_SHIFT;
    if (equal(input->combo, "alt/left")) run_action(app, "files-back");
    else if (equal(input->combo, "alt/right")) run_action(app, "forward");
    else if (equal(input->combo, "alt/up")) run_action(app, "parent");
    else if (equal(key, "up") || equal(input->combo, "k") || equal(action, "move-up")) move_file(app, browser->icons ? -2 : -1, shift);
    else if (equal(key, "down") || equal(input->combo, "j") || equal(action, "move-down")) move_file(app, browser->icons ? 2 : 1, shift);
    else if (equal(key, "home")) move_file(app, -(int)browser->selection, shift);
    else if (equal(key, "end")) move_file(app, (int)browser->count, shift);
    else if (equal(key, "pageup")) move_file(app, -app->file_rows.h, shift);
    else if (equal(key, "pagedown")) move_file(app, app->file_rows.h, shift);
    else if (equal(key, "left") || equal(input->combo, "h") || equal(action, "move-left")) {
        if (entry && entry->expanded) browser_expand(browser, browser->selection, false);
        else if (entry && entry->depth) {
            unsigned depth = entry->depth;
            while (browser->selection && browser->entries[browser->selection].depth >= depth) browser->selection--;
        }
    } else if (equal(key, "right") || equal(input->combo, "l") || equal(action, "move-right")) {
        if (entry && entry->directory) {
            if (!entry->expanded) browser_expand(browser, browser->selection, true);
            else if (browser->selection + 1 < browser->count && browser->entries[browser->selection + 1].depth > entry->depth)
                browser->selection++;
        }
    } else if (equal(key, "enter")) open_selection(app);
    else if (equal(input->combo, "space") && entry && !equal(entry->name, "..")) entry->selected = !entry->selected;
    else if (equal(input->combo, "slash")) run_action(app, "filter");
    else if (equal(input->combo, "q")) run_action(app, "quit");
    else if (equal(input->combo, "shift/semicolon")) run_action(app, "palette");
    else return false;
    return true;
}

static void shell_input(ShdiTerminal *terminal, const Input *input)
{
    if (!terminal) return;
    if ((equal(input->name, "paste-start") || equal(input->name, "paste-end")) &&
        !shdi_terminal_bracketed_paste(terminal)) return;
    if (input->encoded) {
        const char *arrows = "ABCD";
        const char *const names[] = {"up", "down", "right", "left"};
        for (size_t i = 0; i < 4; i++) {
            if (equal(input->name, names[i])) {
                char sequence[24];
                int n = input->mods ? snprintf(sequence, sizeof sequence, "\033[1;%u%c", input->mods + 1, arrows[i]) :
                    snprintf(sequence, sizeof sequence, "\033%c%c", shdi_terminal_application_cursor(terminal) ? 'O' : '[', arrows[i]);
                shdi_terminal_write(terminal, sequence, (size_t)n);
                return;
            }
        }
        char bytes[16];
        size_t n = 0;
        unsigned value = input->codepoint;
        if (equal(input->name, "enter")) bytes[n++] = '\r';
        else if (equal(input->name, "tab")) bytes[n++] = '\t';
        else if (equal(input->name, "backspace")) bytes[n++] = 127;
        else if (equal(input->name, "escape")) bytes[n++] = 27;
        else if ((input->mods & MOD_CTRL) && value >= 'a' && value <= 'z') bytes[n++] = (char)(value - 'a' + 1);
        else if (input->mods & MOD_CTRL) {
            if (value == 32) bytes[n++] = 0;
            else if (value >= 64 && value <= 95) bytes[n++] = (char)(value & 31);
        }
        if (!n && value >= 32 && (value < 57344 || value > 63743)) {
            wchar_t ch = (wchar_t)value;
            if (ch >= L'a' && ch <= L'z' && input->mods & MOD_SHIFT) ch -= L'a' - L'A';
            mbstate_t state = {0};
            n = wcrtomb(bytes, ch, &state);
            if (n == (size_t)-1) n = 0;
        }
        if (n) {
            if (input->mods & MOD_ALT) shdi_terminal_write(terminal, "\033", 1);
            shdi_terminal_write(terminal, bytes, n);
        } else {
            const char *sequence = equal(input->name, "delete") ? "\033[3~" : equal(input->name, "insert") ? "\033[2~" :
                equal(input->name, "home") ? "\033[H" : equal(input->name, "end") ? "\033[F" :
                equal(input->name, "pageup") ? "\033[5~" : equal(input->name, "pagedown") ? "\033[6~" : NULL;
            if (sequence) shdi_terminal_write(terminal, sequence, strlen(sequence));
        }
        return;
    }
    if (!input->mods && shdi_terminal_application_cursor(terminal) && input->length == 3 && input->bytes[0] == 27 &&
        input->bytes[1] == '[' && strchr("ABCD", input->bytes[2])) {
        char sequence[] = {27, 'O', input->bytes[2]};
        shdi_terminal_write(terminal, sequence, sizeof sequence);
    } else shdi_terminal_write(terminal, input->bytes, input->length);
}

static bool binding_run(App *app, const struct ShdiBinding *binding, const Input *input)
{
    Tab *tab = active(app);
    const char *id = binding->action;
    if (binding->executable) {
        char context[8192];
        size_t used = (size_t)snprintf(context, sizeof context, "cwd\t%s\nfile\t%s\n", tab->browser.cwd,
                                   tab->document.path ? tab->document.path : "");
        bool selected = selected_files(&tab->browser);
        for (size_t i = 0; i < tab->browser.count && used < sizeof context; i++)
            if (!equal(tab->browser.entries[i].name, "..") && (selected ? tab->browser.entries[i].selected : i == tab->browser.selection))
                used += (size_t)snprintf(context + used, sizeof context - used, "selected\t%s\n", tab->browser.entries[i].path);
        char *argv[] = {binding->executable, NULL};
        run_job(app, binding->combo, argv, context, binding);
        return true;
    }
    if (equal(id, "pass") || equal(id, "off")) return false;
    bool editor = tab->focus == DOCUMENT && tab->document.text && !tab->songs &&
                  shdi_content_active_view(tab->content) == SHDI_CONTENT_NONE && tab->document.view != READING;
    if (editor && markdown(tab->document.path) && equal(id, "cycle-terminal") && equal(input->combo, "ctrl/b") && !binding->from_home)
        return false;
    if (editor && equal(id, "markdown-link") && !markdown(tab->document.path) && !binding->from_home) return false;
    if (equal(id, "move-left") || equal(id, "move-right") || equal(id, "move-up") || equal(id, "move-down")) {
        if (editor) { document_move(&tab->document, id + 5, 1); return true; }
        return tab->focus == FILES && file_input(app, input, id);
    }
    return run_action(app, id);
}

static void keyboard(App *app, const Input *input)
{
    Tab *tab = active(app);
    app->dirty = true;
    if (equal(input->name, "paste-start") || equal(input->name, "paste-end")) {
        app->pasting = equal(input->name, "paste-start");
        if (app->overlay == CLOSED && tab->focus == TERMINAL && tab->mode != INITIAL_MODE)
            shell_input(tab_terminal(tab), input);
        return;
    }
    if (app->pasting) {
        if (app->overlay == CLOSED && tab->focus == TERMINAL && tab->mode != INITIAL_MODE)
            shell_input(tab_terminal(tab), input);
        else if (app->overlay == CLOSED && tab->focus == DOCUMENT && tab->document.text && tab->document.view != READING) {
            if (equal(input->name, "enter")) document_insert(&tab->document, "\n", 1);
            else if (equal(input->name, "tab")) document_insert(&tab->document, "\t", 1);
            else { char text[8]; size_t n = input_text(input, text); if (n) document_insert(&tab->document, text, n); }
        } else if (app->overlay == PROMPT || app->overlay == PALETTE)
            edit_field(app->entry, sizeof app->entry, &app->entry_at, input);
        return;
    }
    if (app->overlay != CLOSED) { overlay_input(app, input); return; }
    shdi_content_activity(tab->content, NULL);
    struct shdi_content *content = active_content(app);
    enum shdi_content_view view = shdi_content_active_view(content);
    if (tab->focus == DOCUMENT && view == SHDI_CONTENT_PDF && equal(input->combo, "ctrl/f")) {
        prompt(app, "Find in PDF", "pdf-find", NULL);
        return;
    }
    if (tab->focus == DOCUMENT && view == SHDI_CONTENT_PDF &&
        (equal(input->combo, "n") || equal(input->combo, "shift/n")) &&
        shdi_content_action(content, input->mods & MOD_SHIFT ? "pdf-previous-match" : "pdf-next-match")) return;
    const char *scope = tab->focus == FILES ? "files" : tab->focus == TERMINAL ? "terminal" :
        view == SHDI_CONTENT_VIDEO ? "video" : "editor";
    const struct ShdiBinding *binding = *input->combo ? shdi_binding_entry(&tab->config, input->combo, scope) : NULL;
    bool overridden = binding && (binding->from_home || binding->executable);
    if (overridden && binding_run(app, binding, input)) return;
    if (tab->focus == DOCUMENT && view != SHDI_CONTENT_NONE) {
        if (view == SHDI_CONTENT_VIDEO && !equal(binding ? binding->action : NULL, "off")) {
            if (equal(input->name, "left") || equal(input->name, "right")) {
                unsigned modifiers = input->mods;
                int step = modifiers & MOD_CTRL ? (modifiers & MOD_ALT ? 300 : 60) : modifiers & MOD_SHIFT ? 3 : 10;
                char action[64];
                snprintf(action, sizeof action, "video-seek-%s-%d", equal(input->name, "left") ? "backward" : "forward", step);
                if (shdi_content_action(content, action)) return;
            }
            if (!input->mods && shdi_content_action(content, input->name)) return;
        }
        if (!input->mods && shdi_content_action(content, input->name)) {
            if (tab->songs && shdi_content_active_view(content) != SHDI_CONTENT_SONGS &&
                shdi_content_active_view(content) != SHDI_CONTENT_VIDEO) tab->songs = false;
            return;
        }
    }
    if (!overridden && binding && shdi_binding(&tab->config, input->combo, scope) && binding_run(app, binding, input)) return;
    if (equal(input->combo, "escape") && tab->expanded != NO_PANE) { tab->expanded = NO_PANE; return; }
    if (tab->focus == FILES) {
        file_input(app, input, NULL);
    } else if (tab->focus == TERMINAL) {
        if (tab->mode == INITIAL_MODE) {
            if (equal(input->name, "enter") && tab->initial[0]) {
                if (!strncmp(tab->initial, "cd ", 3)) {
                    char *dir = resolve_input(tab, tab->initial + 3);
                    if (dir) go(app, dir, false);
                    free(dir);
                } else {
                    char *argv[] = {"sh", "-c", tab->initial, NULL};
                    if (run_job(app, "Initial", argv, NULL, NULL)) {
                        app->initial_job = tab;
                        snprintf(tab->initial_output, sizeof tab->initial_output, "Running %s", tab->initial);
                    }
                }
                tab->initial[0] = '\0';
                tab->initial_end = 0;
            } else edit_field(tab->initial, sizeof tab->initial, &tab->initial_end, input);
        } else if (tab->mode == ETERNAL_MODE && !tab->eternal && equal(input->name, "enter")) terminal_start_eternal(app);
        else if (equal(input->combo, "shift/pageup") || equal(input->combo, "shift/pagedown")) {
            ShdiTerminal *terminal = tab_terminal(tab);
            if (terminal) shdi_terminal_scroll(terminal, equal(input->name, "pageup") ? app->shell_rows.h : -app->shell_rows.h);
        } else shell_input(tab_terminal(tab), input);
    } else if (view == SHDI_CONTENT_NONE) editor_input(app, input);
}

static void place_cursor(App *app, int x, int y, bool select)
{
    Tab *tab = active(app);
    Document *document = &tab->document;
    Rect area = app->editor_rows;
    if (!document->text || area.h <= 0) return;
    int column = bounded(x - area.x, 0, area.w);
    size_t line = document->top + (size_t)bounded(y - area.y, 0, area.h - 1);
    size_t start = document_line(document, line);
    size_t length = document_line_length(document, start);
    if (select && !tab->selection_active) tab->selection_start = document->cursor;
    tab->selection_active = select;
    document->cursor = start + document_offset(document->text + start, length, document->left + (size_t)column);
}

static const Hit *hit_at(const App *app, int x, int y)
{
    for (size_t i = app->hit_count; i > 0; i--)
        if (inside(app->hits[i - 1].area, x, y)) return &app->hits[i - 1];
    return NULL;
}

static void seek_at(App *app, int x)
{
    if (app->song_seek.w > 1) {
        int offset = bounded(x - app->song_seek.x, 0, app->song_seek.w - 1);
        shdi_content_seek(app->player, (double)offset / (app->song_seek.w - 1));
    }
}

static bool shell_mouse(App *app, const Input *input)
{
    Tab *tab = active(app);
    ShdiTerminal *terminal = tab_terminal(tab);
    if (!terminal || !inside(app->shell_rows, input->x, input->y)) return false;
    if (shdi_terminal_mouse(terminal)) {
        int button = input->button < 4 ? input->button : 64 + input->button - 4;
        if (input->motion) button |= 32;
        if (input->mods & MOD_SHIFT) button |= 4;
        if (input->mods & MOD_ALT) button |= 8;
        if (input->mods & MOD_CTRL) button |= 16;
        char sequence[64];
        int n = snprintf(sequence, sizeof sequence, "\033[<%d;%d;%d%c", button, input->x - app->shell_rows.x + 1,
                         input->y - app->shell_rows.y + 1, input->press ? 'M' : 'm');
        shdi_terminal_write(terminal, sequence, (size_t)n);
    } else if (input->button == 4 || input->button == 5)
        shdi_terminal_scroll(terminal, input->button == 4 ? 3 : -3);
    else if (!input->press) return false;
    if (input->press && tab->focus != TERMINAL) focus(app, TERMINAL);
    return true;
}

static void file_click(App *app, size_t index, const Input *input)
{
    Tab *tab = active(app);
    Browser *browser = &tab->browser;
    Entry *entry = browser_entry(browser, index);
    if (!entry) return;
    focus(app, FILES);
    if (input->button == 2) {
        browser->selection = index;
        run_action(app, "file-row-menu");
        return;
    }
    if (input->mods & MOD_CTRL) entry->selected = !equal(entry->name, "..") && !entry->selected;
    else if (input->mods & MOD_SHIFT) {
        size_t from = browser->selection < index ? browser->selection : index;
        size_t to = browser->selection > index ? browser->selection : index;
        for (size_t i = from; i <= to; i++) browser->entries[i].selected = !equal(browser->entries[i].name, "..");
    } else {
        for (size_t i = 0; i < browser->count; i++) browser->entries[i].selected = false;
        if (input->button == 1) {
            char *path = strdup(entry->path);
            if (path && add_tab(app, browser->cwd)) open_path(app, path, false, false);
            free(path);
        } else if (!entry->directory || tab->last_click == (int)index) {
            char *path = strdup(entry->path);
            if (path) open_path(app, path, false, false);
            free(path);
            return;
        } else if (!entry->expanded) browser_expand(browser, index, true);
    }
    browser->selection = index;
    tab->last_click = (int)index;
}

static void mouse(App *app, const Input *input)
{
    Tab *tab = active(app);
    int x = input->x, y = input->y;
    const Hit *hit = hit_at(app, x, y);
    app->dirty = true;
    if (app->drag && (input->motion || !input->press)) {
        if (app->drag == 1) tab->files_width = bounded(x - app->files.x + 1, 18, app->view.cols - 28);
        else if (app->drag == 2) tab->terminal_height = bounded(app->view.rows - 1 - y, 5, app->view.rows - 10);
        else if (app->drag == 3) {
            if (hit && (equal(hit->action, "@tab") || equal(hit->action, "@close-tab"))) app->drag_target = hit->value;
            if (!input->press && hit && app->drag_target >= 0 && app->drag_tab >= 0)
                move_tab(app, (size_t)app->drag_tab, (size_t)app->drag_target);
        } else if (app->drag == 4) seek_at(app, x);
        else if (app->drag == 5 && input->motion) place_cursor(app, x, y, true);
        if (!input->press) {
            app->drag = 0;
            app->drag_tab = app->drag_target = -1;
        }
        return;
    }
    if (app->overlay != CLOSED) {
        if (input->press && !input->motion && hit) {
            if (equal(hit->action, "@dismiss")) app->overlay = CLOSED;
            else if (equal(hit->action, "@submit")) overlay_accept(app, app->dialog_at);
            else if (equal(hit->action, "@choice")) overlay_accept(app, (size_t)hit->value);
        }
        return;
    }
    if (input->press && !input->motion) shdi_content_activity(tab->content, NULL);
    if (shell_mouse(app, input)) return;
    if ((input->button == 4 || input->button == 5) && input->press) {
        bool up = input->button == 4;
        if (inside(app->files, x, y)) move_file(app, up ? -3 : 3, false);
        else if (inside(app->media_rows, x, y) && shdi_content_active_view(active_content(app)) != SHDI_CONTENT_NONE)
            shdi_content_action(active_content(app), up ? "wheel-up" : "wheel-down");
        else if (inside(app->editor_rows, x, y)) {
            focus(app, DOCUMENT);
            document_move(&tab->document, up ? "pageup" : "pagedown", 3);
        }
        return;
    }
    if (!input->press || input->motion) return;
    if (!hit) {
        if (inside(app->main, x, y)) focus(app, DOCUMENT);
        else if (inside(app->files, x, y)) focus(app, FILES);
        else if (inside(app->term, x, y)) focus(app, TERMINAL);
        return;
    }
    const char *action = hit->action;
    if (equal(action, "@tab")) {
        if (input->button == 1) close_tab(app, (size_t)hit->value, false);
        else {
            switch_tab(app, (size_t)hit->value);
            app->drag = 3;
            app->drag_tab = app->drag_target = hit->value;
        }
    } else if (equal(action, "@close-tab")) close_tab(app, (size_t)hit->value, false);
    else if (equal(action, "@left-divider")) app->drag = 1;
    else if (equal(action, "@term-divider")) app->drag = 2;
    else if (equal(action, "@seek")) { app->drag = 4; seek_at(app, x); }
    else if (equal(action, "@file")) file_click(app, (size_t)hit->value, input);
    else if (equal(action, "@expand-file")) {
        Entry *entry = browser_entry(&tab->browser, (size_t)hit->value);
        if (entry) {
            tab->browser.selection = (size_t)hit->value;
            browser_expand(&tab->browser, (size_t)hit->value, !entry->expanded);
            focus(app, FILES);
        }
    } else if (equal(action, "@shell")) {
        if ((size_t)hit->value < tab->shell_count) {
            tab->shell = (size_t)hit->value;
            tab->mode = SHELL_MODE;
            focus(app, TERMINAL);
        }
    } else if (equal(action, "@close-shell")) close_shell(app, (size_t)hit->value);
    else if (equal(action, "@energy")) edition_set(app, hit->value);
    else if (equal(action, "@document")) {
        focus(app, DOCUMENT);
        place_cursor(app, x, y, input->mods & MOD_SHIFT);
        app->drag = 5;
    } else if (equal(action, "@media")) {
        focus(app, DOCUMENT);
        struct shdi_content *content = active_content(app);
        int row = y - app->media_rows.y, col = x - app->media_rows.x;
        const char *command = shdi_content_command_at(content, row, col);
        if (command) run_action(app, command);
        else shdi_content_click(content, row, col);
    } else if (action[0] != '@') run_action(app, action);
}

typedef struct {
    uint8_t buttons, mods;
    uint16_t vt;
    int16_t dx, dy, x, y;
    int32_t kind, clicks, margin;
    int16_t horizontal, wheel;
} GpmEvent;

static int console_number(void)
{
    const char *tty = ttyname(STDIN_FILENO);
    int vt = 0;
    char extra;
    if (tty && sscanf(tty, "/dev/tty%d%c", &vt, &extra) == 1 && vt > 0 && vt < 64) return vt;
    return 0;
}

static int console_mouse(int vt)
{
    struct sockaddr_un address = { .sun_family = AF_UNIX, .sun_path = "/dev/gpmctl" };
    int fd = socket(AF_UNIX, SOCK_STREAM | SOCK_CLOEXEC | SOCK_NONBLOCK, 0);
    if (fd < 0) return -1;
    struct { uint16_t events, defaults, minimum, maximum; int32_t pid, vt; } request = {15, 0, 0, 65535, getpid(), vt};
    if (connect(fd, (struct sockaddr *)&address, sizeof address) == 0 &&
        send(fd, &request, sizeof request, MSG_NOSIGNAL) == sizeof request) return fd;
    close(fd);
    return -1;
}

static void console_event(App *app, const GpmEvent *event, int vt)
{
    if (event->vt != vt) return;
    struct winsize size = {0};
    ioctl(STDIN_FILENO, TIOCGWINSZ, &size);
    Input input = { .mouse = true, .x = event->x - 1, .y = event->y - 1,
        .press = !(event->kind & 8), .motion = !event->wheel && !(event->kind & (4 | 8)),
        .mods = (event->mods & 1 ? MOD_SHIFT : 0) | (event->mods & 4 ? MOD_CTRL : 0) | (event->mods & 8 ? MOD_ALT : 0),
        .button = event->wheel ? (event->wheel > 0 ? 4 : 5) : event->buttons & 4 ? 0 : event->buttons & 2 ? 1 : 2 };
    if (size.ws_col) input.x = input.x * app->view.cols / size.ws_col;
    if (size.ws_row) input.y = input.y * app->view.rows / size.ws_row;
    if (app->drag || !input.motion) mouse(app, &input);
}

static bool set_screen_size(App *app, ShdiRaster *raster)
{
    struct winsize size = {0};
    int cols = 100, rows = 30;
    if (raster) shdi_raster_size(raster, &cols, &rows);
    else if (!ioctl(STDIN_FILENO, TIOCGWINSZ, &size) && size.ws_col && size.ws_row) {
        cols = size.ws_col;
        rows = size.ws_row;
    }
    return screen_size(&app->view, bounded(cols, 1, 512), bounded(rows, 1, 256));
}

static void realtime(App *app, ShdiRaster *raster, int vt)
{
    char pending[16384];
    size_t count = 0;
    int gpm = -1;
    int64_t retry_gpm = 0, last_cwd = 0;
    unsigned char events[sizeof(GpmEvent) * 32];
    size_t event_bytes = 0;
    int raster_fd = raster ? shdi_raster_event_fd(raster) : -1;
    while (app->running && !exit_signal) {
        int64_t now = milliseconds();
        if (resized) {
            resized = 0;
            if (set_screen_size(app, raster)) app->view.redraw = app->dirty = true;
        }
        if (app->notice_until && now >= app->notice_until) {
            app->notice[0] = '\0';
            app->notice_until = 0;
            app->dirty = true;
        }
        if (vt && gpm < 0 && now >= retry_gpm) {
            gpm = console_mouse(vt);
            retry_gpm = now + 1000;
            event_bytes = 0;
        }
        if (app->dirty) {
            app_draw(app);
            if (raster) shdi_raster_present(raster, &app->view);
            else screen_present(&app->view);
            app->dirty = false;
        }
        if (app->recorder && !shdi_record_frame(app->recorder, &app->view)) stop_recording(app);
        struct pollfd fds[5 + TAB_LIMIT * (SHELL_LIMIT + 1)];
        ShdiTerminal *terminals[TAB_LIMIT * (SHELL_LIMIT + 1)];
        fds[0] = (struct pollfd){ .fd = STDIN_FILENO, .events = POLLIN };
        fds[1] = (struct pollfd){ .fd = raster_fd, .events = POLLIN };
        fds[2] = (struct pollfd){ .fd = app->job_fd, .events = POLLIN };
        fds[3] = (struct pollfd){ .fd = gpm, .events = POLLIN };
        fds[4] = (struct pollfd){ .fd = app->recorder ? shdi_record_fd(app->recorder) : -1, .events = POLLOUT };
        size_t total = 5;
        for (size_t i = 0; i < app->count; i++) {
            Tab *tab = app->tabs[i];
            for (size_t j = 0; j <= tab->shell_count; j++) {
                ShdiTerminal *term = j < tab->shell_count ? tab->shells[j] : tab->eternal;
                if (!term || shdi_terminal_fd(term) < 0) continue;
                terminals[total - 5] = term;
                fds[total++] = (struct pollfd){ .fd = shdi_terminal_fd(term),
                    .events = POLLIN | (shdi_terminal_wants_write(term) ? POLLOUT : 0) };
            }
        }
        int ready = poll(fds, (nfds_t)total, count ? 30 : 66);
        if (ready < 0) {
            if (errno == EINTR) continue;
            break;
        }
        if (fds[1].revents && raster) {
            if (shdi_raster_service(raster)) app->dirty = true;
        }
        if (fds[0].revents & (POLLHUP | POLLERR)) break;
        for (size_t i = 5; i < total; i++) {
            if (fds[i].revents & (POLLIN | POLLHUP | POLLERR)) {
                if (shdi_terminal_read(terminals[i - 5]) && terminals[i - 5] == tab_terminal(active(app))) app->dirty = true;
            }
            if (fds[i].revents & POLLOUT) shdi_terminal_flush(terminals[i - 5]);
        }
        if (fds[0].revents & POLLIN && count < sizeof pending) {
            ssize_t n = read(STDIN_FILENO, pending + count, sizeof pending - count);
            if (n > 0) count += (size_t)n;
        }
        size_t position = 0;
        while (position < count && app->running) {
            Input input;
            size_t length = input_decode(pending + position, count - position, ready == 0 || count == sizeof pending, &input);
            if (!length) break;
            position += length;
            if (input.mouse) mouse(app, &input); else keyboard(app, &input);
        }
        memmove(pending, pending + position, count - position);
        count -= position;
        if (fds[3].revents && gpm >= 0) {
            ssize_t n = recv(gpm, events + event_bytes, sizeof events - event_bytes, 0);
            if (n > 0) {
                event_bytes += (size_t)n;
                size_t at = 0;
                while (at + sizeof(GpmEvent) <= event_bytes) {
                    GpmEvent event;
                    memcpy(&event, events + at, sizeof event);
                    console_event(app, &event, vt);
                    at += sizeof event;
                }
                memmove(events, events + at, event_bytes - at);
                event_bytes -= at;
            } else if (!n || errno != EAGAIN) {
                close(gpm);
                gpm = -1;
            }
        }
        service_job(app);
        if (shdi_content_tick(app->player)) app->dirty = true;
        Tab *tab = active(app);
        if (shdi_content_tick(tab->content)) app->dirty = true;
        if (now - last_cwd > 300) {
            last_cwd = now;
            const char *cwd = tab->mode == SHELL_MODE && tab_terminal(tab) ? shdi_terminal_cwd(tab_terminal(tab)) : NULL;
            if (cwd && tab->shell_sync && equal(cwd, tab->shell_sync)) {
                free(tab->shell_sync);
                tab->shell_sync = NULL;
            }
            if (cwd && !equal(cwd, tab->browser.cwd) && (!tab->shell_sync || now > tab->sync_until)) {
                free(tab->shell_sync);
                tab->shell_sync = NULL;
                go(app, cwd, true);
                app->dirty = true;
            }
        }
    }
    if (gpm >= 0) close(gpm);
}

static void app_close(App *app)
{
    if (app->recorder) stop_recording(app);
    for (size_t i = 0; i < app->count; i++) tab_close(app->tabs[i]);
    tab_close(app->recently_closed);
    shdi_content_free(app->player);
    if (app->job > 0) kill(-app->job, SIGTERM);
    if (app->job_fd >= 0) close(app->job_fd);
    free(app->text_clipboard);
    strings_clear(&app->clipboard);
    screen_free(&app->view);
    free(app->root);
}

static void usage(FILE *file)
{
    fputs("Usage: shdi [--text | --drm] [PATH]\n"
          "       shdi --snapshot WIDTHxHEIGHT [--ppm FILE] [PATH]\n"
          "\n"
          "YHWH's native C terminal workspace. F1 opens Help, F10 quits.\n"
          "--font FILE selects a font for DRM and PPM.\n", file);
}

int main(int argc, char **argv)
{
    if (!setlocale(LC_CTYPE, "") || MB_CUR_MAX < 2) setlocale(LC_CTYPE, "C.UTF-8");
    const char *path = ".", *font = NULL, *ppm = NULL;
    bool path_given = false, drm = false, text = false;
    int cols = 0, rows = 0;
    for (int i = 1; i < argc; i++) {
        if (equal(argv[i], "--help") || equal(argv[i], "-h")) { usage(stdout); return 0; }
        if (equal(argv[i], "--version")) { puts("shdi 0.1.0"); return 0; }
        if (equal(argv[i], "--text")) text = true;
        else if (equal(argv[i], "--drm")) drm = true;
        else if (equal(argv[i], "--snapshot") && i + 1 < argc) {
            char extra;
            if (sscanf(argv[++i], "%dx%d%c", &cols, &rows, &extra) != 2 || cols < 20 || rows < 10 || cols > 512 || rows > 256) {
                fputs("shdi: expected a snapshot size between 20x10 and 512x256\n", stderr);
                return 2;
            }
        } else if (equal(argv[i], "--font") && i + 1 < argc) font = argv[++i];
        else if (equal(argv[i], "--ppm") && i + 1 < argc) ppm = argv[++i];
        else if (!path_given && argv[i][0] != '-') { path_given = true; path = argv[i]; }
        else if (equal(argv[i], "--") && !path_given && i + 2 == argc) { path_given = true; path = argv[++i]; }
        else { usage(stderr); return 2; }
    }
    if ((drm && text) || (ppm && !cols) || (cols && drm)) { usage(stderr); return 2; }
    if (!cols && (!isatty(STDIN_FILENO) || !isatty(STDOUT_FILENO))) {
        fputs("shdi: an interactive terminal is required. Use --snapshot for a preview.\n", stderr);
        return 1;
    }
    App app = { .edition = 2, .running = true, .dirty = true, .drag_tab = -1, .drag_target = -1, .font = font,
                .snapshot = cols != 0, .job_fd = -1 };
    const char *root = getenv("YHWH_RUNTIME_ROOT");
    if (!root) root = getenv("YHWH_HOME");
    app.root = root ? realpath(root, NULL) : getcwd(NULL, 0);
    char *here = getcwd(NULL, 0);
    char *absolute = here ? path_join(here, path) : NULL;
    free(here);
    struct stat info;
    if (!absolute || stat(absolute, &info) || (!S_ISDIR(info.st_mode) && !S_ISREG(info.st_mode))) {
        fprintf(stderr, "shdi: cannot open %s\n", path);
        free(absolute);
        app_close(&app);
        return 1;
    }
    bool directory = S_ISDIR(info.st_mode);
    char *cwd = directory ? strdup(absolute) : path_parent(absolute);
    if (!app.root || !cwd || !(app.player = shdi_content_new(app.root)) || !add_tab(&app, cwd)) {
        fputs("shdi: workspace initialization failed\n", stderr);
        free(cwd);
        free(absolute);
        app_close(&app);
        return 1;
    }
    free(cwd);
    shdi_content_music_only(app.player);
    const char *theme = shdi_config_value(&active(&app)->config, "theme");
    app.light = equal(theme, "light");
    for (int i = 0; i < 5; i++) if (equal(theme, edition_ids[i])) edition_set(&app, i);
    if (!directory) open_path(&app, absolute, false, false);
    free(absolute);

    const char *term = getenv("TERM");
    app.view.linux_colors = equal(term, "linux");
    int vt = app.snapshot ? 0 : console_number();
    ShdiRaster *raster = NULL;
    if (ppm) raster = shdi_raster_snapshot(font, 0, cols, rows);
    else if (drm || (vt && !text)) raster = shdi_raster_drm(NULL, font, 0);
    app.view.raster = raster != NULL;
    if (raster && !shdi_config_value(&active(&app)->config, "sidebar_width")) active(&app)->files_width = 26;
    if ((ppm || drm) && !raster) {
        fprintf(stderr, "shdi: pixel display unavailable: %s\n", strerror(errno));
        app_close(&app);
        return 1;
    }
    if (app.snapshot ? !screen_size(&app.view, cols, rows) : !set_screen_size(&app, raster)) {
        shdi_raster_close(raster);
        app_close(&app);
        return 1;
    }
    if (app.snapshot) {
        int status = 0;
        app_draw(&app);
        if (ppm) {
            FILE *file = fopen(ppm, "wb");
            if (!file) status = 1;
            else {
                status = !shdi_raster_present(raster, &app.view) || !shdi_raster_write_ppm(raster, file);
                if (fclose(file)) status = 1;
            }
        } else screen_dump(&app.view);
        shdi_raster_close(raster);
        app_close(&app);
        return status;
    }
    if (!terminal_enter(term)) {
        perror("shdi: terminal");
        shdi_raster_close(raster);
        app_close(&app);
        return 1;
    }
    struct sigaction signals = { .sa_handler = signal_event };
    sigemptyset(&signals.sa_mask);
    sigaction(SIGWINCH, &signals, NULL);
    sigaction(SIGINT, &signals, NULL);
    sigaction(SIGTERM, &signals, NULL);
    sigaction(SIGHUP, &signals, NULL);
    if (active(&app)->terminal) open_shell(&app, active(&app), NULL);
    realtime(&app, raster, vt);
    shdi_raster_close(raster);
    terminal_restore();
    app_close(&app);
    return exit_signal ? 128 + exit_signal : 0;
}
