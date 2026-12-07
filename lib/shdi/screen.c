#define _XOPEN_SOURCE 700
#include "screen.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

#ifdef __linux__
#include <linux/kd.h>
#include <linux/major.h>
#include <sys/ioctl.h>
#include <sys/stat.h>
#include <sys/sysmacros.h>
#endif

int shdi_console_number(int fd)
{
#ifdef __linux__
    struct stat device;
    int mode;
    if (fstat(fd, &device) == 0 && S_ISCHR(device.st_mode) && ioctl(fd, KDGETMODE, &mode) == 0) {
        dev_t number = device.st_rdev;
        unsigned primary;
        /* Resolve /dev/tty when a command reopens its controlling terminal. */
        if (ioctl(fd, TIOCGDEV, &primary) == 0)
            number = primary;
        if (major(number) == TTY_MAJOR && minor(number) > 0 && minor(number) < 64)
            return (int)minor(number);
    }
#else
    (void)fd;
#endif
    return 0;
}

static const uint32_t default_console_palette[16] = {
    0x000000, 0xaa0000, 0x00aa00, 0xaa5500, 0x0000aa, 0xaa00aa, 0x00aaaa, 0xaaaaaa,
    0x555555, 0xff5555, 0x55ff55, 0xffff55, 0x5555ff, 0xff55ff, 0x55ffff, 0xffffff,
};

void screen_console_palette(Screen *screen, int fd)
{
    memcpy(screen->console_palette, default_console_palette, sizeof screen->console_palette);
#ifdef __linux__
    unsigned char colors[16 * 3];
    if (ioctl(fd, GIO_CMAP, colors) == 0)
        for (unsigned i = 0; i < 16; i++)
            screen->console_palette[i] = (uint32_t)colors[3 * i] << 16 |
                (uint32_t)colors[3 * i + 1] << 8 | colors[3 * i + 2];
#else
    (void)fd;
#endif
}

bool inside(Rect area, int x, int y)
{
    return x >= area.x && x < area.x + area.w && y >= area.y && y < area.y + area.h;
}

bool screen_size(Screen *screen, int cols, int rows)
{
    if (cols < 1 || rows < 1 || cols > 512 || rows > 256)
        return false;
    if (cols == screen->cols && rows == screen->rows)
        return true;
    Cell *cells = calloc((size_t)cols * rows, sizeof *cells);
    Cell *last = calloc((size_t)cols * rows, sizeof *last);
    if (!cells || !last) {
        free(cells);
        free(last);
        return false;
    }
    free(screen->cells);
    free(screen->last);
    screen->cells = cells;
    screen->last = last;
    screen->cols = cols;
    screen->rows = rows;
    screen->redraw = true;
    return true;
}

void screen_free(Screen *screen)
{
    free(screen->cells);
    free(screen->last);
}

void screen_fill(Screen *screen, Rect rect, Ink ink)
{
    int right = rect.x + rect.w < screen->cols ? rect.x + rect.w : screen->cols;
    int bottom = rect.y + rect.h < screen->rows ? rect.y + rect.h : screen->rows;
    Cell blank = { .ink = ink, .text = {L' '}, .width = 1 };
    for (int y = rect.y < 0 ? 0 : rect.y; y < bottom; y++)
        for (int x = rect.x < 0 ? 0 : rect.x; x < right; x++)
            screen->cells[y * screen->cols + x] = blank;
}

void screen_cell(Screen *screen, int x, int y, const wchar_t *text, unsigned width, Ink ink)
{
    if (!inside((Rect){ 0, 0, screen->cols, screen->rows }, x, y) || !width ||
        width > (unsigned)(screen->cols - x))
        return;
    Cell *cell = screen->cells + y * screen->cols + x;
    *cell = (Cell){ .ink = ink, .width = width };
    for (unsigned i = 0; i < 4 && text[i]; i++)
        cell->text[i] = text[i];
    if (width == 2)
        cell[1] = (Cell){ .ink = ink };
}

static wchar_t read_char(const char **input, mbstate_t *state)
{
    wchar_t value;
    size_t n = mbrtowc(&value, *input, MB_CUR_MAX, state);
    if (n == (size_t)-1 || n == (size_t)-2) {
        memset(state, 0, sizeof *state);
        (*input)++;
        return L'�';
    }
    if (n)
        *input += n;
    return value;
}

int screen_text(Screen *screen, int x, int y, int width, const char *text, Ink ink)
{
    int start = x;
    mbstate_t state = {0};
    Cell *previous = NULL;
    while (*text && x - start < width) {
        wchar_t value = read_char(&text, &state);
        int columns = wcwidth(value);
        if (columns < 0) {
            value = L'�';
            columns = 1;
        }
        if (columns == 0) {
            if (previous) {
                size_t n = wcslen(previous->text);
                if (n < 4)
                    previous->text[n] = value;
            }
            continue;
        }
        if (x - start + columns > width)
            break;
        if (inside((Rect){ 0, 0, screen->cols, screen->rows }, x, y) && x + columns <= screen->cols) {
            screen_cell(screen, x, y, (wchar_t[]){value, 0}, (unsigned)columns, ink);
            previous = &screen->cells[y * screen->cols + x];
        }
        x += columns;
    }
    return x - start;
}

