#ifndef SHDI_INPUT_H
#define SHDI_INPUT_H

#include <stdbool.h>
#include <stddef.h>

enum { MOD_SHIFT = 1, MOD_ALT = 2, MOD_CTRL = 4, MOD_META = 8 };

typedef struct {
    char name[24], combo[64], bytes[96];
    size_t length;
    unsigned mods, codepoint;
    bool mouse, press, motion, encoded;
    int x, y, button;
} Input;

/* Decode one event. When flushing a lone Escape, set allow_escape. */
size_t input_decode(const char *, size_t, bool allow_escape, Input *);

#endif
