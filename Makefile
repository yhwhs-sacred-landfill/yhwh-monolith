.DEFAULT_GOAL := yhwh
ROOT := $(abspath $(dir $(lastword $(MAKEFILE_LIST))))
WORKSPACE ?= $(CURDIR)
NODE ?= node
PYTHON ?= python3
ifneq ($(wildcard $(ROOT)/../../../ports.mk),)
IX_HOME ?= $(abspath $(ROOT)/../../..)
else ifneq ($(wildcard $(HOME)/src/doubleunix/root/ports.mk),)
IX_HOME ?= $(HOME)/src/doubleunix/root
endif
export PREFIX DESTDIR
ADB ?= adb
export YHWH_ANDROID_SIDE_BY_SIDE ?= 0
export YHWH_NODE := $(shell command -v $(NODE))
.PHONY: open yhwh help deps build run develop install uninstall check test test-ui three three-build three-check obsidian obsidian-build obsidian-check obsidian-install company company-check clean package nix-shell
help:
	@cat "$(ROOT)/etc/make-help.txt"
src/node_modules/.package-lock.json: src/package.json src/package-lock.json
	npm --prefix src ci --include=dev
	touch "$@"
deps: src/node_modules/.package-lock.json
build: deps
	$(NODE) src/tools/build.cjs

.PHONY: app open-app
app open-app open: yhwh

yhwh: deps
	$(NODE) src/tools/build.cjs default
	cd "$(WORKSPACE)" && "$(ROOT)/bin/yhwh" open default $(if $(THEME),--theme "$(THEME)",)
run:
	cd "$(WORKSPACE)" && "$(ROOT)/bin/yhwh" open default
develop install: build
develop:
	$(NODE) src/tools/prefix.cjs develop '' shared
ifeq ($(PORT_INSTALL),1)
install:
	@test -n "$(PREFIX)" || { printf '%s\n' 'Set PREFIX for a port installation.' >&2; exit 1; }
	@launcher="$(DESTDIR)$(PREFIX)/bin/yhwh-el"; \
	    if { test -e "$$launcher" || test -L "$$launcher"; } && \
	        test "$$(readlink "$$launcher")" != '../lib/hello/YHWH/bin/yhwh-default'; then \
	        printf '%s\n' "Cannot replace $$launcher" >&2; exit 1; \
	    fi
	$(NODE) src/tools/prefix.cjs install "$(DESTDIR)$(PREFIX)/lib/hello/YHWH" shared
	install -d "$(DESTDIR)$(PREFIX)/bin"
	@test "$$(readlink "$(DESTDIR)$(PREFIX)/bin/yhwh-el")" = '../lib/hello/YHWH/bin/yhwh-default' || \
	    ln -sT ../lib/hello/YHWH/bin/yhwh-default "$(DESTDIR)$(PREFIX)/bin/yhwh-el"
else
install:
	$(NODE) src/tools/prefix.cjs install '' shared
endif
uninstall:
	$(NODE) src/tools/prefix.cjs uninstall '' shared

.PHONY: world-develop world-install world-uninstall
world-develop world-install: build
	$(NODE) src/tools/prefix.cjs $(patsubst world-%,%,$@)
	$(NODE) src/tools/desktop.cjs $(patsubst world-%,%,$@)
world-uninstall:
	$(NODE) src/tools/prefix.cjs uninstall
	$(NODE) src/tools/desktop.cjs uninstall
check: verify-deps
	$(NODE) src/tools/build.cjs
	$(MAKE) test
	$(NODE) src/yhwh-mobile/test/ui.cjs
	$(NODE) src/tools/default/headless.cjs src/yhwh-default/test/ui.cjs src/yhwh-default/test/window-close-ui.cjs src/yhwh-default/test/keys-ui.cjs src/yhwh-default/test/desktop-tabs-ui.cjs src/yhwh-three/test/ui.cjs src/yhwh-default/test/initial-ui.cjs
