#ifndef SHDI_APP_H
#define SHDI_APP_H

#include "config.h"
#include "content.h"
#include "document.h"
#include "files.h"
#include "record.h"
#include "screen.h"
#include "terminal.h"
#include <sys/types.h>

#define TAB_LIMIT 24
#define SHELL_LIMIT 12
#define HIT_LIMIT 512

typedef enum { FILES, DOCUMENT, TERMINAL, NO_PANE } Pane;
typedef enum { SHELL_MODE, INITIAL_MODE, ETERNAL_MODE } TerminalMode;
typedef enum { CLOSED, PALETTE, HOTKEYS, SETTINGS, CHOICE, PROMPT, CONFIRM, MESSAGE } Overlay;

typedef struct {
    Browser browser;
    Document document;
    struct ShdiConfig config;
    struct shdi_content *content;
    ShdiTerminal *shells[SHELL_LIMIT], *eternal;
    size_t shell_count, shell;
    TerminalMode mode;
    Pane focus, expanded, recent[3];
    bool files, terminal, zoomed, restore_files, restore_terminal, songs;
    int files_width, terminal_height, last_click;
    char *shell_sync;
    int64_t sync_until;
    size_t selection_start;
    bool selection_active;
    char initial[512];
    size_t initial_end;
    char initial_output[2048];
} Tab;

typedef struct { Rect area; const char *action; int value; } Hit;
typedef struct { const char *id, *label; } Action;

typedef struct {
    uint32_t bg, panel, rail, line, text, muted, faint, accent, selected, gold;
    uint32_t file_bg, file_text, file_muted, file_accent, file_selected, file_line;
} Palette;

typedef struct {
    Screen view;
    Palette colors;
    Tab *tabs[TAB_LIMIT], *recently_closed;
    size_t count, current;
    struct shdi_content *player;
    ShdiRecorder *recorder;
    const char *font;
    char *root;
    Strings clipboard;
    char *text_clipboard;
    bool cut, light, developer, running, dirty, snapshot, pasting, recording;
    int edition, resize_cells_x, resize_cells_y;
    int drag, drag_tab, drag_target;
    Rect rail, files, main, term, file_rows, editor_rows, media_rows, shell_rows, song_seek;
    Hit hits[HIT_LIMIT];
    size_t hit_count;
    Overlay overlay;
    const char *dialog_title, *dialog_action;
    const Action *choices;
    size_t choice_count, dialog_at, dialog_scroll;
    char entry[4096], payload[4096], notice[256];
    size_t entry_at;
    int64_t notice_until;
    pid_t job;
    Tab *initial_job;
    int job_fd;
    size_t job_length;
    char job_output[4096], job_title[96];
} App;

extern const Action commands[];
extern const size_t command_count;
extern const char *const edition_ids[], *const edition_names[];

static inline Tab *active(App *app) { return app->tabs[app->current]; }
static inline struct shdi_content *active_content(App *app)
{
    return active(app)->songs ? app->player : active(app)->content;
}

int64_t milliseconds(void);
void app_notice(App *, const char *, ...);
ShdiTerminal *tab_terminal(Tab *);
const Action *filtered_choice(const App *, size_t);
const struct ShdiBinding *filtered_binding(const App *, size_t);
void app_layout(App *);
void app_draw(App *);

#endif
