#define _XOPEN_SOURCE 700
#include "input.h"

#include <ctype.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <wchar.h>

static const char *name_of(int key)
{
    switch (key) {
    case 8: case 127: return "backspace";
    case 9: return "tab";
    case 10: case 13: return "enter";
    case 27: return "escape";
    case ' ': return "space";
    case '/': case '?': return "slash";
    case ',': case '<': return "comma";
    case '.': case '>': return "period";
    case '\\': case '|': return "backslash";
    case '`': case '~': return "backtick";
    case '[': case '{': return "bracketleft";
    case ']': case '}': return "bracketright";
    case '-': case '_': return "minus";
    case '=': return "equal";
    case '+': return "plus";
    case ';': case ':': return "semicolon";
    case '\'': case '"': return "quote";
    case 57344: return "escape";
    case 57345: return "enter";
    case 57346: return "tab";
    case 57347: return "backspace";
    case 57348: return "insert";
    case 57349: return "delete";
    case 57350: return "left";
    case 57351: return "right";
    case 57352: return "up";
    case 57353: return "down";
    case 57354: return "pageup";
    case 57355: return "pagedown";
    case 57356: return "home";
    case 57357: return "end";
    default: return NULL;
    }
}

static void set_code(Input *input, int key, bool extended)
{
    input->codepoint = (unsigned)key;
    input->encoded = extended;
    const char *name = name_of(key);
    if (name)
        snprintf(input->name, sizeof input->name, "%s", name);
    else if (key >= 57364 && key <= 57387)
        snprintf(input->name, sizeof input->name, "f%d", key - 57363);
    else if (key >= 'a' && key <= 'z')
        input->name[0] = (char)key;
    else if (key >= 'A' && key <= 'Z') {
        input->name[0] = (char)tolower(key);
        input->mods |= MOD_SHIFT;
    } else if (key >= '0' && key <= '9')
        input->name[0] = (char)key;
    else if (!extended && key >= 0 && key < 32) {
        if (key == 0)
            strcpy(input->name, "space");
        else if (key <= 26)
            input->name[0] = (char)('a' + key - 1);
        else if (key == 31)
            strcpy(input->name, "slash");
        input->mods |= MOD_CTRL;
    }
    if (key < 128 && key >= 0 && strchr("?<>|~{}_:\"", key) && key)
        input->mods |= MOD_SHIFT;
}

static int parameters(const char *body, int *values, int capacity)
{
    int count = 0;
    for (;;) {
        char *end;
        long number = strtol(body, &end, 10);
        if (number < 0 || number > 0x10ffff || count == capacity)
            break;
        values[count++] = (int)number;
        while (*end && *end != ';')
            end++;
        if (!*end)
            break;
        body = end + 1;
    }
    return count;
}

static void decode_csi(Input *input, const char *body, char final)
{
    int code, x, y;
    if ((final == 'M' || final == 'm') && sscanf(body, "<%d;%d;%d", &code, &x, &y) == 3 && x > 0 && y > 0) {
        input->mouse = true;
        input->x = x - 1;
        input->y = y - 1;
        input->motion = (code & 32) != 0;
        input->press = final == 'M' && (code & 3) != 3;
        input->button = (code & 64 ? 4 : 0) + (code & 3);
        input->mods = (unsigned)(code >> 2) & 7;
        return;
    }
    if (*body == '>' || *body == '?' || *body == '<' || *body == '=')
        return;
    int values[4] = {0};
    int count = parameters(body, values, 4);
    input->mods = count > 1 && values[1] > 0 ? (unsigned)(values[1] - 1) & 15 : 0;
    const char *name = NULL;
    switch (final) {
    case 'A': name = "up"; break;
    case 'B': name = "down"; break;
    case 'C': name = "right"; break;
    case 'D': name = "left"; break;
    case 'H': name = "home"; break;
    case 'F': name = "end"; break;
    case 'P': name = "f1"; break;
    case 'Q': name = "f2"; break;
    case 'R': name = "f3"; break;
    case 'S': name = "f4"; break;
    case 'Z': name = "tab"; input->mods |= MOD_SHIFT; break;
    case 'u': set_code(input, values[0], true); break;
    case '~': {
        static const char *const tilde[] = {
            [1] = "home", [2] = "insert", [3] = "delete", [4] = "end", [5] = "pageup", [6] = "pagedown",
            [7] = "home", [8] = "end", [11] = "f1", [12] = "f2", [13] = "f3", [14] = "f4", [15] = "f5",
            [17] = "f6", [18] = "f7", [19] = "f8", [20] = "f9", [21] = "f10", [23] = "f11", [24] = "f12",
        };
        if (values[0] == 27 && count > 2)
            set_code(input, values[2], true);
        else if (values[0] == 200)
            name = "paste-start";
        else if (values[0] == 201)
            name = "paste-end";
        else if ((unsigned)values[0] < sizeof tilde / sizeof tilde[0])
            name = tilde[values[0]];
        break;
    }
    }
    if (name)
        snprintf(input->name, sizeof input->name, "%s", name);
}

size_t input_decode(const char *bytes, size_t length, bool allow_escape, Input *input)
{
    if (!length)
        return 0;
    *input = (Input){0};
    size_t used = 1;
    unsigned char first = (unsigned char)bytes[0];
    if (first == 27 && length == 1 && !allow_escape)
        return 0;
    if (first == 27 && length >= 2 && (bytes[1] == '[' || bytes[1] == 'O')) {
        used = 2;
        if (length > 2 && bytes[1] == '[' && bytes[2] == '[') {
            if (length < 4) {
                if (!allow_escape) return 0;
                used = 1;
                set_code(input, 27, false);
            } else {
                if (bytes[3] >= 'A' && bytes[3] <= 'E')
                    snprintf(input->name, sizeof input->name, "f%d", bytes[3] - 'A' + 1);
                used = 4;
            }
        } else {
            while (used < length && used < sizeof input->bytes &&
                   ((unsigned char)bytes[used] < 0x40 || (unsigned char)bytes[used] > 0x7e))
                used++;
            if (used == length && used < sizeof input->bytes && !allow_escape)
                return 0;
            if (used < length && used < sizeof input->bytes) {
                char body[sizeof input->bytes] = {0};
                memcpy(body, bytes + 2, used - 2);
                decode_csi(input, body, bytes[used++]);
            } else if (length == 2 && allow_escape) {
                input->mods = MOD_ALT;
                set_code(input, (unsigned char)bytes[1], false);
            } else {
                used = 1;
                set_code(input, 27, false);
            }
        }
    } else {
        if (first == 27 && length > 1 && bytes[1] != 27) {
            input->mods = MOD_ALT;
            first = (unsigned char)bytes[used++];
        }
        if (first >= 0xc2 && first <= 0xf4) {
            size_t extra = first < 0xe0 ? 1 : first < 0xf0 ? 2 : 3;
            if (used + extra > length && !allow_escape)
                return 0;
            while (extra-- && used < length && ((unsigned char)bytes[used] & 0xc0) == 0x80)
                used++;
        }
        set_code(input, first, false);
    }
    input->length = used;
    memcpy(input->bytes, bytes, used);
    if (*input->name)
        snprintf(input->combo, sizeof input->combo, "%s%s%s%s%s", input->mods & MOD_CTRL ? "ctrl/" : "",
                 input->mods & MOD_ALT ? "alt/" : "", input->mods & MOD_SHIFT ? "shift/" : "",
                 input->mods & MOD_META ? "meta/" : "", input->name);
    return used;
}
