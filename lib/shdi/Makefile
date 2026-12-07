.DEFAULT_GOAL := all
BUILD ?= ../../var/tmp/yhwh/shdi
PYTHON ?= python3
PKG_CONFIG ?= pkg-config
CFLAGS ?= -O2 -Wall -Wextra
SHDI_RASTER ?= auto
SHDI_KMS ?= 1

SOURCES := main.c layout.c backdrop.c input.c screen.c files.c document.c content.c terminal.c config.c raster.c record.c navigation.c
HEADERS := $(wildcard *.h)
SHDI_LIBS := -lm
SYSTEM := $(shell uname -s)
PRESENTATION := text
ifneq ($(filter $(SYSTEM),Linux FreeBSD OpenBSD NetBSD DragonFly),)
SHDI_LIBS += -lutil
endif

# A normal build needs a C compiler and a POSIX host. FreeType adds the
# optional pixel backends, and the Linux backend reuses the existing KMS code.
ifneq ($(SHDI_RASTER),0)
FREETYPE_CFLAGS ?= $(shell $(PKG_CONFIG) --cflags freetype2 2>/dev/null)
FREETYPE_LIBS ?= $(shell $(PKG_CONFIG) --libs freetype2 2>/dev/null)
ifneq ($(strip $(FREETYPE_LIBS)),)
PRESENTATION := raster
SHDI_CPPFLAGS += -DSHDI_HAVE_FREETYPE $(FREETYPE_CFLAGS)
SHDI_LIBS += $(FREETYPE_LIBS)
ifeq ($(SYSTEM):$(SHDI_KMS),Linux:1)
PRESENTATION := drm
SHDI_CPPFLAGS += -DSHDI_HAVE_KMS
SOURCES += ../shaddai/shaddai/kms.c
HEADERS += ../shaddai/shaddai/drm_uapi.h
endif
else ifeq ($(SHDI_RASTER),1)
$(error FreeType development files were requested. Install them or enter make shdi-nix-shell)
endif
endif

PROGRAM := $(BUILD)/$(PRESENTATION)/shdi

.PHONY: all program check
all: $(PROGRAM)
	@if [ "$(PRESENTATION)/shdi" != "$$(readlink "$(BUILD)/shdi" 2>/dev/null)" ]; then \
	    set -e; temporary="$(BUILD)/.shdi.$$$$"; trap 'rm -f -- "$$temporary"' EXIT; \
	    ln -s "$(PRESENTATION)/shdi" "$$temporary"; \
	    mv -f "$$temporary" "$(BUILD)/shdi"; \
	fi

program: $(PROGRAM)
	@printf '%s\n' '$(abspath $(PROGRAM))'

$(PROGRAM): $(SOURCES) $(HEADERS) Makefile
	@mkdir -p "$(dir $@)"
	@set -e; temporary="$@.$$$$"; trap 'rm -f -- "$$temporary"' EXIT; \
	    $(CC) $(CPPFLAGS) $(SHDI_CPPFLAGS) $(CFLAGS) -std=c17 $(LDFLAGS) \
	        -o "$$temporary" $(SOURCES) $(SHDI_LIBS) $(LDLIBS); \
	    mv -f "$$temporary" "$@"

check: all
	SHDI_CHECK_PRESENTATION=$(PRESENTATION) $(PYTHON) -m unittest discover -s tests -v
