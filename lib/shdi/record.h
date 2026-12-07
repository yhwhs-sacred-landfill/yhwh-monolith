#ifndef SHDI_RECORD_H
#define SHDI_RECORD_H

#include "screen.h"

#include <stddef.h>

typedef struct ShdiRecorder ShdiRecorder;

ShdiRecorder *shdi_record_start(int cols, int rows, const char *font, const char *directory);
int shdi_record_fd(const ShdiRecorder *);
const char *shdi_record_path(const ShdiRecorder *);
bool shdi_record_frame(ShdiRecorder *, const Screen *);
/* Finalizes the movie, copies its path if requested, and releases the recorder. */
bool shdi_record_stop(ShdiRecorder *, char *path, size_t length);

#endif
