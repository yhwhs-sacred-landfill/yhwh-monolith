#define _XOPEN_SOURCE 700

#include "raster.h"

#include <errno.h>
#include <stdlib.h>

#ifdef SHDI_HAVE_FREETYPE

#include <ft2build.h>
#include FT_FREETYPE_H
#include FT_SYNTHESIS_H

#include <limits.h>
#include <string.h>
#include <unistd.h>

#if defined(SHDI_HAVE_KMS) && defined(__linux__)
#define USE_KMS
#include "../shaddai/shaddai/drm_uapi.h"
#include <fcntl.h>
#include <glob.h>
#include <linux/kd.h>
#include <linux/vt.h>
#include <signal.h>

struct scanout;
struct scanout *shaddai_kms_open(const char *, uint32_t *, uint32_t *);
int shaddai_kms_present(struct scanout *, const uint8_t *, const struct drm_clip_rect *, size_t);
void shaddai_kms_close(struct scanout *);
#endif

enum { FACE_LIMIT = 20, GLYPH_CACHE = 512, PIXEL_LIMIT = 8192 };

typedef struct {
    wchar_t code;
    unsigned style;
    int width, rows, left, top, advance;
    unsigned char *alpha;
    bool loaded;
} Glyph;

struct ShdiRaster {
    FT_Library library;
    FT_Face faces[FACE_LIMIT];
    unsigned face_count;
    Glyph glyphs[GLYPH_CACHE];
    uint32_t *image;
    Cell *last;
    int font_size;
    int width, height, padding_x, padding_y;
    int cell_width, cell_height, ascent;
    int cols, rows, cursor_x, cursor_y;
    bool cursor, redraw;
#ifdef USE_KMS
    struct scanout *scanout;
    char *card;
    struct vt_mode previous_vt;
    struct sigaction previous_release, previous_acquire;
    int tty, tty_number, events[2];
    bool owns_vt, handlers;
#endif
};

static bool add_font(ShdiRaster *raster, const char *font)
{
    FT_Face face;
    if (raster->face_count == FACE_LIMIT || !font || !*font ||
        FT_New_Face(raster->library, font, 0, &face))
        return false;
    if (!FT_IS_SCALABLE(face) || FT_Set_Pixel_Sizes(face, 0, (unsigned)raster->font_size)) {
        FT_Done_Face(face);
        return false;
    }
    raster->faces[raster->face_count++] = face;
    return true;
}

static bool add_bundled_font(ShdiRaster *raster, const char *relative)
{
    const char *root = getenv("YHWH_RUNTIME_ROOT");
    if (!root || !*root)
        root = getenv("YHWH_HOME");
    if (!root || !*root)
        return false;
    size_t n = strlen(root) + strlen(relative) + 1;
    char *filename = malloc(n);
    if (!filename)
        return false;
    snprintf(filename, n, "%s%s", root, relative);
    bool okay = add_font(raster, filename);
    free(filename);
    return okay;
}

static void host_fonts(ShdiRaster *raster)
{
    static const char *const fallbacks[] = {
        "/run/current-system/sw/share/fonts/truetype/NotoSansMono[wdth,wght].ttf",
        "/run/current-system/sw/share/fonts/truetype/DejaVuSansMono.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf",
        "/usr/share/fonts/TTF/DejaVuSansMono.ttf",
        "/System/Library/Fonts/Menlo.ttc",
    };
    for (size_t i = 0; !raster->face_count && i < sizeof fallbacks / sizeof fallbacks[0]; i++)
        add_font(raster, fallbacks[i]);
    if (!raster->face_count)
        add_bundled_font(raster, "/share/yhwh/fonts/mono-for-yhwh.woff2");
    if (!raster->face_count) {
        FILE *matches = popen("fc-match -f '%{file}\\n' monospace 2>/dev/null", "r");
        if (matches) {
            char *filename = NULL;
            size_t capacity = 0;
            if (getline(&filename, &capacity, matches) >= 0) {
                filename[strcspn(filename, "\r\n")] = '\0';
                add_font(raster, filename);
            }
            free(filename);
            pclose(matches);
        }
    }
    /* Prefer known local assets so a recording never has to rescan system fonts. */
    add_bundled_font(raster, "/share/yhwh/assets/Phoenician.ttf");
    add_bundled_font(raster, "/share/yhwh/fonts/yhwh-han.woff2");
    add_bundled_font(raster, "/share/yhwh/fonts/hebrew-david.ttf");
    add_bundled_font(raster, "/share/yhwh/fonts/noto-sans-cuneiform-regular.ttf");
    add_bundled_font(raster, "/share/yhwh/fonts/arabic-amiri-regular.ttf");
    add_font(raster, "/run/current-system/sw/share/fonts/truetype/NotoSansSymbols[wght].ttf");
    add_font(raster, "/run/current-system/sw/share/fonts/truetype/NotoSansSymbols2-Regular.ttf");
    add_font(raster, "/run/current-system/sw/share/fonts/truetype/DejaVuSans.ttf");
    add_font(raster, "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf");
}

