#define _XOPEN_SOURCE 700
#include "shdi.h"

#include <limits.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static int min(int a, int b) { return a < b ? a : b; }
static int max(int a, int b) { return a > b ? a : b; }
static int bound(int value, int lower, int upper) { return min(max(value, lower), upper); }
static int right(Rect rect) { return rect.x + rect.w; }
static int bottom(Rect rect) { return rect.y + rect.h; }

static Palette theme_palette(bool light)
{
    /* Workspace chrome from etc/default/style.css and the Files Everforest surface. */
    static const Palette dark = {
        .bg = 0x1b1b20, .panel = 0x202026, .rail = 0x131317, .line = 0x303037,
        .text = 0xe2e1e8, .muted = 0x93919f, .faint = 0x64626e,
        .accent = 0xb7a1ef, .selected = 0x332b45, .gold = 0xd1b884,
        .file_bg = 0x272f34, .file_text = 0xd3c6aa, .file_muted = 0x9aa79d,
        .file_accent = 0x79b78e, .file_selected = 0x404d44, .file_line = 0x4a555b,
    };
    static const Palette day = {
        .bg = 0xf6f3f8, .panel = 0xf0ecf2, .rail = 0xeae5ee, .line = 0xd8d1dc,
        .text = 0x302b38, .muted = 0x625b6c, .faint = 0x726b7d,
        .accent = 0x634b9b, .selected = 0xe5dbee, .gold = 0x785720,
        .file_bg = 0xf6f1dd, .file_text = 0x4c5a62, .file_muted = 0x616d62,
        .file_accent = 0x356653, .file_selected = 0xece8bc, .file_line = 0xd7d4c0,
    };
    return light ? day : dark;
}

static uint32_t sidebar(const App *app) { return app->light ? 0xedebf0 : 0x17171c; }
static uint32_t paper(const App *app) { return app->light ? 0xfdf6e3 : 0x2f383e; }

static Ink ink(uint32_t fg, uint32_t bg, unsigned attributes)
{
    return (Ink){ .fg = fg, .bg = bg, .attrs = attributes };
}

static void hit(App *app, Rect area, const char *action, int value)
{
    if (action && area.w > 0 && area.h > 0 && app->hit_count < HIT_LIMIT)
        app->hits[app->hit_count++] = (Hit){area, action, value};
}

static int draw(App *app, int x, int y, int width, const char *label, Ink style)
{
    return width > 0 ? screen_text(&app->view, x, y, width, label, style) : 0;
}

static int ellipsis(App *app, int x, int y, int width, const char *label, Ink style)
{
    if (width <= 0) return 0;
    if (screen_width(label) <= width) return draw(app, x, y, width, label, style);
    if (width == 1) return draw(app, x, y, 1, "…", style);

    char text[PATH_MAX];
    size_t span = document_offset(label, strlen(label), (size_t)width - 1);
    if (span >= sizeof(text)) {
        span = sizeof(text) - 1;
        while (span && ((unsigned char)label[span] & 0xc0) == 0x80) --span;
    }
    memcpy(text, label, span);
    text[span] = 0;
    int painted = draw(app, x, y, width - 1, text, style);
    return painted + draw(app, x + painted, y, 1, "…", style);
}

static void centered(App *app, Rect area, const char *label, Ink style)
{
    int size = min(area.w, screen_width(label));
    draw(app, area.x + (area.w - size) / 2, area.y + (area.h - 1) / 2, size, label, style);
}

static int button(App *app, int x, int y, int width, const char *label, Ink style,
                  const char *action, int value)
{
    if (width <= 0) return 0;
    Rect area = {x, y, width, 1};
    screen_fill(&app->view, area, style);
    centered(app, area, label, style);
    hit(app, area, action, value);
    return width;
}

static int from_right(App *app, int right_edge, int left_edge, int y, const char *label,
                      Ink style, const char *action)
{
    int width = screen_width(label) + 2;
    if (right_edge - width < left_edge) return right_edge;
    button(app, right_edge - width, y, width, label, style, action, 0);
    return right_edge - width;
}

static void rule(App *app, Rect rect, wchar_t glyph, Ink style)
{
    wchar_t text[] = {glyph, 0};
    for (int y = rect.y; y < bottom(rect); ++y)
        for (int x = rect.x; x < right(rect); ++x)
            screen_cell(&app->view, x, y, text, 1, style);
}

static const char *display_path(const char *path, char buffer[PATH_MAX])
{
    if (!path) return "";
    return path_label(path, buffer, PATH_MAX);
}

static const char *compact_path(const char *path, int width, char buffer[PATH_MAX])
{
    const char *label = display_path(path, buffer);
    width = min(30, width);
    if (width > 1 && screen_width(label) > width) {
        const char *leaf = path_leaf(path);
        if (*leaf) {
            const char *home = strncmp(label, "~/", 2) == 0 ? "~/" : "";
            snprintf(buffer, PATH_MAX, "%s…/%s", home, leaf);
            label = buffer;
        }
    }
    return label;
}

static int file_toolbar_height(Rect files)
{
    if (files.h < 8) return min(3, files.h);
    return 7;
}

static int title_height(const App *app)
{
    if (app->view.rows <= 12) return 1;
    return app->view.raster ? 2 : 3;
}
static int tabs_height(const App *app) { return app->view.rows > 12 ? 2 : 1; }
static int footer_height(const App *app) { return app->view.raster && app->view.rows > 12 ? 2 : 1; }