test: verify-deps
	$(NODE) --test src/test/*.test.cjs
	$(NODE) --test src/yhwh-default/test/*.test.cjs
	$(NODE) --test src/yhwh-three/test/*.test.cjs
	$(NODE) --test src/yhwh-mobile/test/*.test.cjs
	npm --prefix src/yhwh-obsidian run check
	npm --prefix src/yhwh-obsidian test
	$(MAKE) company-check
ifeq ($(shell uname -s),Linux)
	$(MAKE) shdi-check
endif
test-ui: build
	$(NODE) src/yhwh-default/test/ui.cjs
	$(NODE) src/yhwh-default/test/window-close-ui.cjs
	$(NODE) src/yhwh-default/test/keys-ui.cjs
	$(NODE) src/yhwh-default/test/desktop-tabs-ui.cjs
	$(NODE) src/yhwh-three/test/ui.cjs
three-build: deps
	$(NODE) src/tools/build.cjs three
three: three-build
	cd "$(WORKSPACE)" && "$(ROOT)/bin/yhwh" open three $(if $(OPEN),"$(OPEN)",)
three-check: three-build
	$(NODE) --test src/yhwh-three/test/*.test.cjs
	$(NODE) src/tools/default/headless.cjs src/yhwh-three/test/ui.cjs
.PHONY: sinammon sinammon-build sinammon-install sinammon-check sinnamon sinnamon-install
sinammon-build: deps
	$(NODE) src/tools/build.cjs sinammon
sinammon: deps
	cd "$(WORKSPACE)" && "$(ROOT)/bin/sinammon" $(if $(OPEN),-- "$(OPEN)",)
sinammon-install: sinammon-build
	./bin/sinammon --check-runtime
	$(NODE) src/tools/gtk/install.cjs
sinnamon: sinammon
sinnamon-install: sinammon-install
sinammon-check: sinammon-build
	./bin/sinammon --check-runtime
	$(NODE) --test src/yhwh-sinammon/test/*.test.cjs
obsidian:
	./bin/yhwh-obsidian --help
obsidian-build: deps
	$(NODE) src/tools/build.cjs obsidian
obsidian-check: verify-deps
	npm --prefix src/yhwh-obsidian run check
	npm --prefix src/yhwh-obsidian test
obsidian-install: obsidian-build
	@test -n "$(VAULT)" || { printf '%s\n' 'Use VAULT=/path/to/vault'; exit 1; }
	cd "$(WORKSPACE)" && "$(ROOT)/bin/yhwh-obsidian" install "$(VAULT)"
company: deps
	$(NODE) src/tools/company/start.cjs
company-check: verify-deps
	npm --prefix src/company test
clean:
	rm -rf var/tmp/yhwh
package: build
	$(NODE) src/tools/prefix.cjs package

.PHONY: pypi push-test push-prod pull-test pull-prod
PYPI_VERSION = $(shell $(NODE) -p 'require("./src/package.json").version')
PYPI_ARTIFACTS = dist/yhwh-$(PYPI_VERSION)-py3-none-any.whl dist/yhwh-$(PYPI_VERSION).tar.gz
pypi: deps
	$(NODE) src/tools/pypi.cjs "$(PYTHON)"
push-test: pypi
	"$(PYTHON)" -m twine upload --repository testpypi $(PYPI_ARTIFACTS)
push-prod: pypi
	"$(PYTHON)" -m twine upload --repository pypi $(PYPI_ARTIFACTS)
pull-test:
	@set -e; \
	wheels=$$(mktemp -d); \
	trap 'rm -rf "$$wheels"' EXIT; \
	$(PYTHON) -m pip download --index-url https://test.pypi.org/simple/ --no-deps --only-binary=:all: --dest "$$wheels" "yhwh==$(PYPI_VERSION)"; \
	$(PYTHON) -m pip install --upgrade "$$wheels"/*.whl
pull-prod:
	$(PYTHON) -m pip install --upgrade yhwh
nix-shell:
	nix-shell src/yhwh-default/shell.nix

.PHONY: verify-deps
verify-deps:
	@cd src && $(NODE) -e 'try { require.resolve("esbuild"); require.resolve("@inquirer/prompts"); } catch { console.error("Dependencies missing. Run make deps first."); process.exit(1); }'

.PHONY: mobile-build mobile-sync mobile-check android android-apk android-run android-studio open-android ios open-ios
mobile-build: deps
	$(NODE) src/tools/build.cjs mobile
mobile-sync: mobile-build
	cd src && ./node_modules/.bin/cap sync
mobile-check: mobile-build
	$(NODE) --test src/test/initial.test.cjs
	$(NODE) --test src/yhwh-mobile/test/*.test.cjs
	$(NODE) src/yhwh-mobile/test/ui.cjs
android: android-apk

open-android: android-run

android-studio: deps
	$(NODE) src/tools/mobile/prepare.cjs android sync
	cd src && ./node_modules/.bin/cap open android
android-apk: deps
	$(NODE) src/tools/mobile/prepare.cjs android sync
	@# When no SDK is configured on NixOS, supply JDK, SDK, and its native aapt2.
	@# The shared UI is already freshly built, synced and verified above.
	@if [ -f /etc/NIXOS ] && [ -z "$${ANDROID_HOME}$${ANDROID_SDK_ROOT}" ]; then \
		cd src/yhwh-mobile/android && nix-shell ../shell.nix --run './gradlew assembleDebug -x :app:prepareYhwhWeb'; \
	else \
		cd src/yhwh-mobile/android && ./gradlew assembleDebug -x :app:prepareYhwhWeb; \
	fi
	cp src/yhwh-mobile/android/app/build/outputs/apk/debug/app-debug.apk var/tmp/yhwh/mobile/yhwh$(if $(filter 1,$(YHWH_ANDROID_SIDE_BY_SIDE)),-dev)-debug.apk
android-run:
	+@lib/yhwh/android-run "$(ADB)" $(MAKE) android-apk
ios: mobile-build
	cd src && ./node_modules/.bin/cap sync ios

open-ios: ios
	cd src && ./node_modules/.bin/cap open ios

.PHONY: health-apk health-install health-check
health-apk: health-task := assembleDebug
health-check: health-task := testDebugUnitTest
health-apk health-check:
	@if [ -f /etc/NIXOS ] && [ -z "$${ANDROID_HOME}$${ANDROID_SDK_ROOT}" ]; then \
		cd src/yhwh-health && nix-shell ../yhwh-mobile/shell.nix --run '../yhwh-mobile/android/gradlew $(health-task)'; \
	else \
		cd src/yhwh-health && ../yhwh-mobile/android/gradlew $(health-task); \
	fi
	@if [ "$(health-task)" = assembleDebug ]; then \
		mkdir -p var/tmp/yhwh/health && \
		cp src/yhwh-health/build/outputs/apk/debug/yhwh-health-debug.apk var/tmp/yhwh/health/; \
	fi
health-install:
	"$(ADB)" install -r var/tmp/yhwh/health/yhwh-health-debug.apk

.PHONY: ten-is-time-apk ten-is-time-install ten-is-time-check
ten-is-time-apk: ten-is-time-task := assembleDebug
ten-is-time-check: ten-is-time-task := testDebugUnitTest lintDebug
ten-is-time-apk ten-is-time-check:
	@if [ -f /etc/NIXOS ] && [ -z "$${ANDROID_HOME}$${ANDROID_SDK_ROOT}" ]; then \
		cd src/ten-is-time && nix-shell ../yhwh-mobile/shell.nix --run '../yhwh-mobile/android/gradlew $(ten-is-time-task)'; \
	else \
		cd src/ten-is-time && ../yhwh-mobile/android/gradlew $(ten-is-time-task); \
	fi
	@if [ "$(ten-is-time-task)" = assembleDebug ]; then \
		mkdir -p var/tmp/yhwh/ten-is-time && \
		cp src/ten-is-time/build/outputs/apk/debug/ten-is-time-debug.apk var/tmp/yhwh/ten-is-time/; \
	fi
ten-is-time-install: ten-is-time-apk
	"$(ADB)" install -r var/tmp/yhwh/ten-is-time/ten-is-time-debug.apk

.PHONY: tty tty-build tty-check world chroot
tty-build:
	+@MAKE="$(MAKE)" "$(ROOT)/lib/shdi/launch" shaddai --build-native
tty:
	cd "$(WORKSPACE)" && YHWH_HOME="$${YHWH_HOME:-$(ROOT)}" \
	    "$(ROOT)/bin/shaddai" $(if $(OPEN),-- "$(OPEN)")
tty-check: shdi-check

.PHONY: shdi shdi-build shdi-check shdi-nix-shell
shdi:
	cd "$(WORKSPACE)" && "$(ROOT)/bin/shdi" $(if $(OPEN),-- "$(OPEN)")
shdi-build: tty-build
shdi-check:
	+@MAKE="$(MAKE)" "$(ROOT)/lib/shdi/launch" shdi --check-native
shdi-nix-shell:
	nix-shell lib/shdi/shell.nix

world chroot:
ifneq ($(strip $(IX_HOME)),)
	+$(MAKE) -C "$(IX_HOME)" $@
else
	@exec sinai $@
endif

.PHONY: nsh universe bootstrap-check bootstrap-chroot bootstrap-chroot-lord bootstrap-qemu bootstrap-qemu-lord bootstrap-lord bootstrap-generate bootstrap-independent
nsh universe:
	+@$(MAKE) -C "$(ROOT)/../zan" $@
bootstrap-check bootstrap-chroot bootstrap-chroot-lord bootstrap-qemu bootstrap-qemu-lord bootstrap-lord bootstrap-generate bootstrap-independent:
	+@$(MAKE) -C "$(ROOT)/../zan/src/bootstrap" $(@:bootstrap-%=%)


.PHONY: db
db: ; @cat -- README.md