static int ceil_px(FT_Pos value)
{
    return (int)((value + 63) / 64);
}

static ShdiRaster *raster_new(const char *font, int pixels)
{
    if (!pixels)
        pixels = 16;
    if (pixels < 6 || pixels > 128) {
        errno = EINVAL;
        return NULL;
    }
    ShdiRaster *raster = calloc(1, sizeof *raster);
    if (!raster)
        return NULL;
#ifdef USE_KMS
    raster->tty = -1;
    raster->events[0] = raster->events[1] = -1;
#endif
    raster->font_size = pixels;
    if (FT_Init_FreeType(&raster->library)) {
        free(raster);
        errno = EIO;
        return NULL;
    }
    if (font && *font && !add_font(raster, font)) {
        shdi_raster_close(raster);
        errno = ENOENT;
        return NULL;
    }
    host_fonts(raster);
    if (!raster->face_count) {
        shdi_raster_close(raster);
        errno = ENOENT;
        return NULL;
    }
    FT_Face primary = raster->faces[0];
    const FT_Size_Metrics *metrics = &primary->size->metrics;
    raster->cell_width = ceil_px(metrics->max_advance);
    if (FT_Load_Char(primary, 'M', FT_LOAD_DEFAULT) == 0)
        raster->cell_width = ceil_px(primary->glyph->advance.x);
    int ascent = ceil_px(metrics->ascender);
    int descent = ceil_px(-metrics->descender);
    raster->cell_height = ceil_px(metrics->height);
    if (raster->cell_height < ascent + descent)
        raster->cell_height = ascent + descent;
    raster->ascent = ascent + (raster->cell_height - ascent - descent) / 2;
    if (raster->cell_width < 1 || raster->cell_height < 1) {
        shdi_raster_close(raster);
        errno = EINVAL;
        return NULL;
    }
    return raster;
}

static bool raster_buffer(ShdiRaster *raster, int width, int height, int cols, int rows)
{
    if (width < 1 || height < 1 || width > PIXEL_LIMIT || height > PIXEL_LIMIT
        || cols < 1 || rows < 1 || cols > 512 || rows > 256) {
        errno = EINVAL;
        return false;
    }
    raster->width = width;
    raster->height = height;
    raster->cols = cols;
    raster->rows = rows;
    raster->padding_x = (width - cols * raster->cell_width) / 2;
    raster->padding_y = (height - rows * raster->cell_height) / 2;
    raster->image = calloc((size_t)width * height, sizeof *raster->image);
    raster->last = calloc((size_t)cols * rows, sizeof *raster->last);
    raster->redraw = true;
    return raster->image && raster->last;
}

ShdiRaster *shdi_raster_snapshot(const char *font, int pixels, int cols, int rows)
{
    if (cols < 1 || cols > 512 || rows < 1 || rows > 256) {
        errno = EINVAL;
        return NULL;
    }
    ShdiRaster *raster = raster_new(font, pixels);
    if (raster && !raster_buffer(raster, cols * raster->cell_width,
                                rows * raster->cell_height, cols, rows)) {
        int error = errno;
        shdi_raster_close(raster);
        errno = error;
        return NULL;
    }
    return raster;
}