int screen_width(const char *text)
{
    int width = 0;
    mbstate_t state = {0};
    while (*text) {
        int columns = wcwidth(read_char(&text, &state));
        width += columns < 0 ? 1 : columns;
    }
    return width;
}

static unsigned basic_color(const uint32_t *palette, uint32_t rgb, unsigned start, unsigned count, int skip)
{
    int best = 3 * 255 * 255 + 1;
    unsigned nearest = start;
    for (unsigned i = start; i < count; i++) {
        if ((int)i == skip) continue;
        int red = (int)(rgb >> 16 & 255) - (int)(palette[i] >> 16 & 255);
        int green = (int)(rgb >> 8 & 255) - (int)(palette[i] >> 8 & 255);
        int blue = (int)(rgb & 255) - (int)(palette[i] & 255);
        int distance = red * red + green * green + blue * blue;
        if (distance < best) {
            best = distance;
            nearest = i;
        }
    }
    return nearest;
}

static bool same_ink(Ink a, Ink b)
{
    return a.fg == b.fg && a.bg == b.bg && a.attrs == b.attrs;
}

static void emit_ink(const Screen *screen, Ink ink)
{
    printf("\033[0%s%s%s%s%s", ink.attrs & INK_BOLD ? ";1" : "", ink.attrs & INK_DIM ? ";2" : "",
           ink.attrs & INK_ITALIC ? ";3" : "", ink.attrs & INK_UNDERLINE ? ";4" : "",
           ink.attrs & INK_STRIKE ? ";9" : "");
    if (screen->linux_colors) {
        unsigned bg = basic_color(screen->console_palette, ink.bg, 0, 8, -1);
        unsigned start = ink.attrs & INK_BOLD ? 8 : 0;
        unsigned fg = basic_color(screen->console_palette, ink.fg, start, 16,
                                  ink.fg == ink.bg ? -1 : (int)bg);
        printf(";%u;%um", fg < 8 ? 30 + fg : 90 + fg - 8, 40 + bg);
    } else {
        printf(";38;2;%u;%u;%u;48;2;%u;%u;%um", ink.fg >> 16 & 255, ink.fg >> 8 & 255, ink.fg & 255,
               ink.bg >> 16 & 255, ink.bg >> 8 & 255, ink.bg & 255);
    }
}

static void emit_cell(const Cell *cell)
{
    if (!cell->text[0]) {
        putchar(' ');
        return;
    }
    mbstate_t state = {0};
    for (unsigned i = 0; i < 4 && cell->text[i]; i++) {
        char bytes[MB_CUR_MAX];
        size_t n = wcrtomb(bytes, cell->text[i], &state);
        if (n == (size_t)-1) {
            putchar('?');
            break;
        }
        fwrite(bytes, 1, n, stdout);
    }
}

void screen_present(Screen *screen)
{
    Ink active = {0};
    bool style_set = false, position_set = false;
    int next_x = 0, next_y = 0;
    fputs("\033[?25l", stdout);
    for (int y = 0; y < screen->rows; y++) {
        for (int x = 0; x < screen->cols; x++) {
            const Cell *cell = &screen->cells[y * screen->cols + x];
            const Cell *last = &screen->last[y * screen->cols + x];
            if (!cell->width || (!screen->redraw && cell->width == last->width &&
                same_ink(cell->ink, last->ink) && wcscmp(cell->text, last->text) == 0))
                continue;
            if (!position_set || x != next_x || y != next_y) {
                printf("\033[%d;%dH", y + 1, x + 1);
                position_set = true;
            }
            if (!style_set || !same_ink(active, cell->ink)) {
                emit_ink(screen, cell->ink);
                active = cell->ink;
                style_set = true;
            }
            emit_cell(cell);
            next_x = x + (int)cell->width;
            next_y = y;
        }
    }
    if (screen->cursor)
        printf("\033[%d;%dH\033[?25h", screen->cursor_y + 1, screen->cursor_x + 1);
    fflush(stdout);
    memcpy(screen->last, screen->cells, (size_t)screen->rows * screen->cols * sizeof *screen->cells);
    screen->redraw = false;
}

void screen_dump(const Screen *screen)
{
    for (int y = 0; y < screen->rows; y++) {
        for (int x = 0; x < screen->cols; x++) {
            const Cell *cell = &screen->cells[y * screen->cols + x];
            if (cell->width)
                emit_cell(cell);
        }
        putchar('\n');
    }
}
