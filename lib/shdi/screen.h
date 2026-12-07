#ifndef SHDI_SCREEN_H
#define SHDI_SCREEN_H

#include <stdbool.h>
#include <stdint.h>
#include <wchar.h>

typedef struct { int x, y, w, h; } Rect;

typedef struct {
    uint32_t fg, bg;
    unsigned attrs;
} Ink;

enum { INK_BOLD = 1, INK_DIM = 2, INK_ITALIC = 4, INK_UNDERLINE = 8,
       INK_STRIKE = 128, INK_BACKDROP = 256 };

typedef struct {
    Ink ink;
    wchar_t text[5];
    unsigned width;
} Cell;

typedef struct {
    int cols, rows, cursor_x, cursor_y;
    bool cursor, redraw, linux_colors, raster, navigation_grid;
    uint32_t console_palette[16];
    Cell *cells, *last;
} Screen;

bool screen_size(Screen *, int, int);
void screen_free(Screen *);
void screen_fill(Screen *, Rect, Ink);
void screen_cell(Screen *, int, int, const wchar_t *, unsigned, Ink);
int screen_text(Screen *, int, int, int, const char *, Ink);
int screen_width(const char *);
int shdi_console_number(int fd);
void screen_console_palette(Screen *, int fd);
void screen_present(Screen *);
void screen_dump(const Screen *);
bool inside(Rect, int, int);

#endif