#ifdef USE_KMS
static volatile sig_atomic_t console_signal_fd = -1;

static void console_signal(int signal)
{
    int error = errno;
    const char event = signal == SIGUSR1 ? 'r' : 'a';
    int fd = console_signal_fd;
    if (fd >= 0) {
        ssize_t queued = write(fd, &event, 1);
        (void)queued;
    }
    errno = error;
}

static bool active_console(int fd, int tty_number)
{
    struct vt_stat vt;
    return ioctl(fd, VT_GETSTATE, &vt) == 0 && vt.v_active == tty_number;
}

static bool open_console(ShdiRaster *raster)
{
    const char *tty = ttyname(STDIN_FILENO);
    int number;
    char extra;
    if (!tty || sscanf(tty, "/dev/tty%d%c", &number, &extra) != 1 || number < 1) {
        errno = ENOTTY;
        return false;
    }
    raster->tty = open(tty, O_RDWR | O_NOCTTY | O_CLOEXEC);
    if (raster->tty < 0)
        return false;
    raster->tty_number = number;
    if (!active_console(raster->tty, number) || tcgetpgrp(raster->tty) != getpgrp()) {
        errno = EBUSY;
        return false;
    }
    int tty_mode;
    if (ioctl(raster->tty, KDGETMODE, &tty_mode) < 0
        || ioctl(raster->tty, VT_GETMODE, &raster->previous_vt) < 0)
        return false;
    if (tty_mode != KD_TEXT || raster->previous_vt.mode != VT_AUTO || console_signal_fd >= 0) {
        errno = EBUSY;
        return false;
    }
    return true;
}

static bool track_console(ShdiRaster *raster)
{
    if (pipe(raster->events) < 0)
        return false;
    for (int i = 0; i < 2; i++)
        if (fcntl(raster->events[i], F_SETFD, FD_CLOEXEC) < 0
            || fcntl(raster->events[i], F_SETFL, O_NONBLOCK) < 0)
            return false;
    struct sigaction action = { .sa_handler = console_signal };
    sigemptyset(&action.sa_mask);
    if (sigaction(SIGUSR1, &action, &raster->previous_release) < 0)
        return false;
    if (sigaction(SIGUSR2, &action, &raster->previous_acquire) < 0) {
        int error = errno;
        sigaction(SIGUSR1, &raster->previous_release, NULL);
        errno = error;
        return false;
    }
    raster->handlers = true;
    console_signal_fd = raster->events[1];
    struct vt_mode mode = { .mode = VT_PROCESS, .relsig = SIGUSR1, .acqsig = SIGUSR2 };
    if (ioctl(raster->tty, VT_SETMODE, &mode) < 0)
        return false;
    raster->owns_vt = true;
    if (!active_console(raster->tty, raster->tty_number)) {
        errno = EBUSY;
        return false;
    }
    return true;
}

static struct scanout *open_card(const char *card, uint32_t *width, uint32_t *height)
{
    if (card && *card)
        return shaddai_kms_open(card, width, height);
    glob_t cards;
    if (glob("/dev/dri/card[0-9]*", 0, NULL, &cards)) {
        errno = ENODEV;
        return NULL;
    }
    struct scanout *scanout = NULL;
    int error = ENODEV;
    for (size_t i = 0; i < cards.gl_pathc && !scanout; i++) {
        scanout = shaddai_kms_open(cards.gl_pathv[i], width, height);
        if (!scanout && errno != ENODEV)
            error = errno;
    }
    globfree(&cards);
    if (!scanout)
        errno = error;
    return scanout;
}
#endif

ShdiRaster *shdi_raster_drm(const char *card, const char *font, int pixels)
{
#ifdef USE_KMS
    if (!isatty(STDIN_FILENO)) {
        errno = ENOTTY;
        return NULL;
    }
    ShdiRaster *raster = raster_new(font, pixels);
    if (!raster)
        return NULL;
    uint32_t width, height;
    if (card && *card)
        raster->card = strdup(card);
    if ((card && *card && !raster->card)
        || !open_console(raster) || !(raster->scanout = open_card(card, &width, &height))
        || !raster_buffer(raster, (int)width, (int)height, (int)width / raster->cell_width,
                          (int)height / raster->cell_height)
        || !track_console(raster)) {
        int error = errno;
        shdi_raster_close(raster);
        errno = error;
        return NULL;
    }
    return raster;
#else
    (void)card;
    (void)font;
    (void)pixels;
    errno = ENOSYS;
    return NULL;
#endif
}

