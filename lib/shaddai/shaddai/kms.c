/* Present damaged BGRA rectangles on the active console's KMS output. */
#define _GNU_SOURCE
#define _FILE_OFFSET_BITS 64
#include "drm_uapi.h"

#include <errno.h>
#include <fcntl.h>
#include <stdbool.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mman.h>
#include <unistd.h>

struct scanout {
    int fd;
    struct drm_mode_crtc previous;
    uint32_t *connectors;
    uint32_t handle, width, height, pitch, fb;
    uint8_t *mapping;
    size_t size;
    bool active, dirty;
};

static int drm_ioctl(int fd, unsigned long request, void *arg)
{
    int result;
    do {
        result = ioctl(fd, request, arg);
    } while (result == -1 && errno == EINTR);
    return result;
}

static int output(struct scanout *screen)
{
    struct drm_mode_card_res resources = {0};
    if (drm_ioctl(screen->fd, DRM_IOCTL_MODE_GETRESOURCES, &resources) < 0)
        return -1;
    uint32_t count = resources.count_connectors;
    if (!count) {
        errno = ENODEV;
        return -1;
    }
    screen->connectors = calloc(count, sizeof(uint32_t));
    if (!screen->connectors)
        return -1;
    resources = (struct drm_mode_card_res){
        .connector_id_ptr = (uintptr_t)screen->connectors,
        .count_connectors = count,
    };
    if (drm_ioctl(screen->fd, DRM_IOCTL_MODE_GETRESOURCES, &resources) < 0)
        return -1;
    if (resources.count_connectors > count) {
        errno = EAGAIN;
        return -1;
    }

    uint32_t attached = 0;
    for (uint32_t i = 0; i < resources.count_connectors; ++i) {
        // Query cached connector metadata. count_modes=0 would force a probe.
        struct drm_mode_modeinfo unused_mode;
        struct drm_mode_get_connector connector = {
            .connector_id = screen->connectors[i],
            .count_modes = 1, .modes_ptr = (uintptr_t)&unused_mode,
        };
        if (drm_ioctl(screen->fd, DRM_IOCTL_MODE_GETCONNECTOR, &connector) < 0 ||
            !connector.encoder_id)
            continue;
        struct drm_mode_get_encoder encoder = {.encoder_id = connector.encoder_id};
        if (drm_ioctl(screen->fd, DRM_IOCTL_MODE_GETENCODER, &encoder) < 0 || !encoder.crtc_id)
            continue;
        if (!attached) {
            struct drm_mode_crtc crtc = {.crtc_id = encoder.crtc_id};
            if (connector.connection != 1 || // DRM_MODE_CONNECTED
                drm_ioctl(screen->fd, DRM_IOCTL_MODE_GETCRTC, &crtc) < 0 ||
                !crtc.mode_valid || !crtc.fb_id || !crtc.mode.hdisplay || !crtc.mode.vdisplay)
                continue;
            screen->previous = crtc;
        }
        // Preserve any other connectors sharing this CRTC (mirrored displays).
        if (encoder.crtc_id == screen->previous.crtc_id)
            screen->connectors[attached++] = connector.connector_id;
    }
    if (!attached) {
        errno = ENODEV;
        return -1;
    }
    screen->previous.count_connectors = attached;
    screen->previous.set_connectors_ptr = (uintptr_t)screen->connectors;
    return 0;
}

static int allocate(struct scanout *screen)
{
    struct drm_mode_create_dumb buffer = {
        .width = screen->width, .height = screen->height, .bpp = 32,
    };
    if (drm_ioctl(screen->fd, DRM_IOCTL_MODE_CREATE_DUMB, &buffer) < 0)
        return -1;
    screen->handle = buffer.handle;
    if (buffer.size > SIZE_MAX || buffer.pitch < (size_t)screen->width * 4 ||
        buffer.size < (uint64_t)buffer.pitch * screen->height) {
        errno = EOVERFLOW;
        return -1;
    }
    struct drm_mode_fb_cmd fb = {
        .width = screen->width, .height = screen->height, .pitch = buffer.pitch,
        .bpp = 32, .depth = 24, .handle = buffer.handle,
    };
    if (drm_ioctl(screen->fd, DRM_IOCTL_MODE_ADDFB, &fb) < 0)
        return -1;
    screen->fb = fb.fb_id;
    struct drm_mode_map_dumb map = {.handle = buffer.handle};
    if (drm_ioctl(screen->fd, DRM_IOCTL_MODE_MAP_DUMB, &map) < 0)
        return -1;
    void *mapping = mmap(NULL, buffer.size, PROT_READ | PROT_WRITE, MAP_SHARED, screen->fd, map.offset);
    if (mapping == MAP_FAILED)
        return -1;
    screen->mapping = mapping;
    screen->size = buffer.size;
    screen->pitch = buffer.pitch;
    return 0;
}

