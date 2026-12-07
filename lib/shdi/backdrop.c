#include "backdrop.h"

#include <math.h>
#include <stdbool.h>
#include <stddef.h>
#include <stdlib.h>

typedef struct {
    uint32_t *pixels;
    int width, height;
} Frame;

typedef struct { int x, y; } Point;

static const double radians = 0.017453292519943295;
static const uint32_t grid_line = 0x132b3b, orbit_line = 0x1b3447, tick_line = 0x234256;
static const uint32_t cool_arc = 0x326276, warm_arc = 0x694c52, accent = 0x7ce8e0, coral = 0xffb49a;

static int min(int a, int b) { return a < b ? a : b; }
static int max(int a, int b) { return a > b ? a : b; }

static uint32_t gradient(int y, int height)
{
    const int lift = 10 * (height - abs(2 * y - height)) / height;
    return UINT32_C(0x07101c) + (uint32_t)lift * UINT32_C(0x0101);
}

static void pixel(Frame *frame, Point where, uint32_t rgb)
{
    if (where.x >= 0 && where.x < frame->width && where.y >= 0 && where.y < frame->height)
        frame->pixels[(size_t)where.y * frame->width + where.x] = rgb;
}

static void line(Frame *frame, Point start, Point end, uint32_t rgb)
{
    const int dx = abs(end.x - start.x), dy = -abs(end.y - start.y);
    const int sx = start.x < end.x ? 1 : -1, sy = start.y < end.y ? 1 : -1;
    int error = dx + dy;
    for (;;) {
        pixel(frame, start, rgb);
        if (start.x == end.x && start.y == end.y) break;
        const int twice = 2 * error;
        if (twice >= dy) { error += dy; start.x += sx; }
        if (twice <= dx) { error += dx; start.y += sy; }
    }
}

static Point polar(Point center, int radius, double degrees)
{
    return (Point){center.x + (int)lround(radius * cos(degrees * radians)),
                   center.y + (int)lround(radius * sin(degrees * radians))};
}

static void arc(Frame *frame, Point center, int radius, int start, int end, uint32_t rgb)
{
    if (radius < 1 || start == end) return;
    /* Chords stay within a pixel of a circle even on high-resolution consoles. */
    const int step = radius > 440 ? 3 : radius > 160 ? 6 : 10;
    Point a = polar(center, radius, start);
    while (start < end) {
        start = min(start + step, end);
        Point b = polar(center, radius, start);
        line(frame, a, b, rgb);
        a = b;
    }
}

static uint32_t glow(uint32_t rgb, unsigned alpha)
{
    const unsigned inverse = 255 - alpha;
    unsigned red = (((rgb >> 16) & 255) * inverse + 47 * alpha) / 255;
    unsigned green = (((rgb >> 8) & 255) * inverse + 125 * alpha) / 255;
    unsigned blue = ((rgb & 255) * inverse + 140 * alpha) / 255;
    return red << 16 | green << 8 | blue;
}

static void sweep(Frame *frame, Point center, int radius)
{
    const double shallow = tan(28 * radians), steep = tan(64 * radians);
    int start = max(1, center.y - frame->height + 1), end = min(radius, center.y);
    for (int dy = start; dy <= end; ++dy) {
        int left = max(1, (int)ceil(dy / steep));
        int right = (int)floor(dy / shallow);
        int first = max(left, center.x - frame->width + 1);
        int last = min(min(right, center.x), (int)sqrt((double)radius * radius - (double)dy * dy));
        uint32_t *row = frame->pixels + (size_t)(center.y - dy) * frame->width;
        for (int dx = first; dx <= last; ++dx) {
            unsigned shade = 3 + 36 * (right - dx) / max(1, right - left);
            uint32_t *pixel = &row[center.x - dx];
            *pixel = glow(*pixel, shade);
        }
    }
}

static void dial(Frame *frame, Point center, int extent, int pitch)
{
    if (extent < 12) return;
    sweep(frame, center, extent);
    for (int radius = pitch; radius < extent; radius += pitch)
        arc(frame, center, radius, 0, 360, orbit_line);
    for (int tick = 0; tick < 48; ++tick) {
        const int inner = extent - (tick % 4 == 0 ? 10 : 4);
        const double angle = 7.5 * tick;
        line(frame, polar(center, inner, angle), polar(center, extent, angle), tick_line);
    }
    arc(frame, center, extent, 195, 258, cool_arc);
    arc(frame, center, extent - 1, 195, 258, cool_arc);
    arc(frame, center, extent, 37, 73, warm_arc);
    arc(frame, center, extent - 1, 37, 73, warm_arc);

    const Point beacons[] = {polar(center, extent, 52.2), polar(center, pitch, 320.4),
                             polar(center, 2 * pitch, 219.6)};
    for (size_t i = 0; i < sizeof beacons / sizeof *beacons; ++i) {
        Point location = beacons[i];
        for (int y = -2; y <= 2; ++y)
            for (int x = -2; x <= 2; ++x)
                if (x * x + y * y <= 5) pixel(frame, (Point){location.x + x, location.y + y}, 0x426f83);
    }
    line(frame, (Point){center.x - 7, center.y}, (Point){center.x + 7, center.y}, 0x285366);
    line(frame, (Point){center.x, center.y - 7}, (Point){center.x, center.y + 7}, 0x285366);
}