void shdi_raster_size(const ShdiRaster *raster, int *cols, int *rows)
{
    *cols = raster->cols;
    *rows = raster->rows;
}

int shdi_raster_event_fd(const ShdiRaster *raster)
{
#ifdef USE_KMS
    if (raster)
        return raster->events[0];
#else
    (void)raster;
#endif
    return -1;
}

bool shdi_raster_service(ShdiRaster *raster)
{
#ifdef USE_KMS
    if (raster && raster->owns_vt) {
        unsigned char requests[16];
        ssize_t count;
        while ((count = read(raster->events[0], requests, sizeof requests)) > 0) {
            for (ssize_t i = 0; i < count; i++) {
                if (requests[i] == 'r') {
                    if (raster->scanout) {
                        shaddai_kms_close(raster->scanout);
                        raster->scanout = NULL;
                    }
                    if (ioctl(raster->tty, VT_RELDISP, 1) < 0)
                        return false;
                } else {
                    if (ioctl(raster->tty, VT_RELDISP, VT_ACKACQ) < 0)
                        return false;
                    if (!raster->scanout) {
                        uint32_t width, height;
                        raster->scanout = open_card(raster->card, &width, &height);
                        if (!raster->scanout)
                            return false;
                        if (width != (uint32_t)raster->width || height != (uint32_t)raster->height) {
                            errno = EINVAL;
                            return false;
                        }
                    }
                    raster->redraw = true;
                }
            }
        }
        if (count < 0 && errno != EAGAIN && errno != EINTR)
            return false;
    }
#else
    (void)raster;
#endif
    return true;
}

void shdi_raster_close(ShdiRaster *raster)
{
    if (!raster)
        return;
#ifdef USE_KMS
    if (raster->scanout)
        shaddai_kms_close(raster->scanout);
    if (raster->owns_vt)
        ioctl(raster->tty, VT_SETMODE, &raster->previous_vt);
    if (raster->handlers) {
        console_signal_fd = -1;
        sigaction(SIGUSR1, &raster->previous_release, NULL);
        sigaction(SIGUSR2, &raster->previous_acquire, NULL);
    }
    for (int i = 0; i < 2; i++)
        if (raster->events[i] >= 0)
            close(raster->events[i]);
    if (raster->tty >= 0)
        close(raster->tty);
    free(raster->card);
#endif
    for (size_t i = 0; i < GLYPH_CACHE; i++)
        free(raster->glyphs[i].alpha);
    for (unsigned i = 0; i < raster->face_count; i++)
        FT_Done_Face(raster->faces[i]);
    FT_Done_FreeType(raster->library);
    free(raster->last);
    free(raster->image);
    free(raster);
}

static FT_GlyphSlot load_glyph(ShdiRaster *raster, wchar_t code, unsigned style)
{
    for (unsigned i = 0; i < raster->face_count; i++) {
        FT_Face face = raster->faces[i];
        FT_UInt index = FT_Get_Char_Index(face, (FT_ULong)code);
        if (!index || FT_Load_Glyph(face, index, FT_LOAD_DEFAULT | FT_LOAD_NO_BITMAP))
            continue;
        if (style & INK_BOLD)
            FT_GlyphSlot_Embolden(face->glyph);
        if (style & INK_ITALIC)
            FT_GlyphSlot_Oblique(face->glyph);
        if (!FT_Render_Glyph(face->glyph, FT_RENDER_MODE_NORMAL))
            return face->glyph;
    }
    return NULL;
}

