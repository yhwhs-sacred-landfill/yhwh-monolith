#define _GNU_SOURCE
#include "files.h"

#include <dirent.h>
#include <errno.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <sys/stat.h>

char *path_join(const char *dir, const char *name)
{
    if (name[0] == '/')
        return strdup(name);
    if (!strcmp(name, ".") || !*name)
        return strdup(dir);
    if (!strcmp(name, ".."))
        return path_parent(dir);
    char *path = NULL;
    size_t length = strlen(dir);
    return asprintf(&path, "%s%s%s", dir, !length || dir[length - 1] == '/' ? "" : "/", name) < 0 ? NULL : path;
}

const char *path_leaf(const char *path)
{
    const char *slash = strrchr(path, '/');
    return slash && slash[1] ? slash + 1 : path;
}

char *path_parent(const char *path)
{
    size_t end = strlen(path);
    while (end > 1 && path[end - 1] == '/')
        end--;
    while (end > 1 && path[end - 1] != '/')
        end--;
    return strndup(path, end > 1 ? end - 1 : 1);
}

const char *path_label(const char *path, char *label, size_t size)
{
    const char *home = getenv("HOME");
    size_t n = home ? strlen(home) : 0;
    if (n && strncmp(path, home, n) == 0 && (!path[n] || path[n] == '/')) {
        snprintf(label, size, "~%s", path + n);
        return label;
    }
    return path;
}

bool strings_add(Strings *list, const char *value)
{
    if (list->count == list->capacity) {
        size_t capacity = list->capacity ? list->capacity * 2 : 8;
        char **items = realloc(list->items, capacity * sizeof *items);
        if (!items)
            return false;
        list->items = items;
        list->capacity = capacity;
    }
    char *copy = strdup(value);
    if (!copy)
        return false;
    list->items[list->count++] = copy;
    return true;
}

void strings_clear(Strings *list)
{
    for (size_t i = 0; i < list->count; i++)
        free(list->items[i]);
    free(list->items);
    *list = (Strings){0};
}

static size_t strings_find(const Strings *list, const char *value)
{
    for (size_t i = 0; i < list->count; i++)
        if (!strcmp(list->items[i], value))
            return i;
    return list->count;
}

static void free_entries(Browser *browser)
{
    for (size_t i = 0; i < browser->count; i++) {
        free(browser->entries[i].name);
        free(browser->entries[i].path);
    }
    free(browser->entries);
    browser->entries = NULL;
    browser->count = browser->capacity = 0;
}

static bool append(Browser *browser, Entry entry)
{
    if (browser->count == browser->capacity) {
        size_t capacity = browser->capacity ? browser->capacity * 2 : 32;
        Entry *entries = realloc(browser->entries, capacity * sizeof *entries);
        if (!entries)
            return false;
        browser->entries = entries;
        browser->capacity = capacity;
    }
    browser->entries[browser->count++] = entry;
    return true;
}

static int entry_order(const void *first, const void *second)
{
    const Entry *a = first, *b = second;
    if (a->directory != b->directory)
        return a->directory ? -1 : 1;
    return strverscmp(a->name, b->name);
}

static int path_order(const void *first, const void *second)
{
    return strcmp(*(const char *const *)first, *(const char *const *)second);
}

static bool scan(Browser *target, const char *dir, unsigned depth)
{
    DIR *directory = opendir(dir);
    if (!directory)
        return false;
    Browser flat = {0};
    struct dirent *item;
    bool okay = true;
    while ((item = readdir(directory))) {
        const char *name = item->d_name;
        if ((!target->hidden && name[0] == '.') || !strcmp(name, ".") || !strcmp(name, ".."))
            continue;
        if (target->filter[0] && !strcasestr(name, target->filter))
            continue;
        char *path = path_join(dir, name), *copy = strdup(name);
        struct stat status;
        Entry entry = { .name = copy, .path = path, .depth = depth,
                        .directory = path && !stat(path, &status) && S_ISDIR(status.st_mode) };
        if (!path || !copy || !append(&flat, entry)) {
            free(path);
            free(copy);
            okay = false;
            break;
        }
    }
    closedir(directory);
    if (flat.count > 1)
        qsort(flat.entries, flat.count, sizeof *flat.entries, entry_order);
    for (size_t i = 0; okay && i < flat.count; i++) {
        Entry entry = flat.entries[i];
        entry.expanded = entry.directory && depth < 24 &&
                         strings_find(&target->expanded, entry.path) != target->expanded.count;
        okay = append(target, entry);
        if (okay) {
            flat.entries[i] = (Entry){0};
            if (entry.expanded)
                scan(target, entry.path, depth + 1);
        }
    }
    free_entries(&flat);
    return okay;
}

