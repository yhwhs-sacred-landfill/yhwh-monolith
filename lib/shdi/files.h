#ifndef SHDI_FILES_H
#define SHDI_FILES_H

#include <stdbool.h>
#include <stddef.h>

typedef struct {
    char **items;
    size_t count, capacity;
} Strings;

typedef struct {
    char *name, *path;
    unsigned depth;
    bool directory, expanded, selected;
} Entry;

typedef struct {
    char *cwd, *anchor, *root;
    Strings expanded, history;
    Entry *entries;
    size_t count, capacity, history_at, selection, scroll;
    bool hidden, icons;
    char filter[256];
} Browser;

char *path_join(const char *, const char *);
char *path_parent(const char *);
const char *path_leaf(const char *);
const char *path_label(const char *, char *, size_t);
bool strings_add(Strings *, const char *);
void strings_clear(Strings *);
bool browser_start(Browser *, const char *);
void browser_close(Browser *);
bool browser_read(Browser *);
bool browser_go(Browser *, const char *);
bool browser_history(Browser *, int);
bool browser_expand(Browser *, size_t, bool);
Entry *browser_entry(Browser *, size_t);

#endif