static const Glyph *cached_glyph(ShdiRaster *raster, wchar_t code, unsigned style)
{
    style &= INK_BOLD | INK_ITALIC;
    unsigned index = ((uint32_t)code * 37 + style) % GLYPH_CACHE;
    Glyph *glyph = &raster->glyphs[index];
    if (glyph->loaded && glyph->code == code && glyph->style == style)
        return glyph;

    free(glyph->alpha);
    *glyph = (Glyph){ .code = code, .style = style, .loaded = true };
    FT_GlyphSlot slot = load_glyph(raster, code, style);
    if (!slot && code == 0xff0b)
        slot = load_glyph(raster, L'+', style);
    if (!slot && code > 127 && wcwidth(code) != 0)
        slot = load_glyph(raster, '?', style);
    if (!slot)
        return glyph;

    const FT_Bitmap *bitmap = &slot->bitmap;
    if (bitmap->width > 512 || bitmap->rows > 512 ||
        (bitmap->pixel_mode != FT_PIXEL_MODE_GRAY && bitmap->pixel_mode != FT_PIXEL_MODE_MONO))
        return glyph;
    glyph->left = slot->bitmap_left;
    glyph->top = slot->bitmap_top;
    glyph->advance = ceil_px(slot->advance.x);
    glyph->width = (int)bitmap->width;
    glyph->rows = (int)bitmap->rows;
    if (!glyph->width || !glyph->rows)
        return glyph;
    glyph->alpha = malloc((size_t)glyph->width * glyph->rows);
    if (!glyph->alpha)
        return glyph;

    int stride = bitmap->pitch;
    for (int row = 0; row < glyph->rows; row++) {
        const unsigned char *src = bitmap->buffer +
            (stride < 0 ? (size_t)(glyph->rows - 1 - row) * -stride : (size_t)row * stride);
        unsigned char *dest = glyph->alpha + (size_t)row * glyph->width;
        if (bitmap->pixel_mode == FT_PIXEL_MODE_GRAY)
            memcpy(dest, src, (size_t)glyph->width);
        else
            for (int col = 0; col < glyph->width; col++)
                dest[col] = (src[col / 8] & (0x80 >> (col % 8))) ? 255 : 0;
    }
    return glyph;
}

static uint32_t blend(uint32_t from, uint32_t to, unsigned alpha)
{
    uint32_t color = 0;
    for (unsigned shift = 0; shift <= 16; shift += 8) {
        unsigned a = (from >> shift) & 0xff;
        unsigned b = (to >> shift) & 0xff;
        color |= ((a * (255 - alpha) + b * alpha + 127) / 255) << shift;
    }
    return color;
}

static void fill(ShdiRaster *raster, int x, int y, int width, int height, uint32_t color)
{
    for (int row = y; row < y + height; row++) {
        uint32_t *pixel = raster->image + (size_t)row * raster->width + x;
        for (int col = 0; col < width; col++)
            pixel[col] = color;
    }
}

static void paint_glyph(ShdiRaster *raster, const Glyph *glyph, Rect cell, uint32_t ink, bool mark)
{
    if (!glyph->alpha)
        return;
    int origin = cell.x + (mark ? cell.w / 2 : (cell.w - glyph->advance) / 2);
    int glyph_x = origin + glyph->left;
    int glyph_y = cell.y + raster->ascent - glyph->top;
    for (int row = 0; row < glyph->rows; row++) {
        int dy = glyph_y + row;
        if (dy < cell.y || dy >= cell.y + cell.h)
            continue;
        for (int col = 0; col < glyph->width; col++) {
            int dx = glyph_x + col;
            if (dx < cell.x || dx >= cell.x + cell.w)
                continue;
            unsigned alpha = glyph->alpha[(size_t)row * glyph->width + col];
            if (alpha) {
                uint32_t *pixel = raster->image + (size_t)dy * raster->width + dx;
                *pixel = blend(*pixel, ink, alpha);
            }
        }
    }
}