void app_layout(App *app)
{
    Tab *tab = active(app);
    int cols = app->view.cols, rows = app->view.rows;
    if (shdi_content_fullscreen(active_content(app))) {
        app->main = app->media_rows = (Rect){0, 0, cols, rows};
        app->rail = app->files = app->term = app->file_rows = app->editor_rows = app->shell_rows = (Rect){0};
        app->song_seek = (Rect){0};
        return;
    }
    const int top = title_height(app) + tabs_height(app);
    const int height = max(0, rows - top - footer_height(app));
    const int rail = min(app->view.raster ? 4 : 5, max(0, cols / 4));
    app->rail = (Rect){0, top, rail, height};
    int left = rail, width = cols - rail;

    const bool files_full = tab->expanded == FILES;
    const bool terminal_full = tab->expanded == TERMINAL;
    const bool show_files = (tab->files || files_full) && tab->expanded != DOCUMENT;
    const bool show_terminal = (tab->terminal || terminal_full) && tab->expanded != DOCUMENT && !files_full;

    app->files = (Rect){0};
    if (show_files && width > 0) {
        int preferred = tab->files_width > 0 ? tab->files_width : 30;
        int minimum = min(width, min(20, max(6, width / 3)));
        int left_width = files_full ? width : bound(preferred, minimum, max(minimum, width - 14));
        app->files = (Rect){left, top, left_width, height};
        left += left_width;
        width -= left_width;
    }

    int terminal_height = 0;
    if (show_terminal && width > 0 && height >= 3) {
        int preferred = tab->terminal_height > 0 ? tab->terminal_height : 13;
        terminal_height = terminal_full ? height : bound(preferred, 3, max(3, height - 3));
    }
    app->term = (Rect){left, top + height - terminal_height, width, terminal_height};
    app->main = (Rect){left, top, width, height - terminal_height};
    app->file_rows = (Rect){
        app->files.x + 1, app->files.y + file_toolbar_height(app->files), max(0, app->files.w - 2),
        max(0, app->files.h - file_toolbar_height(app->files) - 1),
    };

    const int document_pad = max(1, (app->main.w - 88) / 2);
    const int document_header = app->main.h < 6 ? 1 : 3;
    const int number_width = tab->document.view == READING ? 0 : min(6, app->main.w / 4);
    app->editor_rows = (Rect){
        app->main.x + document_pad + number_width, app->main.y + document_header,
        max(0, app->main.w - document_pad * 2 - number_width), max(0, app->main.h - document_header),
    };

    app->media_rows = app->main;
    enum shdi_content_view view = shdi_content_active_view(active_content(app));
    if (!tab->document.path && (view == SHDI_CONTENT_WELCOME || view == SHDI_CONTENT_NONE)
            && app->media_rows.h >= 5) {
        int toolbar = app->view.raster ? 2 : 1;
        app->media_rows.y += toolbar;
        app->media_rows.h -= toolbar;
    }

    const int shell_header = app->term.h < 5 ? 2 : tab->mode == SHELL_MODE ? 3 : 2;
    const int shell_footer = tab->mode == ETERNAL_MODE && app->term.h > 4;
    app->shell_rows = (Rect){
        app->term.x + 1, app->term.y + shell_header, max(0, app->term.w - 2),
        max(0, app->term.h - shell_header - shell_footer),
    };
}

static void title(App *app)
{
    Palette *p = &app->colors;
    int columns = app->view.cols, height = title_height(app), y = (height - 1) / 2;
    Ink base = ink(p->muted, p->rail, 0), emphasis = ink(p->accent, p->rail, INK_BOLD);
    screen_fill(&app->view, (Rect){0, 0, columns, height}, base);
    if (height > 1)
        rule(app, (Rect){0, height - 1, columns, 1}, L'─', ink(p->line, p->rail, 0));

    const char *brand = app->view.raster && columns >= 65 ? "⟦ 山三 YHWH" : "▰ YHWH";
    int left = 1 + button(app, 1, y, min(14, columns / 3), brand, ink(p->text, p->rail, INK_BOLD),
                          "about", 0);
    const char *developer = app->developer ? "☑ ιχ" : "☐ χρ";
    int end = columns - 1;
    end = from_right(app, end, left, y, developer, app->developer ? emphasis : base, "developer-mode");
    end = from_right(app, end, left, y, "◉", base, "profiles");
    end = from_right(app, end, left, y, "⌨", base, "help");
    unsigned unread = shdi_content_unread(active(app)->content);
    char inbox[32];
    if (unread) snprintf(inbox, sizeof(inbox), "Inbox %u", unread);
    else strcpy(inbox, "Inbox");
    end = from_right(app, end, left, y, inbox, base, "inbox");
    end = from_right(app, end, left, y, "曰", emphasis, "upgrade");
    end = from_right(app, end, left, y, edition_names[app->edition], emphasis, "modes");

    bool singing = shdi_content_playing(app->player);
    int meter = min(25, max(5, columns / 7));
    if (end - left >= meter + 14) {
        end -= meter + 1;
        int steps = 4;
        int marker = bound(app->edition, 0, steps - 1) * (meter - 1) / (steps - 1);
        for (int offset = 0; offset < meter; ++offset) {
            wchar_t symbol[] = { offset == marker ? L'●' : L'━', 0 };
            Ink color = offset <= marker ? emphasis : ink(p->line, p->rail, 0);
            screen_cell(&app->view, end + offset, y, symbol, 1, color);
            hit(app, (Rect){end + offset, y, 1, 1}, "@energy",
                (offset * (steps - 1) + (meter - 1) / 2) / (meter - 1));
        }
        end = from_right(app, end, left, y, "YHWH-ness", base, "modes");
    }
    end = from_right(app, end, left, y, "♫", base, "yhwh-songs");
    end = from_right(app, end, left, y, singing && !shdi_content_paused(app->player) ? "Ⅱ" : "▶",
                     emphasis, "play-mode-song");
    app->song_seek = (Rect){0};
    if (singing && end - left >= 16) {
        end = from_right(app, end, left + 13, y, "▸", base, "open-song-video");
        int span = min(18, end - left - 8);
        end -= span;
        app->song_seek = (Rect){end, y, span, 1};
        int position = bound((int)(shdi_content_progress(app->player) * (span - 1) + 0.5), 0, span - 1);
        for (int offset = 0; offset < span; ++offset) {
            wchar_t symbol[] = {offset == position ? L'●' : L'─', 0};
            screen_cell(&app->view, end + offset, y, symbol, 1, offset <= position ? emphasis : base);
        }
        hit(app, app->song_seek, "@seek", 0);
        end = from_right(app, end, left, y, "⟳", base, "repeat-mode-song");
    }
    if (app->edition != 0)
        ellipsis(app, left + 1, y, end - left - 2, "Toward a pro-human AI apocalypse.", ink(p->faint, p->rail, 0));
}

static const char *tab_caption(const Tab *tab)
{
    if (tab->songs) return "YHWH songs";
    if (shdi_content_active_view(tab->content) == SHDI_CONTENT_INBOX) return "Inbox";
    if (tab->document.path) return path_leaf(tab->document.path);
    if (tab->browser.cwd && strcmp(tab->browser.cwd, "/") == 0) return "/";
    return tab->browser.cwd ? path_leaf(tab->browser.cwd) : "Welcome";
}

