#ifndef SHDI_NAVIGATION_H
#define SHDI_NAVIGATION_H

#include "files.h"

#include <stdint.h>

typedef struct {
    int server, peer;
    char directory[64];
    char address[108];
    char *data;
    size_t size, capacity;
    int64_t deadline;
    bool leased;
} Navigation;

typedef struct {
    char action;
    unsigned long tab;
    Strings paths;
} NavigationRequest;

bool navigation_start(Navigation *);
void navigation_close(Navigation *);
void navigation_accept(Navigation *, int64_t now);
bool navigation_read(Navigation *, NavigationRequest *, int64_t now);
void navigation_reply(Navigation *, bool okay, bool lease);
const char *navigation_address(void);
int navigation_send(char action, const Strings *, int display[2]);

#endif