void shaddai_kms_close(struct scanout *screen)
{
    if (screen->active)
        drm_ioctl(screen->fd, DRM_IOCTL_MODE_SETCRTC, &screen->previous);
    if (screen->mapping)
        munmap(screen->mapping, screen->size);
    if (screen->fb)
        drm_ioctl(screen->fd, DRM_IOCTL_MODE_RMFB, &screen->fb);
    if (screen->handle) {
        struct drm_mode_destroy_dumb buffer = {.handle = screen->handle};
        drm_ioctl(screen->fd, DRM_IOCTL_MODE_DESTROY_DUMB, &buffer);
    }
    if (screen->fd >= 0)
        close(screen->fd);
    free(screen->connectors);
    free(screen);
}

struct scanout *shaddai_kms_open(const char *card, uint32_t *width, uint32_t *height)
{
    struct scanout *screen = calloc(1, sizeof(*screen));
    if (!screen)
        return NULL;
    screen->fd = open(card, O_RDWR | O_CLOEXEC);
    if (screen->fd >= 0 && drm_ioctl(screen->fd, DRM_IOCTL_SET_MASTER, NULL) == 0 &&
        output(screen) == 0) {
        screen->width = screen->previous.mode.hdisplay;
        screen->height = screen->previous.mode.vdisplay;
        if (allocate(screen) == 0) {
            screen->dirty = true;
            *width = screen->width;
            *height = screen->height;
            return screen;
        }
    }
    int error = errno;
    shaddai_kms_close(screen);
    errno = error;
    return NULL;
}

int shaddai_kms_present(struct scanout *screen, const uint8_t *source,
                       const struct drm_clip_rect *damage, size_t count)
{
    // Drivers that copy from the dumb buffer to scanout need explicit damage.
    // The first frame always covers the display regardless of the supplied clips.
    struct drm_clip_rect full = {.x2 = screen->width, .y2 = screen->height};
    if (!screen->active) {
        damage = &full;
        count = 1;
    }
    size_t stride = (size_t)screen->width * 4;
    for (size_t i = 0; i < count; ++i) {
        struct drm_clip_rect box = damage[i];
        if (box.x2 > screen->width || box.y2 > screen->height || box.x1 >= box.x2 || box.y1 >= box.y2) {
            errno = EINVAL;
            return -1;
        }
        size_t x = (size_t)box.x1 * 4;
        size_t bytes = (size_t)(box.x2 - box.x1) * 4;
        for (uint32_t y = box.y1; y < box.y2; ++y)
            memcpy(screen->mapping + (size_t)y * screen->pitch + x, source + y * stride + x, bytes);
    }

    if (!screen->active) {
        struct drm_mode_crtc next = screen->previous;
        next.fb_id = screen->fb;
        next.x = next.y = 0;
        if (drm_ioctl(screen->fd, DRM_IOCTL_MODE_SETCRTC, &next) < 0)
            return -1;
        screen->active = true;
    }
    for (size_t i = 0; screen->dirty && i < count; i += 256) {
        struct drm_mode_fb_dirty_cmd update = {
            .fb_id = screen->fb,
            .num_clips = count - i > 256 ? 256 : count - i,
            .clips_ptr = (uintptr_t)(damage + i),
        };
        if (drm_ioctl(screen->fd, DRM_IOCTL_MODE_DIRTYFB, &update) < 0) {
            if (errno != ENOSYS && errno != EOPNOTSUPP)
                return -1;
            screen->dirty = false;
        }
    }
    return 0;
}