static void tabs(App *app)
{
    Palette *p = &app->colors;
    int y = title_height(app), height = tabs_height(app), columns = app->view.cols;
    int left = app->view.raster ? max(5, app->rail.w) : app->rail.w;
    int remaining = columns - left;
    uint32_t surface = sidebar(app);
    Ink shell = ink(p->muted, surface, 0);
    screen_fill(&app->view, (Rect){0, y, columns, height}, shell);
    if (height > 1)
        rule(app, (Rect){0, y + 1, columns, 1}, L'─', ink(p->line, surface, 0));
    if (remaining < 7) return;
    const int width = bound((remaining - 8) / (int)max(1, (int)app->count), 13, 24);
    const size_t displayed = (size_t)max(1, (remaining - 8) / width);
    size_t first = app->current < displayed ? 0 : app->current + 1 - displayed;
    for (size_t index = first; index < app->count && index - first < displayed; ++index) {
        int span = min(width - 1, columns - left - 6);
        if (span < 4) break;
        bool selected = app->current == index;
        Ink tab_style = selected ? ink(p->text, p->bg, INK_BOLD) : shell;
        Rect tab = {left, y, span, height};
        screen_fill(&app->view, tab, tab_style);
        hit(app, tab, "@tab", (int)index);
        int prefix = 1;
        if (app->tabs[index]->document.modified)
            prefix += draw(app, left + prefix, y, span - prefix - 3, "• ", ink(p->gold, tab_style.bg, 0));
        ellipsis(app, left + prefix, y, span - prefix - 3, tab_caption(app->tabs[index]), tab_style);
        button(app, left + span - 3, y, 3, "×", ink(p->faint, tab_style.bg, 0), "@close-tab", (int)index);
        if (app->drag_tab >= 0 && app->drag_target == (int)index)
            rule(app, (Rect){left, y, 1, height}, L'▏', ink(p->accent, surface, 0));
        left += width;
    }
    if (app->drag_tab >= 0 && app->drag_target == (int)app->count)
        rule(app, (Rect){left - 1, y, 1, height}, L'▏', ink(p->accent, surface, 0));
    button(app, left, y, min(4, columns - left - 2), "＋", shell, "new-tab", 0);
    button(app, columns - 3, y, 3, ":", shell, "palette", 0);
}

static void ribbon(App *app)
{
    static const Action items[] = {
        {"toggle-files", "▤"}, {"open-file", "⌕"}, {"toggle-terminal", "›_"}, {"palette", ":"},
        {"margins", "≡"}, {"inbox", "✉"}, {"focus-document", "▱"},
    };
    Rect rail = app->rail;
    Tab *tab = active(app);
    Palette *p = &app->colors;
    Ink muted = ink(p->muted, p->rail, 0);
    screen_fill(&app->view, rail, muted);
    if (rail.w == 0 || rail.h == 0) return;
    rule(app, (Rect){right(rail) - 1, rail.y, 1, rail.h}, L'│', ink(p->line, p->rail, 0));
    int gap = rail.h >= 20 ? 2 : 1;
    int y = rail.y + (gap == 2 ? 1 : 0);
    for (size_t index = 0; index < sizeof(items) / sizeof(*items) && y < bottom(rail) - 1; ++index, y += gap) {
        const bool selected = (index == 0 && tab->files) || (index == 2 && tab->terminal)
            || (index == 5 && shdi_content_active_view(tab->content) == SHDI_CONTENT_INBOX);
        Ink style = selected ? ink(p->accent, p->selected, INK_BOLD) : muted;
        button(app, rail.x, y, rail.w - 1, items[index].label, style, items[index].id, 0);
    }
    button(app, rail.x, bottom(rail) - 1, rail.w - 1, "☷", muted, "settings", 0);
}

static void directory_shortcut(App *app, Rect area, const char *symbol, const char *detail,
                               const char *action)
{
    Palette *p = &app->colors;
    if (area.w < 1) return;
    button(app, area.x, area.y, area.w, symbol, ink(p->file_text, p->file_bg, INK_BOLD), action, 0);
    if (detail && area.h > 1)
        centered(app, (Rect){area.x, area.y + 1, area.w, 1}, detail, ink(p->file_muted, p->file_bg, 0));
    hit(app, area, action, 0);
}

static void files_view_toolbar(App *app)
{
    Tab *tab = active(app);
    Browser *browser = &tab->browser;
    Palette *p = &app->colors;
    Rect area = app->files;
    int start = area.x + 1, end = right(area) - 1, y = area.y;
    Ink text = ink(p->file_text, p->file_bg, INK_BOLD);
    Ink dim = ink(p->file_muted, p->file_bg, 0);
    Ink action = ink(p->file_accent, p->file_bg, 0);
    Ink pressed = ink(p->file_accent, p->file_selected, 0);
    draw(app, start, y, end - start, "Files", text);
    int header_right = from_right(app, end, start + 5, y, "⛶", dim, "expand-files");
    from_right(app, header_right, start + 5, y, "Add name", dim, "add-name");
    if (area.h < 3) return;

    y++;
    if (area.h >= 8) ++y;
    int nav_right = from_right(app, end, start + 9, y, "Places", action, "places");
    int nav_left = start;
    nav_left += button(app, nav_left, y, min(2, nav_right - nav_left), "←", dim, "files-back", 0);
    nav_left += button(app, nav_left, y, min(2, nav_right - nav_left), "→", dim, "forward", 0);
    nav_left += button(app, nav_left, y, min(2, nav_right - nav_left), "↑", dim, "parent", 0);
    if (nav_left < nav_right) {
        char path[PATH_MAX];
        Ink field = ink(p->file_text, paper(app), 0);
        screen_fill(&app->view, (Rect){nav_left, y, nav_right - nav_left, 1}, field);
        draw(app, nav_left, y, 1, "·", ink(p->file_accent, field.bg, 0));
        ellipsis(app, nav_left + 2, y, nav_right - nav_left - 2,
            compact_path(browser->cwd, nav_right - nav_left - 2, path), field);
        hit(app, (Rect){nav_left, y, nav_right - nav_left, 1}, "location", 0);
    }
    if (area.h < 8 || end - start < 8) return;

    y++;
    int third = max(1, (end - start - 3) / 3);
    const char *home = getenv("HOME");
    const char *root = browser->root;
    const char *anchor = browser->anchor;
    directory_shortcut(app, (Rect){start, y, third, 2}, "~", home ? path_leaf(home) : "",
                       "home");
    directory_shortcut(app, (Rect){start + third, y, third, 2}, "@", anchor ? path_leaf(anchor) : "",
                       "anchor-directory");
    const char *root_label = root && strcmp(root, "/") == 0 ? "/" : root ? path_leaf(root) : "/";
    directory_shortcut(app, (Rect){start + third * 2, y, third, 2}, "/", root_label, "root-directory");
    button(app, end - 3, y, 3, "…", dim, "directory-actions", 0);

    y += 3;
    int filter_right = end - 7;
    Ink filter = ink(browser->filter[0] ? p->file_text : p->file_muted, paper(app), 0);
    if (filter_right > start) {
        screen_fill(&app->view, (Rect){start, y, filter_right - start, 1}, filter);
        draw(app, start + 1, y, filter_right - start - 1,
             browser->filter[0] ? browser->filter : "Filter files…", filter);
        hit(app, (Rect){start, y, filter_right - start, 1}, "filter", 0);
    }
    button(app, end - 7, y, 2, "▦", browser->icons ? pressed : dim, "files-view-icons", 0);
    button(app, end - 5, y, 2, "☰", browser->icons ? dim : pressed, "files-view-list", 0);
    button(app, end - 3, y, 3, "◉", browser->hidden ? pressed : dim, "toggle-hidden", 0);
}

