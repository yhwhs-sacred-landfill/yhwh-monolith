.DEFAULT_GOAL := run

PKG := shaddai
NODE ?= node
PYTHON ?= python3
CFLAGS ?= -O2 -Wall -Wextra
PIP = "$(PYTHON)" -m pip
TEST_PYTHON = $(or $(SHADDAI_PYTHON),$(wildcard .venv/bin/python),$(PYTHON))
LAUNCHER := ../../bin/shaddai

export PREFIX DESTDIR

.PHONY: run deps python-develop develop build check install uninstall clean dist twine push-test pull-test push-prod pull-prod

run:
	$(LAUNCHER) $(ARGS)

ifeq ($(SHADDAI_PYTHON),)
deps: .venv/.ready
endif

.venv/.ready: pyproject.toml shaddai/__init__.py
	"$(PYTHON)" -m venv --system-site-packages .venv
	.venv/bin/python -c 'import prompt_toolkit, pyte, pygments; from PIL import ImageFont; ImageFont.load_default(size=12)' || $(MAKE) python-develop PYTHON=.venv/bin/python
	touch "$@"

python-develop:
	$(PIP) install -e .

build: build/shaddai-console

ifeq ($(shell uname -s),Linux)
build: build/shaddai-pixels.so

build/shaddai-pixels.so: shaddai/pixels.c shaddai/kms.c shaddai/drm_uapi.h
	mkdir -p build
	@set -e; temporary="$@.$$$$"; trap 'rm -f "$$temporary"' EXIT; \
	$(CC) $(CPPFLAGS) $(CFLAGS) $(LDFLAGS) -std=c99 -fPIC -shared -o "$$temporary" $(filter %.c,$^) $(LDLIBS); \
	mv -f "$$temporary" "$@"
endif

build/shaddai-console: console.c
	mkdir -p build
	@set -e; temporary="$@.$$$$"; trap 'rm -f "$$temporary"' EXIT; \
	$(CC) $(CPPFLAGS) $(CFLAGS) $(LDFLAGS) -o "$$temporary" "$<" $(LDLIBS); \
	mv -f "$$temporary" "$@"

check: build
	$(LAUNCHER) --doctor
	PYTHONPATH=. "$(TEST_PYTHON)" -m unittest discover -s tests -v

ifeq ($(shell uname -s),Linux)
install develop: build
endif
install develop uninstall:
	$(NODE) ../../src/tools/prefix.cjs $@ '' tty

clean:
	rm -rf build dist

dist:
	$(PIP) install build
	rm -rf dist
	"$(PYTHON)" -m build

push-test: repository = testpypi
push-prod: repository = pypi
push-test push-prod: twine
	"$(PYTHON)" -m twine upload --repository $(repository) dist/*.whl dist/*.tar.gz

twine:
	$(PIP) install twine

pull-test:
	@set -e; \
	wheels=$$(mktemp -d); \
	trap 'rm -rf "$$wheels"' EXIT; \
	$(PIP) download --index-url https://test.pypi.org/simple/ --no-deps --only-binary=:all: --dest "$$wheels" $(PKG); \
	$(PIP) install "$$wheels"/*.whl

pull-prod:
	$(PIP) install --upgrade $(PKG)
