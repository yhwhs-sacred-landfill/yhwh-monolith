#ifndef SHDI_RASTER_H
#define SHDI_RASTER_H

#include "screen.h"

#include <stdio.h>

typedef struct ShdiRaster ShdiRaster;

/* Font is an optional filename, and zero pixels selects the default size. */
ShdiRaster *shdi_raster_snapshot(const char *font, int pixels, int cols, int rows);
ShdiRaster *shdi_raster_drm(const char *card, const char *font, int pixels);
void shdi_raster_size(const ShdiRaster *, int *cols, int *rows);
int shdi_raster_event_fd(const ShdiRaster *);
bool shdi_raster_service(ShdiRaster *);
bool shdi_raster_present(ShdiRaster *, const Screen *);
bool shdi_raster_write_ppm(const ShdiRaster *, FILE *);
void shdi_raster_close(ShdiRaster *);

#endif
