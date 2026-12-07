#ifndef SHDI_CONFIG_H
#define SHDI_CONFIG_H

#include <stdbool.h>
#include <stddef.h>

struct ShdiBinding {
    char *combo;
    char *scope;
    char *action;
    char *executable;
    bool from_home;
};

struct ShdiSetting {
    char *name;
    char *value;
};

struct ShdiConfig {
    struct ShdiBinding *bindings;
    size_t binding_count;
    struct ShdiSetting *settings;
    size_t setting_count;
};

bool shdi_config_load(struct ShdiConfig *config, const char *root, const char *cwd);
void shdi_config_free(struct ShdiConfig *config);
const char *shdi_config_value(const struct ShdiConfig *config, const char *name);
bool shdi_config_bool(const struct ShdiConfig *config, const char *name, bool fallback);
int shdi_config_integer(const struct ShdiConfig *config, const char *name, int fallback, int min, int max);

const struct ShdiBinding *shdi_binding_entry(const struct ShdiConfig *config,
                                             const char *combo, const char *scope);
const char *shdi_binding(const struct ShdiConfig *config, const char *combo, const char *scope);

#endif