static bool parent_entry(const Entry *entry) { return strcmp(entry->name, "..") == 0; }

static void file_entry(App *app, Rect area, const Entry *entry, size_t index)
{
    Tab *tab = active(app);
    Palette *p = &app->colors;
    Browser *browser = &tab->browser;
    bool current = browser->selection == index, parent = parent_entry(entry);
    bool selected = current || entry->selected;
    uint32_t fill_color = selected ? p->file_selected : p->file_bg;
    Ink label = ink(parent ? p->file_muted : p->file_text, fill_color, entry->directory && !parent ? INK_BOLD : 0);
    Ink symbol = ink(entry->directory && !parent ? p->file_accent : p->file_muted, fill_color, 0);
    screen_fill(&app->view, area, label);
    hit(app, area, "@file", (int)index);
    if (browser->icons) {
        if (area.h > 1)
            centered(app, (Rect){area.x, area.y, area.w, 1}, parent ? "↑" : entry->directory ? "▣" : "▫", symbol);
        centered(app, (Rect){area.x, bottom(area) - 1, area.w, 1}, entry->name, label);
    } else {
        int offset = min(area.w / 2, (int)entry->depth * 2);
        for (int index = 1; index < offset; index += 2)
            draw(app, area.x + index, area.y, 1, "│", ink(p->file_line, fill_color, 0));
        if (tab->focus == FILES && current)
            draw(app, area.x, area.y, 1, "▏", ink(p->file_accent, fill_color, 0));
        if (entry->directory && !parent) {
            button(app, area.x + offset + 1, area.y, 2, entry->expanded ? "⌄" : "›",
                   symbol, "@expand-file", (int)index);
        } else {
            draw(app, area.x + offset + 1, area.y, 2, parent ? "↑" : "▫", symbol);
        }
        ellipsis(app, area.x + offset + 4, area.y, area.w - offset - 4, entry->name, label);
    }
}

static void files_view(App *app)
{
    Rect area = app->files, rows = app->file_rows;
    Palette *p = &app->colors;
    Tab *tab = active(app);
    Browser *browser = &tab->browser;
    if (area.w < 1 || area.h < 1) return;
    screen_fill(&app->view, area, ink(p->file_text, p->file_bg, 0));
    files_view_toolbar(app);
    if (rows.w > 0 && rows.h > 0) {
        int per_row = browser->icons ? max(1, rows.w / 13) : 1;
        int row_height = browser->icons && rows.h > 1 ? 2 : 1;
        int item_width = rows.w / per_row;
        size_t capacity = (size_t)(rows.h / row_height) * (size_t)per_row;
        if (browser->selection < browser->scroll)
            browser->scroll = browser->selection - browser->selection % (size_t)per_row;
        else if (browser->selection >= browser->scroll + capacity)
            browser->scroll = browser->selection - browser->selection % (size_t)per_row
                            + (size_t)per_row - capacity;
        if (!browser->count)
            draw(app, rows.x + 2, rows.y, rows.w - 2, "No matching files", ink(p->file_muted, p->file_bg, 0));
        for (size_t index = browser->scroll; index - browser->scroll < capacity && index < browser->count; ++index) {
            int relative = (int)(index - browser->scroll);
            Rect item = { rows.x + relative % per_row * item_width,
                          rows.y + relative / per_row * row_height, item_width, row_height };
            file_entry(app, item, &browser->entries[index], index);
        }
    }
    if (area.h > 2) {
        char count[40];
        size_t items = browser->count && parent_entry(&browser->entries[0]) ? browser->count - 1 : browser->count;
        snprintf(count, sizeof(count), "%zu %s", items, items == 1 ? "item" : "items");
        Ink footer = ink(p->file_muted, p->file_bg, 0);
        draw(app, area.x + 2, bottom(area) - 1, area.w - 5, count, footer);
        from_right(app, right(area) - 1, area.x + 3, bottom(area) - 1, "↻", footer, "refresh");
    }
    if (right(area) < app->view.cols) {
        const uint32_t color = app->drag == 1 ? p->file_accent : p->file_line;
        Rect divider = {right(area) - 1, area.y, 1, area.h};
        rule(app, divider, L'│', ink(color, p->file_bg, 0));
        hit(app, divider, "@left-divider", 0);
    }
}

static const char *document_mode(const Document *document)
{
    switch (document->view) {
    case SOURCE: return "Source";
    case READING: return "Reading";
    case LIVE_PREVIEW: return "Live Preview";
    }
    return "Live Preview";
}

static size_t next_line(const Document *document, size_t offset)
{
    size_t length = document_line_length(document, offset);
    return offset + length + (offset + length < document->length);
}

static Ink document_glyph(const Tab *tab, Ink style, uint32_t selected, size_t index, bool heading, bool quote)
{
    size_t start = tab->selection_start, end = tab->document.cursor;
    if (start > end) {
        start = end;
        end = tab->selection_start;
    }
    if (tab->selection_active && index >= start && index < end) style.bg = selected;
    if (heading) style.attrs |= INK_BOLD;
    if (quote) style.attrs |= INK_ITALIC;
    return style;
}