bool browser_read(Browser *browser)
{
    Browser saved = { .entries = browser->entries, .capacity = browser->capacity, .count = browser->count };
    browser->entries = NULL;
    browser->count = browser->capacity = 0;
    bool ready = true;
    if (!browser->filter[0] && strcmp(browser->cwd, "/") && strcmp(browser->cwd, browser->root)) {
        Entry parent = { .name = strdup(".."), .path = path_parent(browser->cwd), .directory = true };
        ready = parent.name && parent.path && append(browser, parent);
        if (!ready) { free(parent.name); free(parent.path); }
    }
    if (!ready || !scan(browser, browser->cwd, 0)) {
        free_entries(browser);
        browser->entries = saved.entries;
        browser->count = saved.count;
        browser->capacity = saved.capacity;
        return false;
    }
    const char *selected = browser->selection < saved.count ? saved.entries[browser->selection].path : NULL;
    if (selected) {
        for (size_t i = 0; i < browser->count; i++) {
            if (!strcmp(browser->entries[i].path, selected)) {
                browser->selection = i;
                break;
            }
        }
    }
    size_t selected_count = 0;
    for (size_t i = 0; i < saved.count; i++) selected_count += saved.entries[i].selected;
    const char **paths = selected_count ? malloc(selected_count * sizeof *paths) : NULL;
    if (paths) {
        size_t at = 0;
        for (size_t i = 0; i < saved.count; i++) if (saved.entries[i].selected) paths[at++] = saved.entries[i].path;
        qsort(paths, selected_count, sizeof *paths, path_order);
        for (size_t i = 0; i < browser->count; i++)
            browser->entries[i].selected = bsearch(&browser->entries[i].path, paths, selected_count, sizeof *paths, path_order) != NULL;
        free(paths);
    }
    if (browser->selection >= browser->count)
        browser->selection = browser->count ? browser->count - 1 : 0;
    free_entries(&saved);
    return true;
}

bool browser_start(Browser *browser, const char *cwd)
{
    browser->cwd = strdup(cwd);
    browser->anchor = strdup(cwd);
    browser->root = strdup("/");
    return browser->cwd && browser->anchor && browser->root &&
           strings_add(&browser->history, cwd) && browser_read(browser);
}

void browser_close(Browser *browser)
{
    free(browser->cwd);
    free(browser->anchor);
    free(browser->root);
    strings_clear(&browser->expanded);
    strings_clear(&browser->history);
    free_entries(browser);
}

static bool go(Browser *browser, const char *path)
{
    char *next = strdup(path);
    if (!next)
        return false;
    size_t end = strlen(next);
    while (end > 1 && next[end - 1] == '/')
        next[--end] = '\0';
    char *previous = browser->cwd;
    browser->cwd = next;
    char filter[sizeof browser->filter];
    memcpy(filter, browser->filter, sizeof filter);
    browser->filter[0] = '\0';
    if (!browser_read(browser)) {
        browser->cwd = previous;
        memcpy(browser->filter, filter, sizeof filter);
        free(next);
        return false;
    }
    free(previous);
    browser->selection = browser->scroll = 0;
    return true;
}

bool browser_go(Browser *browser, const char *path)
{
    if (!strcmp(browser->cwd, path))
        return true;
    if (!go(browser, path))
        return false;
    while (browser->history.count > browser->history_at + 1)
        free(browser->history.items[--browser->history.count]);
    if (strings_add(&browser->history, browser->cwd))
        browser->history_at = browser->history.count - 1;
    return true;
}

bool browser_history(Browser *browser, int direction)
{
    if ((direction < 0 && !browser->history_at) ||
        (direction > 0 && browser->history_at + 1 >= browser->history.count))
        return false;
    size_t item = direction < 0 ? browser->history_at - 1 : browser->history_at + 1;
    if (!go(browser, browser->history.items[item]))
        return false;
    browser->history_at = item;
    return true;
}

bool browser_expand(Browser *browser, size_t index, bool expanded)
{
    Entry *entry = browser_entry(browser, index);
    if (!entry || !entry->directory || !strcmp(entry->name, ".."))
        return false;
    size_t i = strings_find(&browser->expanded, entry->path);
    if (expanded && i == browser->expanded.count) {
        if (!strings_add(&browser->expanded, entry->path))
            return false;
    } else if (!expanded && i < browser->expanded.count) {
        free(browser->expanded.items[i]);
        browser->expanded.items[i] = browser->expanded.items[--browser->expanded.count];
    }
    return browser_read(browser);
}

Entry *browser_entry(Browser *browser, size_t index)
{
    return index < browser->count ? &browser->entries[index] : NULL;
}
