#include <stddef.h>
#include <stdint.h>

/* Convert a packed RGB strip into mpv's opaque BGRA overlay in place. */
void shaddai_write_bgra(uint8_t *restrict destination, const uint8_t *restrict source, size_t pixels)
{
    for (; pixels > 0; --pixels, destination += 4, source += 3) {
        destination[0] = source[2];
        destination[1] = source[1];
        destination[2] = source[0];
        destination[3] = 255;
    }
}