static void document_line_draw(App *app, Rect area, int row, size_t start, size_t length,
                               bool cursor_line)
{
    const Tab *tab = active(app);
    const Document *document = &tab->document;
    Palette *p = &app->colors;
    const char *line = document->text + start;
    const char *end = line + length;
    bool markdown = document->view != SOURCE;
    size_t hashes = 0;
    while (hashes < length && hashes < 6 && line[hashes] == '#') ++hashes;
    bool heading = markdown && hashes && hashes < length && line[hashes] == ' ';
    bool quote = markdown && length >= 2 && line[0] == '>' && line[1] == ' ';
    int col = 0;
    static const uint32_t dark_headers[] = {0xe06666, 0x6d9eeb, 0xffe599, 0x93c47d, 0xeeeeee, 0xadadad};
    static const uint32_t light_headers[] = {0xa6313c, 0x305f9d, 0x785518, 0x4b682d, 0x414d55, 0x606b69};
    uint32_t background = cursor_line && tab->focus == DOCUMENT && document->view != READING
        ? (app->light ? 0xf0efe0 : 0x354247) : paper(app);
    uint32_t foreground = heading ? (app->light ? light_headers : dark_headers)[hashes - 1]
        : quote ? p->file_muted : p->file_text;
    uint32_t selection = app->light ? 0xdcdcb8 : 0x4c3e48;
    Ink style = ink(foreground, background, 0);
    screen_fill(&app->view, (Rect){area.x, row, area.w, 1}, style);
    if (!cursor_line && (heading || quote)) line += heading ? hashes + 1 : 2;
    for (; line < end && col < (int)document->left + area.w;) {
        mbstate_t state = {0};
        wchar_t character;
        size_t bytes = mbrtowc(&character, line, (size_t)(end - line), &state);
        if (bytes == (size_t)-1 || bytes == (size_t)-2 || !bytes) {
            bytes = 1;
            character = L'�';
        }
        int columns = character == L'\t' ? 4 - col % 4 : wcwidth(character);
        if (columns < 0) {
            character = L'�';
            columns = 1;
        }
        int visible = col - (int)document->left;
        if (visible >= 0 && visible + columns <= area.w) {
            Ink format = document_glyph(tab, style, selection, (size_t)(line - document->text), heading, quote);
            if (character == L'\t') {
                screen_fill(&app->view, (Rect){area.x + visible, row, columns, 1}, format);
            } else if (columns) {
                wchar_t cell[] = {character, 0};
                screen_cell(&app->view, area.x + visible, row, cell, (unsigned)columns, format);
            } else if (visible > 0) {
                Cell *cell = &app->view.cells[row * app->view.cols + area.x + visible - 1];
                if (cell->width == 0 && visible > 1) --cell;
                size_t index = wcslen(cell->text);
                if (index < sizeof(cell->text) / sizeof(cell->text[0]) - 1) cell->text[index] = character;
            }
        }
        col += columns;
        line += bytes;
    }
}

static void document_view(App *app)
{
    Tab *tab = active(app);
    Document *document = &tab->document;
    Palette *p = &app->colors;
    Rect area = app->main, editor = app->editor_rows;
    if (area.w < 1 || area.h < 1 || !document->text) return;
    uint32_t surface = paper(app);
    screen_fill(&app->view, area, ink(p->file_text, surface, 0));
    Ink base = ink(p->file_muted, p->file_bg, 0);
    screen_fill(&app->view, (Rect){area.x, area.y, area.w, 1}, base);
    int end = from_right(app, right(area) - 1, area.x + 2, area.y, "…", base, "file-menu");
    end = from_right(app, end, area.x + 2, area.y, document_mode(document), base, "choose-view-mode");
    end = from_right(app, end, area.x + 2, area.y, "↻", base, "reload-file");
    char label[PATH_MAX];
    ellipsis(app, area.x + 2, area.y, end - area.x - 3,
         compact_path(document->path, end - area.x - 3, label), base);
    if (area.h >= 6) {
        const char *name = path_leaf(document->path);
        int left = editor.x;
        int right_edge = right(editor);
        if (document->modified)
            right_edge = from_right(app, right_edge, left + 6, area.y + 2, "Save",
                                    ink(p->gold, surface, 0), "save");
        ellipsis(app, left, area.y + 2, right_edge - left - 1, name, ink(p->file_text, surface, INK_BOLD));
    }
    if (editor.w < 1 || editor.h < 1) return;
    hit(app, editor, "@document", 0);
    size_t current_line, current_col;
    document_position(document, &current_line, &current_col);
    if (tab->focus == DOCUMENT) {
        if (current_line < document->top) document->top = current_line;
        if (current_line >= document->top + (size_t)editor.h) document->top = current_line - (size_t)editor.h + 1;
        if (current_col < document->left) document->left = current_col;
        if (current_col >= document->left + (size_t)editor.w) document->left = current_col - (size_t)editor.w + 1;
    }
    size_t line = document_line(document, document->top);
    for (int offset = 0; offset < editor.h; ++offset) {
        size_t logical = document->top + (size_t)offset;
        int row = editor.y + offset;
        bool cursor_line = current_line == logical;
        if (document->view != READING) {
            char number[32];
            snprintf(number, sizeof(number), "%5zu ", logical + 1);
            int width = min(6, area.w / 4);
            draw(app, editor.x - width, row, width, number,
                 ink(cursor_line ? p->file_text : p->file_muted, p->file_bg, 0));
        }
        document_line_draw(app, editor, row, line, document_line_length(document, line), cursor_line);
        if (line == document->length) break;
        size_t next = next_line(document, line);
        if (next == document->length && document->length && document->text[next - 1] != '\n') break;
        line = next;
    }
    if (tab->focus == DOCUMENT && app->overlay == CLOSED && document->view != READING
            && current_line >= document->top && current_line - document->top < (size_t)editor.h
            && current_col >= document->left && current_col - document->left < (size_t)editor.w) {
        app->view.cursor = true;
        app->view.cursor_x = editor.x + (int)(current_col - document->left);
        app->view.cursor_y = editor.y + (int)(current_line - document->top);
    }
}

typedef struct { App *app; Rect area; } ContentDraw;

static void content_line(void *context, int row, int col, const char *text,
                         enum shdi_content_style style)
{
    ContentDraw *paint = context;
    App *app = paint->app;
    Palette *p = &app->colors;
    Rect area = paint->area;
    if (row < 0 || row >= area.h || col < 0 || col >= area.w) return;
    if (((unsigned)style & SHDI_CONTENT_PIXEL) != 0) {
        uint32_t background = (uint32_t)style & UINT32_C(0xffffff);
        screen_cell(&app->view, area.x + col, area.y + row, (wchar_t[]){L' ', 0}, 1,
                    ink(background, background, 0));
        return;
    }
    Ink color = ink(p->text, p->bg, 0);
    switch (style) {
    case SHDI_CONTENT_DIM: color.fg = p->muted; break;
    case SHDI_CONTENT_ACCENT: color.fg = p->accent; break;
    case SHDI_CONTENT_SELECTED: color = ink(p->accent, p->selected, INK_BOLD); break;
    case SHDI_CONTENT_TITLE: color.attrs = INK_BOLD; break;
    case SHDI_CONTENT_ART:
        color = ink(app->view.raster ? (app->light ? 0x8b7656 : 0x786746) : p->gold, p->bg, 0);
        break;
    default: break;
    }
    draw(app, area.x + col, area.y + row, area.w - col, text, color);
}