static void paint_braille(ShdiRaster *raster, Rect cell, unsigned dots, uint32_t ink)
{
    static const unsigned masks[4][2] = {{1, 8}, {2, 16}, {4, 32}, {64, 128}};
    /* Draw the Wadi grid identically even when the font lacks Braille. */
    int radius = cell.w * 3;
    if (radius > cell.h * 3 / 2)
        radius = cell.h * 3 / 2;
    int inner = radius > 8 ? (radius - 8) * (radius - 8) : 0;
    int outer = (radius + 8) * (radius + 8);
    for (int row = 0; row < 4; row++) {
        for (int col = 0; col < 2; col++) {
            if (!(dots & masks[row][col]))
                continue;
            int cx = (col * 2 + 1) * cell.w * 4;
            int cy = (row * 2 + 1) * cell.h * 2;
            int left = (cx - radius - 8) / 16, top = (cy - radius - 8) / 16;
            int right = (cx + radius + 8) / 16, bottom = (cy + radius + 8) / 16;
            for (int y = top < 0 ? 0 : top; y <= bottom && y < cell.h; y++) {
                int dy = y * 16 + 8 - cy;
                for (int x = left < 0 ? 0 : left; x <= right && x < cell.w; x++) {
                    int dx = x * 16 + 8 - cx, distance = dx * dx + dy * dy;
                    if (distance < outer) {
                        unsigned alpha = distance <= inner ? 255 : 255 * (outer - distance) / (outer - inner);
                        uint32_t *pixel = raster->image + (size_t)(cell.y + y) * raster->width + cell.x + x;
                        *pixel = blend(*pixel, ink, alpha);
                    }
                }
            }
        }
    }
}

static void paint_cell(ShdiRaster *raster, const Cell *cell, int x, int y)
{
    if (!cell->width)
        return;
    unsigned columns = cell->width > 1 && x + 1 < raster->cols ? 2 : 1;
    Rect area = {
        raster->padding_x + x * raster->cell_width,
        raster->padding_y + y * raster->cell_height,
        raster->cell_width * (int)columns,
        raster->cell_height,
    };
    uint32_t ink = cell->ink.attrs & INK_DIM ? blend(cell->ink.bg, cell->ink.fg, 145) : cell->ink.fg;
    for (unsigned i = 0; i < 4 && cell->text[i]; i++) {
        wchar_t code = cell->text[i];
        if (code >= 0x2800 && code <= 0x28ff)
            paint_braille(raster, area, (unsigned)code - 0x2800, ink);
        else if (code != L' ')
            paint_glyph(raster, cached_glyph(raster, code, cell->ink.attrs), area, ink, i > 0);
    }
    if (cell->ink.attrs & INK_UNDERLINE)
        fill(raster, area.x, area.y + area.h - 2, area.w, 1, ink);
    if (cell->ink.attrs & INK_STRIKE)
        fill(raster, area.x, area.y + area.h / 2, area.w, 1, ink);
}

static bool same_cell(const Cell *a, const Cell *b)
{
    return a->width == b->width && a->ink.fg == b->ink.fg && a->ink.bg == b->ink.bg
        && a->ink.attrs == b->ink.attrs && !wcscmp(a->text, b->text);
}

