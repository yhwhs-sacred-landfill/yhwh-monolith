#define _GNU_SOURCE
#include "navigation.h"

#include <errno.h>
#include <fcntl.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <sys/time.h>
#include <sys/un.h>
#include <unistd.h>

#define NAVIGATION_LIMIT (1024 * 1024)

#ifndef MSG_NOSIGNAL
#define MSG_NOSIGNAL 0
#endif

static int unix_socket(void)
{
    int fd = socket(AF_UNIX, SOCK_STREAM, 0);
    if (fd >= 0) {
        fcntl(fd, F_SETFD, FD_CLOEXEC);
#ifdef SO_NOSIGPIPE
        const int no_signal = 1;
        setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &no_signal, sizeof no_signal);
#endif
    }
    return fd;
}

static void close_peer(Navigation *navigation)
{
    if (navigation->peer >= 0) close(navigation->peer);
    navigation->peer = -1;
    navigation->size = 0;
    navigation->leased = false;
}

bool navigation_start(Navigation *navigation)
{
    strcpy(navigation->directory, "/tmp/yhwh-workspace.XXXXXX");
    if (!mkdtemp(navigation->directory)) {
        navigation->directory[0] = 0;
        return false;
    }
    snprintf(navigation->address, sizeof navigation->address, "%s/open", navigation->directory);
    struct sockaddr_un address = { .sun_family = AF_UNIX };
    strcpy(address.sun_path, navigation->address);
    int fd = unix_socket();
    if (fd < 0 || bind(fd, (struct sockaddr *)&address, sizeof address) || listen(fd, 8) ||
        fcntl(fd, F_SETFL, O_NONBLOCK) < 0) {
        if (fd >= 0) close(fd);
        navigation_close(navigation);
        return false;
    }
    navigation->server = fd;
    return true;
}

void navigation_close(Navigation *navigation)
{
    close_peer(navigation);
    if (navigation->server >= 0) close(navigation->server);
    navigation->server = -1;
    if (*navigation->address) unlink(navigation->address);
    if (*navigation->directory) rmdir(navigation->directory);
    free(navigation->data);
    navigation->address[0] = navigation->directory[0] = 0;
    navigation->data = NULL;
    navigation->capacity = 0;
}

void navigation_accept(Navigation *navigation, int64_t now)
{
    int peer = accept(navigation->server, NULL, NULL);
    if (peer < 0) return;
    if (navigation->peer >= 0 || fcntl(peer, F_SETFD, FD_CLOEXEC) < 0 ||
        fcntl(peer, F_SETFL, O_NONBLOCK) < 0) {
        close(peer);
        return;
    }
#ifdef SO_NOSIGPIPE
    const int no_signal = 1;
    setsockopt(peer, SOL_SOCKET, SO_NOSIGPIPE, &no_signal, sizeof no_signal);
#endif
    navigation->peer = peer;
    navigation->deadline = now + 5000;
}

void navigation_reply(Navigation *navigation, bool okay, bool lease)
{
    char result = okay ? '0' : '1';
    if (navigation->peer < 0) return;
    struct iovec data = { .iov_base = &result, .iov_len = 1 };
    union { struct cmsghdr alignment; char bytes[CMSG_SPACE(2 * sizeof(int))]; } control = {0};
    struct msghdr message = { .msg_iov = &data, .msg_iovlen = 1 };
    if (okay && lease) {
        const int console[] = {STDIN_FILENO, STDOUT_FILENO};
        message.msg_control = control.bytes;
        message.msg_controllen = sizeof control.bytes;
        struct cmsghdr *header = CMSG_FIRSTHDR(&message);
        header->cmsg_level = SOL_SOCKET;
        header->cmsg_type = SCM_RIGHTS;
        header->cmsg_len = CMSG_LEN(sizeof console);
        memcpy(CMSG_DATA(header), console, sizeof console);
    }
    if (sendmsg(navigation->peer, &message, MSG_NOSIGNAL) == 1 && lease && okay) {
        navigation->leased = true;
        navigation->size = 0;
    } else close_peer(navigation);
}

static bool parse_request(Navigation *navigation, NavigationRequest *request)
{
    const char *data = navigation->data;
    if (navigation->size < 5 || data[1] || !strchr("opc", data[0]) || !data[0]) return false;
    char *end;
    errno = 0;
    unsigned long tab = strtoul(data + 2, &end, 10);
    if (!tab || !end || *end || errno) return false;
    request->action = data[0];
    request->tab = tab;
    for (const char *path = end + 1; *path; path += strlen(path) + 1)
        if (*path != '/' || !strings_add(&request->paths, path)) return false;
    return data[0] == 'c' ? request->paths.count == 0 :
           data[0] == 'o' ? request->paths.count == 1 : request->paths.count > 0;
}

