#ifndef SHADDAI_BACKDROP_H
#define SHADDAI_BACKDROP_H

#include <stdint.h>
#include <wchar.h>

void shaddai_backdrop(uint32_t *pixels, int width, int height, int left, int top,
                     int cell_width, int cell_height, int cols, int rows);

/* Project the navigation instruments onto a character grid. */
wchar_t shaddai_backdrop_cell(int x, int y, int cols, int rows, uint32_t *bg, uint32_t *fg);

#endif