bool shdi_raster_present(ShdiRaster *raster, const Screen *screen)
{
    if (!screen->cells || screen->cols != raster->cols || screen->rows != raster->rows) {
        errno = EINVAL;
        return false;
    }
#ifdef USE_KMS
    if (!shdi_raster_service(raster))
        return false;
    if (raster->owns_vt && (!raster->scanout || !active_console(raster->tty, raster->tty_number))) {
        raster->redraw = true;
        return true;
    }
    struct drm_clip_rect damage[256];
    size_t damaged = 0;
#endif
    bool full = raster->redraw;
    if (full)
        fill(raster, 0, 0, raster->width, raster->height, screen->cells[0].ink.bg);
    for (int y = 0; y < screen->rows; y++) {
        const Cell *cells = screen->cells + y * screen->cols;
        const Cell *prior = raster->last + y * screen->cols;
        int first = full ? 0 : screen->cols;
        int last = full ? screen->cols - 1 : -1;
        if (!full) {
            for (int x = 0; x < screen->cols; x++) {
                bool cursor = screen->cursor && screen->cursor_x == x && screen->cursor_y == y;
                bool before = raster->cursor && raster->cursor_x == x && raster->cursor_y == y;
                if (same_cell(&cells[x], &prior[x]) && cursor == before)
                    continue;
                if (x < first)
                    first = x;
                last = x;
            }
        }
        if (first > last)
            continue;
        if (first && (!cells[first].width || !prior[first].width))
            first--;
        if (last + 1 < screen->cols && (cells[last].width == 2 || prior[last].width == 2))
            last++;
        int top = raster->padding_y + y * raster->cell_height;
        for (int x = first; x <= last; x++)
            fill(raster, raster->padding_x + x * raster->cell_width, top,
                 raster->cell_width, raster->cell_height, cells[x].ink.bg);
        for (int x = first; x <= last; x++)
            paint_cell(raster, &cells[x], x, y);
        if (screen->cursor && screen->cursor_y == y && screen->cursor_x >= first && screen->cursor_x <= last) {
            int x = raster->padding_x + screen->cursor_x * raster->cell_width;
            fill(raster, x, top + 1, 2, raster->cell_height - 2, cells[screen->cursor_x].ink.fg);
        }
#ifdef USE_KMS
        damage[damaged++] = (struct drm_clip_rect){
            (uint16_t)(raster->padding_x + first * raster->cell_width), (uint16_t)top,
            (uint16_t)(raster->padding_x + (last + 1) * raster->cell_width),
            (uint16_t)(top + raster->cell_height),
        };
#endif
    }
#ifdef USE_KMS
    if (raster->scanout && damaged) {
        if (full) {
            damage[0] = (struct drm_clip_rect){0, 0, (uint16_t)raster->width, (uint16_t)raster->height};
            damaged = 1;
        }
        if (shaddai_kms_present(raster->scanout, (const uint8_t *)raster->image, damage, damaged) < 0) {
            raster->redraw = true;
            return false;
        }
    }
#endif
    memcpy(raster->last, screen->cells, (size_t)screen->cols * screen->rows * sizeof *raster->last);
    raster->cursor = screen->cursor;
    raster->cursor_x = screen->cursor_x;
    raster->cursor_y = screen->cursor_y;
    raster->redraw = false;
    return true;
}

bool shdi_raster_write_ppm(const ShdiRaster *raster, FILE *stream)
{
    unsigned char *row = malloc((size_t)raster->width * 3);
    if (!row)
        return false;
    bool ok = fprintf(stream, "P6\n%d %d\n255\n", raster->width, raster->height) > 0;
    for (int y = 0; ok && y < raster->height; y++) {
        for (int x = 0; x < raster->width; x++) {
            uint32_t color = raster->image[y * raster->width + x];
            row[x * 3] = (unsigned char)(color >> 16);
            row[x * 3 + 1] = (unsigned char)(color >> 8);
            row[x * 3 + 2] = (unsigned char)color;
        }
        ok = fwrite(row, 3, (size_t)raster->width, stream) == (size_t)raster->width;
    }
    free(row);
    return ok && fflush(stream) == 0;
}

#else

ShdiRaster *shdi_raster_snapshot(const char *font, int pixels, int cols, int rows)
{
    (void)font;
    (void)pixels;
    (void)cols;
    (void)rows;
    errno = ENOSYS;
    return NULL;
}

ShdiRaster *shdi_raster_drm(const char *card, const char *font, int pixels)
{
    (void)card;
    return shdi_raster_snapshot(font, pixels, 0, 0);
}

void shdi_raster_size(const ShdiRaster *raster, int *cols, int *rows)
{
    (void)raster;
    *cols = *rows = 0;
}

int shdi_raster_event_fd(const ShdiRaster *raster)
{
    (void)raster;
    return -1;
}

bool shdi_raster_service(ShdiRaster *raster)
{
    (void)raster;
    return true;
}

bool shdi_raster_present(ShdiRaster *raster, const Screen *screen)
{
    (void)raster;
    (void)screen;
    errno = ENOSYS;
    return false;
}

bool shdi_raster_write_ppm(const ShdiRaster *raster, FILE *stream)
{
    (void)raster;
    (void)stream;
    errno = ENOSYS;
    return false;
}

void shdi_raster_close(ShdiRaster *raster)
{
    (void)raster;
}

#endif