static void main_view(App *app)
{
    Rect body = app->main;
    Tab *tab = active(app);
    struct shdi_content *content = active_content(app);
    enum shdi_content_view view = shdi_content_active_view(content);
    if (body.w <= 0 || body.h <= 0) return;
    if (tab->document.path && (view == SHDI_CONTENT_WELCOME || view == SHDI_CONTENT_NONE)) {
        document_view(app);
        return;
    }

    Rect area = app->media_rows;
    if (area.y > body.y) {
        Palette *p = &app->colors;
        Ink toolbar = ink(p->faint, p->bg, 0);
        int left = body.x + 2;
        int end = from_right(app, right(body) - 1, left + 6, body.y, "…", toolbar, NULL);
        end = from_right(app, end, left + 6, body.y, "Source", toolbar, NULL);
        end = from_right(app, end, left + 6, body.y, "↻", toolbar, NULL);
        char directory[PATH_MAX];
        ellipsis(app, left, body.y, end - left - 1,
                 compact_path(tab->browser.cwd, end - left - 1, directory), toolbar);
        if (area.y - body.y > 1)
            rule(app, (Rect){body.x, area.y - 1, body.w, 1}, L'─', ink(p->line, p->bg, 0));
    }
    if (area.w < 1 || area.h < 1) return;
    ContentDraw data = {app, area};
    shdi_content_render(content, area.w, area.h, &data, content_line);
    hit(app, area, "@media", 0);
}

static const char *terminal_mode_title(TerminalMode mode)
{
    switch (mode) {
    case SHELL_MODE: return "Terminal";
    case INITIAL_MODE: return "Initial";
    case ETERNAL_MODE: return "Eternal";
    }
    return "Terminal";
}

static void shell_tabs(App *app, Rect area)
{
    Palette *p = &app->colors;
    Tab *tab = active(app);
    Ink plain = ink(p->muted, p->rail, 0);
    int x = area.x + 1;
    int end = right(area) - 2;
    int width = bound((end - x - 4) / max(1, (int)tab->shell_count), 9, 16);
    size_t visible = (size_t)max(1, (end - x - 4) / width);
    size_t first = tab->shell < visible ? 0 : tab->shell + 1 - visible;
    for (size_t index = first; index < tab->shell_count && index - first < visible; ++index) {
        int span = min(width, end - x - 3);
        if (span < 4) break;
        char name[32];
        snprintf(name, sizeof(name), "Terminal %zu", index + 1);
        Ink style = tab->shell == index ? ink(p->accent, p->selected, 0) : plain;
        button(app, x, area.y, span, name, style, "@shell", (int)index);
        button(app, x + span - 1, area.y, 1, "×", style, "@close-shell", (int)index);
        x += span + 1;
    }
    button(app, x, area.y, min(4, end - x), "＋", plain, "new-shell", 0);
}

static void shell_body(App *app, ShdiTerminal *shell)
{
    Tab *tab = active(app);
    Palette *p = &app->colors;
    Rect rect = app->shell_rows;
    if (rect.w <= 0 || rect.h <= 0) return;
    if (!shell) {
        const char *text = tab->mode == ETERNAL_MODE ? "Start a new session" : "Open a terminal";
        button(app, rect.x, rect.y, min(rect.w, screen_width(text) + 2), text,
               ink(p->accent, p->selected, 0), tab->mode == ETERNAL_MODE ? "eternal-start" : "new-shell", 0);
        return;
    }

    shdi_terminal_resize(shell, rect.h, rect.w);
    for (int row = 0; row < rect.h; ++row) {
        for (int column = 0; column < rect.w; ++column) {
            const ShdiTerminalCell *item = shdi_terminal_cell(shell, row, column);
            if (!item->width || (int)item->width > rect.w - column) continue;
            Ink format = ink(item->fg >= 0 ? (uint32_t)item->fg : p->text,
                             item->bg >= 0 ? (uint32_t)item->bg : p->rail,
                             item->attrs & (INK_BOLD | INK_DIM | INK_ITALIC | INK_UNDERLINE | INK_STRIKE));
            if (item->attrs & SHDI_TERMINAL_REVERSE) {
                uint32_t color = format.fg;
                format.fg = format.bg;
                format.bg = color;
            }
            if (item->attrs & SHDI_TERMINAL_HIDDEN) format.fg = format.bg;
            screen_cell(&app->view, rect.x + column, rect.y + row, item->chars, item->width, format);
        }
    }
    int row, col;
    if (tab->focus == TERMINAL && app->overlay == CLOSED && shdi_terminal_cursor(shell, &row, &col)
            && row >= 0 && row < rect.h && col >= 0 && col < rect.w) {
        app->view.cursor = true;
        app->view.cursor_x = rect.x + col;
        app->view.cursor_y = rect.y + row;
    }
}

static void initial_body(App *app)
{
    Rect area = app->shell_rows;
    Palette *p = &app->colors;
    Tab *tab = active(app);
    if (area.h < 1 || area.w < 2) return;
    int y = area.y;
    int width = area.w;
    draw(app, area.x, y, width, "Initial", ink(p->accent, p->rail, INK_BOLD));
    int right_edge = from_right(app, right(area), area.x + 9, y, "Places", ink(p->muted, p->rail, 0), "places");
    from_right(app, right_edge, area.x + 9, y, "Add name", ink(p->muted, p->rail, 0), "add-name");
    const char *output = tab->initial_output;
    for (int row = y + 1; row < bottom(area) - 1 && *output; ++row) {
        const char *next = strchr(output, '\n');
        char line[1024];
        size_t bytes = next ? (size_t)(next - output) : strlen(output);
        size_t length = bytes < sizeof(line) - 1 ? bytes : sizeof(line) - 1;
        memcpy(line, output, length);
        line[length] = 0;
        draw(app, area.x, row, width, line, ink(p->text, p->rail, 0));
        output = next ? next + 1 : output + bytes;
    }

    y = bottom(area) - 1;
    draw(app, area.x, y, min(width, 2), "> ", ink(p->accent, p->rail, INK_BOLD));
    draw(app, area.x + 2, y, width - 2, tab->initial, ink(p->text, p->rail, 0));
    if (tab->focus == TERMINAL && app->overlay == CLOSED) {
        app->view.cursor = true;
        app->view.cursor_x = min(right(area) - 1, area.x + 2 + screen_width(tab->initial));
        app->view.cursor_y = y;
    }
}