bool navigation_read(Navigation *navigation, NavigationRequest *request, int64_t now)
{
    if (navigation->peer < 0) return false;
    if (!navigation->leased && now >= navigation->deadline) {
        close_peer(navigation);
        return false;
    }
    char buffer[8192];
    ssize_t received = recv(navigation->peer, buffer, sizeof buffer, 0);
    if (received < 0 && (errno == EAGAIN || errno == EWOULDBLOCK || errno == EINTR)) return false;
    if (received <= 0 || navigation->leased) {
        close_peer(navigation);
        return false;
    }
    size_t size = navigation->size + (size_t)received;
    if (size > NAVIGATION_LIMIT) {
        navigation_reply(navigation, false, false);
        return false;
    }
    if (size > navigation->capacity) {
        size_t capacity = navigation->capacity * 2;
        if (capacity < size) capacity = size;
        char *data = realloc(navigation->data, capacity);
        if (!data) {
            navigation_reply(navigation, false, false);
            return false;
        }
        navigation->data = data;
        navigation->capacity = capacity;
    }
    memcpy(navigation->data + navigation->size, buffer, (size_t)received);
    navigation->size = size;
    if (size < 2 || navigation->data[size - 1] || navigation->data[size - 2]) return false;
    if (parse_request(navigation, request)) return true;
    strings_clear(&request->paths);
    navigation_reply(navigation, false, false);
    return false;
}

const char *navigation_address(void)
{
    const char *address = getenv("YHWH_TTY_SOCKET");
    return address && !strncmp(address, "/tmp/yhwh-workspace.", sizeof "/tmp/yhwh-workspace." - 1) ? address : NULL;
}

static bool send_all(int fd, const char *bytes, size_t size)
{
    while (size) {
        ssize_t written = send(fd, bytes, size, MSG_NOSIGNAL);
        if (written < 0 && errno == EINTR) continue;
        if (written <= 0) return false;
        size -= (size_t)written;
        bytes += written;
    }
    return true;
}

int navigation_send(char action, const Strings *paths, int display[2])
{
    const char *filename = navigation_address();
    const char *tab = getenv("YHWH_TAB");
    struct sockaddr_un address = { .sun_family = AF_UNIX };
    if (!filename || !tab || strlen(filename) >= sizeof address.sun_path) {
        errno = EINVAL;
        return -1;
    }
    strcpy(address.sun_path, filename);
    int fd = unix_socket();
    if (fd < 0) return -1;
    struct timeval timeout = { .tv_sec = 5 };
    setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &timeout, sizeof timeout);
    setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &timeout, sizeof timeout);
    const char operation[] = { action, 0 };
    bool okay = !connect(fd, (struct sockaddr *)&address, sizeof address) &&
        send_all(fd, operation, sizeof operation) && send_all(fd, tab, strlen(tab) + 1);
    if (paths) for (size_t i = 0; okay && i < paths->count; ++i)
        okay = send_all(fd, paths->items[i], strlen(paths->items[i]) + 1);
    char reply = 0;
    struct iovec data = { .iov_base = &reply, .iov_len = 1 };
    union { struct cmsghdr alignment; char bytes[CMSG_SPACE(2 * sizeof(int))]; } control = {0};
    struct msghdr message = { .msg_iov = &data, .msg_iovlen = 1, .msg_control = control.bytes,
        .msg_controllen = sizeof control.bytes };
    if (okay && send_all(fd, "", 1) && recvmsg(fd, &message, 0) == 1) {
        struct cmsghdr *header = CMSG_FIRSTHDR(&message);
        bool got_display = header && header->cmsg_level == SOL_SOCKET && header->cmsg_type == SCM_RIGHTS &&
            header->cmsg_len == CMSG_LEN(2 * sizeof(int));
        if (got_display) {
            int console[2];
            memcpy(console, CMSG_DATA(header), sizeof console);
            if (display && reply == '0') {
                memcpy(display, console, sizeof console);
                return fd;
            }
            close(console[0]);
            close(console[1]);
        } else if (reply == '0' && !display) return fd;
        errno = EINVAL;
    }
    int error = errno ? errno : EIO;
    close(fd);
    errno = error;
    return -1;
}