static void perimeter(Frame *frame, int left, int top, int right, int bottom, int span)
{
    const Point a = {left - 2, top - 2}, b = {right + 1, bottom + 1};
    const uint32_t edge = 0x416579;
    line(frame, a, (Point){b.x, a.y}, edge);
    line(frame, a, (Point){a.x, b.y}, edge);
    line(frame, b, (Point){b.x, a.y}, edge);
    line(frame, b, (Point){a.x, b.y}, edge);
    for (int side = 0; side < 2; ++side) {
        int x = side ? right + 2 : left - 3, dx = side ? -1 : 1;
        for (int edge_y = 0; edge_y < 2; ++edge_y) {
            int y = edge_y ? bottom + 2 : top - 3, dy = edge_y ? -1 : 1;
            for (int width = 0; width < 2; ++width) {
                Point corner = {x + dx * width, y + dy * width};
                line(frame, corner, (Point){corner.x, y + dy * 8}, accent);
                line(frame, corner, (Point){x + dx * span, corner.y}, accent);
            }
        }
    }
    for (int light = 0; light < 6; ++light) {
        int x = left + light * 9;
        uint32_t color = light < 2 ? coral : edge;
        line(frame, (Point){x, top - 9}, (Point){x + 4, top - 9}, color);
        line(frame, (Point){x, top - 8}, (Point){x + 4, top - 8}, color);
    }
    for (int width = 7; width <= 8; ++width) {
        const Point elbow = {right - 7, bottom + width};
        line(frame, (Point){right - span, elbow.y}, elbow, coral);
        line(frame, elbow, (Point){right, elbow.y - 5}, coral);
    }
}

void shaddai_backdrop(uint32_t *pixels, int width, int height, int left, int top,
                     int cell_width, int cell_height, int cols, int rows)
{
    Frame frame = {pixels, width, height};
    for (int y = 0; y < height; ++y) {
        const uint32_t color = gradient(y, height);
        for (int x = 0; x < width; ++x) pixels[(size_t)y * width + x] = color;
    }
    const int right = left + cols * cell_width, bottom = top + rows * cell_height;
    const int pitch = 8 * cell_width;
    if (cell_width < 1 || cell_height < 1 || cols < 1 || rows < 1) return;
    for (int x = left; x < right; x += pitch)
        line(&frame, (Point){x, top}, (Point){x, bottom}, grid_line);
    for (int y = top; y < bottom; y += 3 * cell_height)
        line(&frame, (Point){left, y}, (Point){right, y}, grid_line);

    const Point center = {left + (right - left) * 4 / 5, top + (bottom - top) * 2 / 5};
    dial(&frame, center, min(height / 3, (right - left) / 4), pitch);
    perimeter(&frame, left, top, right, bottom, min(pitch, (right - left) / 4));
}

wchar_t shaddai_backdrop_cell(int x, int y, int cols, int rows, uint32_t *bg, uint32_t *fg)
{
    /* Use the same dial proportions as the raster, with two vertical pixels per horizontal pixel. */
    const int dx = x - cols * 4 / 5, dy = (y - rows * 2 / 5) * 2;
    const int radius = min(rows * 2 / 3, cols / 4);
    const double distance = hypot(dx, dy);
    *bg = gradient(y, rows);
    *fg = grid_line;
    if (!dx && !dy) { *fg = 0x285366; return L'┼'; }
    const bool rim = radius >= 8 && fabs(distance - radius) <= 0.7;
    const bool quadrant = dx < 0 && dy < 0 && distance < radius;
    const double angle = rim || quadrant ? atan2(dy, dx) / radians : 0;
    if (quadrant && angle >= -152 && angle <= -116) *bg = glow(*bg, 3 + (unsigned)(angle + 152));
    if (rim) {
        if (angle >= -165 && angle <= -102) { *fg = cool_arc; return L'·'; }
        if (angle >= 37 && angle <= 73) { *fg = warm_arc; return L'·'; }
        *fg = tick_line;
        return L'·';
    }
    if (distance >= 7.4 && distance < radius && fabs(distance - 8 * round(distance / 8)) < 0.55) {
        *fg = orbit_line;
        return L'·';
    }
    if (x % 8 == 0) return y % 3 == 0 ? L'┼' : L'│';
    return y % 3 == 0 ? L'─' : L' ';
}