static void terminal_view(App *app)
{
    Rect area = app->term;
    if (area.w < 1 || area.h < 1) return;
    Tab *tab = active(app);
    Palette *p = &app->colors;
    Ink plain = ink(p->muted, p->rail, 0);
    screen_fill(&app->view, area, plain);
    if (app->main.h > 0) {
        Rect divider = {area.x, area.y, area.w, 1};
        rule(app, divider, L'─', ink(app->drag == 2 ? p->accent : p->line, p->rail, 0));
        hit(app, divider, "@term-divider", 0);
    }

    int y = area.y + 1;
    int left = area.x + 1;
    if (y >= bottom(area)) return;
    const char *mode = terminal_mode_title(tab->mode);
    int width = min(area.w - 1, screen_width(mode) + 4);
    char label[32];
    snprintf(label, sizeof(label), "%s ▾", mode);
    button(app, left, y, width, label, ink(p->text, p->panel, 0), "terminal-interface", 0);
    left += width + 1;
    int end = from_right(app, right(area) - 1, left, y, "×", plain, "toggle-terminal");
    end = from_right(app, end, left, y, "⛶", plain, "expand-terminal");
    end = from_right(app, end, left, y, "Places", plain, "places");
    end = from_right(app, end, left, y, "Add name", plain, "add-name");
    if (end - left > 17)
        end = from_right(app, end, left + 8, y, "↔ Files", ink(p->faint, p->rail, 0), NULL);
    ShdiTerminal *shell = tab_terminal(tab);
    const char *directory = shell && shdi_terminal_cwd(shell)[0] ? shdi_terminal_cwd(shell) : tab->browser.cwd;
    char path[PATH_MAX];
    ellipsis(app, left, y, end - left, compact_path(directory, end - left, path), plain);

    if (tab->mode == INITIAL_MODE) {
        initial_body(app);
    } else {
        if (tab->mode == SHELL_MODE && app->shell_rows.y - area.y > 2)
            shell_tabs(app, (Rect){area.x, area.y + 2, area.w, 1});
        shell_body(app, shell);
    }
    if (tab->mode == ETERNAL_MODE && area.h > 4) {
        int status_row = bottom(area) - 1;
        int limit = from_right(app, right(area) - 1, area.x + 12, status_row, "Ctrl+? Shortcuts", plain, "shortcut-guide");
        limit = from_right(app, limit, area.x + 7, status_row, "/ Commands", plain, "slash-commands");
        draw(app, area.x + 1, status_row, limit - area.x - 1,
             edition_names[app->edition], ink(p->accent, p->rail, INK_BOLD));
    }
}

static void footer(App *app)
{
    int y = app->view.rows - 1;
    if (y < 0) return;
    Palette *p = &app->colors;
    Tab *tab = active(app);
    uint32_t surface = sidebar(app);
    Ink dim = ink(p->muted, surface, 0);
    int height = footer_height(app);
    screen_fill(&app->view, (Rect){0, y + 1 - height, app->view.cols, height}, dim);
    int end = app->view.cols - 1;
    end = from_right(app, end, 1, y, "logos", ink(p->accent, surface, INK_BOLD), "logos");
    if (tab->document.path) {
        end = from_right(app, end, 1, y, "Auto", dim, "language");
        end = from_right(app, end, 1, y, "UTF-8", dim, NULL);
        size_t row, col;
        document_position(&tab->document, &row, &col);
        char cursor[40];
        snprintf(cursor, sizeof(cursor), "Ln %zu, Col %zu", row + 1, col + 1);
        end = from_right(app, end, 1, y, cursor, dim, "focus-editor");
    } else {
        end = from_right(app, end, 1, y, "Ready", dim, "focus-editor");
    }
    end = from_right(app, end, 1, y, "Need Some Help?", dim, "higher-help");
    end = from_right(app, end, 1, y, "Seed funding", ink(p->faint, surface, 0), "seed-funding");
    if (end > 14) {
        end -= 13;
        draw(app, end + 1, y, 11, "YHWH merch!", dim);
        hit(app, (Rect){end + 1, y, 4, 1}, "merch-fourthwall", 0);
        hit(app, (Rect){end + 6, y, 6, 1}, "merch-shopify", 0);
    }
    int start = app->recording ? 4 : 1;
    const char *label = shdi_content_footer(tab->content);
    if (app->notice[0] && (app->snapshot || app->notice_until > milliseconds()))
        draw(app, start, y, end - start - 1, app->notice, ink(p->gold, surface, 0));
    else {
        int width = draw(app, start, y, end - start - 1, label, dim);
        hit(app, (Rect){start, y, width, 1}, "edit-footer", 0);
    }
}

static uint32_t toned(uint32_t rgb)
{
    return ((rgb & UINT32_C(0xfefefe)) >> 1) + ((rgb & UINT32_C(0xfcfcfc)) >> 2);
}

static void dim_workspace(App *app)
{
    for (int index = 0; index < app->view.rows * app->view.cols; ++index) {
        Cell *cell = &app->view.cells[index];
        cell->ink.bg = toned(cell->ink.bg);
        cell->ink.fg = toned(cell->ink.fg);
    }
}

static void dialog_border(App *app, Rect area)
{
    Palette *p = &app->colors;
    Ink border = ink(p->line, p->panel, 0);
    rule(app, (Rect){area.x + 1, area.y, area.w - 2, 1}, L'─', border);
    rule(app, (Rect){area.x + 1, bottom(area) - 1, area.w - 2, 1}, L'─', border);
    rule(app, (Rect){area.x, area.y + 1, 1, area.h - 2}, L'│', border);
    rule(app, (Rect){right(area) - 1, area.y + 1, 1, area.h - 2}, L'│', border);
    screen_cell(&app->view, area.x, area.y, (wchar_t[]){L'╭', 0}, 1, border);
    screen_cell(&app->view, right(area) - 1, area.y, (wchar_t[]){L'╮', 0}, 1, border);
    screen_cell(&app->view, area.x, bottom(area) - 1, (wchar_t[]){L'╰', 0}, 1, border);
    screen_cell(&app->view, right(area) - 1, bottom(area) - 1, (wchar_t[]){L'╯', 0}, 1, border);
}

static void dialog_entry(App *app, Rect area, bool search)
{
    Palette *p = &app->colors;
    bool empty = !app->entry[0];
    const char *text = empty && search ? "Search…" : app->entry;
    size_t length = app->entry_at < strlen(text) ? app->entry_at : strlen(text);
    size_t cursor_column = document_width(text, length);
    size_t capacity = (size_t)max(0, area.w - 2);
    size_t skip = cursor_column > capacity ? document_offset(text, length, cursor_column - capacity) : 0;
    text += skip;
    Ink style = ink(empty && search ? p->muted : p->text, p->bg, 0);
    screen_fill(&app->view, area, style);
    draw(app, area.x + 1, area.y, area.w - 2, text, style);
    if (app->overlay != PROMPT && app->overlay != PALETTE && app->overlay != HOTKEYS) return;
    app->view.cursor = true;
    app->view.cursor_x = min(right(area) - 1, area.x + 1 + (int)document_width(text, length - skip));
    app->view.cursor_y = area.y;
}

static size_t message_span(const char *message, int width)
{
    const char *next = strchr(message, '\n');
    size_t length = next ? (size_t)(next - message) : strlen(message);
    if (document_width(message, length) <= (size_t)width) return length;
    size_t fit = document_offset(message, length, (size_t)width);
    for (size_t split = fit; split > fit / 2; --split)
        if (message[split] == ' ') return split;
    return fit ? fit : 1;
}

static const char *next_message(const char *message, size_t span)
{
    message += span;
    return *message == ' ' || *message == '\n' ? message + 1 : message;
}

static void message_lines(App *app, Rect area, const char *message)
{
    Palette *p = &app->colors;
    Ink style = ink(p->text, p->panel, 0);
    if (area.w <= 0 || area.h <= 0) return;
    if (app->overlay == MESSAGE && app->dialog_scroll) {
        size_t count = 0;
        for (const char *line = message; *line; line = next_message(line, message_span(line, area.w)))
            ++count;
        size_t last_page = count > (size_t)area.h ? count - (size_t)area.h : 0;
        if (app->dialog_scroll > last_page) app->dialog_scroll = last_page;
        for (size_t line = 0; line < app->dialog_scroll; ++line)
            message = next_message(message, message_span(message, area.w));
    }
    for (int y = area.y; y < bottom(area) && *message; ++y) {
        char line[2048];
        size_t span = message_span(message, area.w);
        size_t take = span < sizeof(line) - 1 ? span : sizeof(line) - 1;
        memcpy(line, message, take);
        line[take] = 0;
        draw(app, area.x, y, area.w, line, style);
        message = next_message(message, span);
    }
}

static void dialog_results(App *app, Rect area)
{
    Palette *p = &app->colors;
    size_t first = app->dialog_scroll;
    if (app->dialog_at < first) first = app->dialog_at;
    if (area.h > 0 && app->dialog_at >= first + (size_t)area.h)
        first = app->dialog_at - (size_t)area.h + 1;
    app->dialog_scroll = first;
    for (int offset = 0; offset < area.h; ++offset) {
        size_t index = first + (size_t)offset;
        int y = area.y + offset;
        const struct ShdiBinding *binding = NULL;
        const Action *action = NULL;
        if (app->overlay == HOTKEYS) binding = filtered_binding(app, index);
        else action = filtered_choice(app, index);
        if (!binding && !action) break;
        const Ink style = index == app->dialog_at ? ink(p->accent, p->selected, INK_BOLD)
                                                   : ink(p->text, p->panel, 0);
        Rect row = {area.x, y, area.w, 1};
        screen_fill(&app->view, row, style);
        if (binding) {
            int combo = min(22, area.w / 3);
            draw(app, area.x + 1, y, combo - 1, binding->combo, style);
            const char *name = binding->executable ? binding->executable : binding->action;
            draw(app, area.x + combo, y, area.w - combo, name ? name : "Disabled", style);
        } else {
            draw(app, area.x + 1, y, area.w - 2, action->label, style);
        }
        hit(app, row, "@choice", (int)index);
    }
}

static void overlay(App *app)
{
    if (app->overlay == CLOSED || app->view.cols < 8 || app->view.rows < 5) return;
    Palette *p = &app->colors;
    int max_width = app->overlay == HOTKEYS ? 100 : 72;
    int width = min(app->view.cols - 2, max_width);
    int height = min(app->view.rows - 2, app->overlay == PROMPT ? 8 : 22);
    if (app->overlay == CHOICE || app->overlay == SETTINGS)
        height = min(height, max(7, (int)app->choice_count + 5));
    if (app->overlay == CONFIRM) height = min(height, 10);
    Rect panel = {(app->view.cols - width) / 2, (app->view.rows - height) / 2, width, height};
    app->hit_count = 0;
    app->view.cursor = false;
    dim_workspace(app);
    screen_fill(&app->view, panel, ink(p->text, p->panel, 0));
    dialog_border(app, panel);
    int x = panel.x + 2;
    int y = panel.y + 1;
    int usable = panel.w - 4;
    int limit = bottom(panel) - 1;
    const char *title = app->dialog_title;
    if (!title) {
        switch (app->overlay) {
        case PALETTE: title = "Commands"; break;
        case HOTKEYS: title = "Hotkeys"; break;
        case SETTINGS: title = "Settings"; break;
        default: title = "YHWH"; break;
        }
    }
    draw(app, x, y, usable - 3, title, ink(p->text, p->panel, INK_BOLD));
    button(app, right(panel) - 4, y, 3, "×", ink(p->muted, p->panel, 0), "@dismiss", 0);
    y += 2;
    if (y >= limit) return;
    if (app->overlay == PALETTE || app->overlay == HOTKEYS || app->overlay == PROMPT) {
        dialog_entry(app, (Rect){x, y, usable, 1}, app->overlay != PROMPT);
        y += 2;
    }
    if (y >= limit) return;
    if (app->overlay == MESSAGE) {
        message_lines(app, (Rect){x, y, usable, limit - y - 1}, app->payload);
        button(app, right(panel) - 10, limit - 1, 8, "Close",
               ink(p->accent, p->selected, 0), "@dismiss", 0);
    } else if (app->overlay == PROMPT || app->overlay == CONFIRM) {
        if (app->overlay == CONFIRM)
            message_lines(app, (Rect){x, y, usable, limit - y - 1}, app->payload);
        int end = right(panel) - 2;
        end = from_right(app, end, x, limit - 1, "Cancel", ink(p->muted, p->panel, 0), "@dismiss");
        from_right(app, end, x, limit - 1, "Confirm", ink(p->accent, p->selected, 0), "@submit");
    } else {
        dialog_results(app, (Rect){x, y, usable, limit - y});
    }
}

void app_draw(App *app)
{
    app_layout(app);
    app->colors = theme_palette(app->light);
    app->view.cursor = false;
    app->hit_count = 0;
    Palette *p = &app->colors;
    screen_fill(&app->view, (Rect){0, 0, app->view.cols, app->view.rows}, ink(p->text, p->bg, 0));
    if (!shdi_content_fullscreen(active_content(app))) {
        title(app);
        tabs(app);
        ribbon(app);
        files_view(app);
        footer(app);
    }
    main_view(app);
    terminal_view(app);
    overlay(app);
    if (app->recording && app->view.cols > 2 && app->view.rows > 0) {
        int row = app->view.rows - 1;
        uint32_t background = app->view.cells[row * app->view.cols + 2].ink.bg;
        draw(app, 2, row, 1, "●", ink(0xf32c3e, background, INK_BOLD));
    }
}
