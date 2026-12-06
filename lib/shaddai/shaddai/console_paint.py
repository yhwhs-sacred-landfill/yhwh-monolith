"""Rasterize the workspace's character grid into a full-color console frame."""

from functools import lru_cache
from itertools import groupby
from math import cos, pi, sin
import subprocess

from PIL import Image, ImageDraw, ImageFont
from prompt_toolkit.data_structures import Size
from prompt_toolkit.enums import EditingMode
from prompt_toolkit.key_binding.vi_state import InputMode
from prompt_toolkit.layout.screen import Char
from prompt_toolkit.output.vt100 import ANSI_COLORS_TO_RGB
from prompt_toolkit.styles import Style, merge_styles


INK = "#d8e8f2"
FIELD = "#0b1726"
SIDEBAR = "#102432"
TERMINAL = "#081320"
BAR = "#142d3d"
ACTIVE = "#205a65"
SELECTION = "#613b48"
ACCENT = "#7ce8e0"
CORAL = "#ffb49a"
EMPTY_CELL = Char("")

PALETTE = Style.from_dict({
    "": f"{INK} bg:{FIELD}",
    "sidebar": f"bg:{SIDEBAR}",
    "terminal": f"bg:{TERMINAL} #d3e7f1",
    "bar": f"bg:{BAR} #b9cfdc",
    "active": f"bg:{ACTIVE} #ecfff8 bold",
    "selected": f"bg:{SELECTION} #fff0e9 bold noreverse",
    "heading": f"{ACCENT} bold",
    "folder": "#9ad9ed",
    "media": "#b6e6a8",
    "muted": "#9bb6c9",
    "divider": "#315061",
    "attention": "bg:#632f40 #ffe4cd bold",
    "line-number": "#84a3b9",
    "h1": f"{CORAL} bold",
    "h2": "#a5daff bold",
    "h3": "#e7cb9b bold",
    "h4": "#a8ddb0 bold",
    "h5": "#d3cae9 bold",
    "h6": "#a7bbcf bold",
    "scrollbar.background": "bg:#102432",
    "scrollbar.button": f"bg:{ACTIVE}",
    "completion-menu.completion": "bg:#1c3649 #e0f0f6",
    "completion-menu.completion.current": f"bg:{SELECTION} #fff0e9 bold",
})


@lru_cache(maxsize=64)
def font(size, family, fallback):
    try:
        match = subprocess.run(["fc-match", "-f", "%{file}", family], capture_output=True,
                               text=True, check=True, timeout=2).stdout
        return ImageFont.truetype(match, size)
    except (OSError, ValueError, subprocess.SubprocessError):
        try:
            return ImageFont.truetype(fallback, size)
        except OSError:
            return ImageFont.load_default(size=size)


def color(value, default):
    if not value or value == "ansidefault":
        return default
    if value in ANSI_COLORS_TO_RGB:
        return ANSI_COLORS_TO_RGB[value]
    return f"#{value}"


@lru_cache(maxsize=16)
def cursor_sprite(height, palette):
    width = round(height * 0.73)
    scale = height * 4 / 26
    sprite = Image.new("RGBA", (4 * width, 4 * height))
    draw = ImageDraw.Draw(sprite)
    arrow = [(0, 0), (0, 20), (5, 15), (10, 24), (14, 22), (9, 13), (17, 13)]
    outline = [(round(x * scale), round(y * scale)) for x, y in arrow]
    draw.polygon([(x + 4, y + 4) for x, y in outline], fill=(0, 0, 0, 120))
    draw.polygon(outline, fill=ACCENT if palette else "#efefef", outline="#0a1624", width=round(scale))
    return sprite.resize((width, height), Image.Resampling.LANCZOS)


class ConsolePaint:
    def __init__(self, width, height, *, grid=None, max_grid=None):
        self.width, self.height = width, height
        if grid:
            self.font_size = max(5, min(30, height * 3 // (4 * grid.rows), width * 3 // (2 * grid.columns)))
        else:
            self.font_size = max(13, min(72, round(height * 0.022)))
        self.regular = font(self.font_size, "IBM Plex Mono:style=Regular", "DejaVuSansMono.ttf")
        self.bold = font(self.font_size, "IBM Plex Mono:style=Bold", "DejaVuSansMono-Bold.ttf")
        self.italic = font(self.font_size, "IBM Plex Mono:style=Italic", "DejaVuSansMono-Oblique.ttf")
        self.symbols = font(self.font_size, "DejaVu Sans Mono", "DejaVuSansMono.ttf")
        self.wide = font(self.font_size, ":lang=zh-cn", "DejaVuSans.ttf")
        self.missing = {face: bytes(face.getmask("\uffff")) for face in
                        (self.regular, self.bold, self.italic, self.symbols, self.wide)}
        self.cell_width = max(1, round(self.regular.getlength("M")))
        text_height = self.font_size + max(5, self.font_size // 3)
        self.cell_height = text_height
        gutter = max(12, height // 45)
        if grid:
            rows, columns = grid
            self.cell_width = max(1, width // columns)
            self.cell_height = max(1, height // rows)
        else:
            columns = max(1, (width - 2 * gutter) // self.cell_width)
            rows = max(1, (height - 2 * gutter) // self.cell_height)
            if max_grid:
                columns = min(columns, max_grid.columns)
                rows = min(rows, max_grid.rows)
                self.cell_width = max(self.cell_width, (width - 2 * gutter) // columns)
                self.cell_height = max(self.cell_height, (height - 2 * gutter) // rows)
        ascent, descent = self.regular.getmetrics()
        self.baseline = ((text_height if grid else self.cell_height) + ascent - descent) // 2
        self.size = Size(rows=rows, columns=columns)
        self.left = (width - columns * self.cell_width) // 2
        self.top = (height - rows * self.cell_height) // 2
        self.right, self.bottom = self.cell_position(columns, rows)
        self.backdrop = self.draw_backdrop()
        self.glyph = lru_cache(maxsize=2048)(self.draw_glyph)
        self.style = None
        self.style_hash = None
        self.styles = {}

    def cell_position(self, x, y):
        return self.left + x * self.cell_width, self.top + y * self.cell_height

    def draw_backdrop(self):
        frame = Image.new("RGB", (self.width, self.height))
        draw = ImageDraw.Draw(frame)
        for y in range(self.height):
            lift = round(10 * (1 - abs(2 * y / self.height - 1)))
            draw.line((0, y, self.width, y), fill=(7, 16 + lift, 28 + lift))

        left, top, right, bottom = self.left, self.top, self.right, self.bottom
        pitch = self.cell_width * 8
        for x in range(left, right, pitch):
            draw.line((x, top, x, bottom), fill="#132b3b")
        for y in range(top, bottom, self.cell_height * 3):
            draw.line((left, y, right, y), fill="#132b3b")

        # A quiet instrument grid under the editor remains readable behind text.
        center_x, center_y = left + (right - left) * 4 // 5, top + (bottom - top) * 2 // 5
        extent = min(self.height // 3, (right - left) // 4)
        dial = (center_x - extent, center_y - extent, center_x + extent, center_y + extent)
        glow = ImageDraw.Draw(frame, "RGBA")
        for angle in range(208, 244, 2):
            glow.pieslice(dial, angle, angle + 3, fill=(47, 125, 140, angle - 205))
        for radius in range(pitch, max(pitch, extent), pitch):
            draw.arc((center_x - radius, center_y - radius, center_x + radius, center_y + radius),
                     0, 360, fill="#1b3447")
        for tick in range(48):
            angle = tick * pi / 24
            inner = extent - (10 if tick % 4 == 0 else 4)
            start = (center_x + inner * cos(angle), center_y + inner * sin(angle))
            end = (center_x + extent * cos(angle), center_y + extent * sin(angle))
            draw.line((start, end), fill="#234256")
        draw.arc(dial, 195, 258, fill="#326276", width=2)
        draw.arc(dial, 37, 73, fill="#694c52", width=2)
        for orbit, angle in ((extent, 0.29 * pi), (pitch, 1.78 * pi), (pitch * 2, 1.22 * pi)):
            x, y = center_x + orbit * cos(angle), center_y + orbit * sin(angle)
            draw.ellipse((x - 2, y - 2, x + 2, y + 2), fill="#426f83")
        draw.line((center_x - 7, center_y, center_x + 7, center_y), fill="#285366")
        draw.line((center_x, center_y - 7, center_x, center_y + 7), fill="#285366")

        draw.rectangle((left - 2, top - 2, right + 1, bottom + 1), outline="#416579")
        span = min(pitch, (right - left) // 4)
        for x, x_dir in ((left - 3, 1), (right + 2, -1)):
            for y, y_dir in ((top - 3, 1), (bottom + 2, -1)):
                draw.line((x, y + y_dir * 8, x, y, x + x_dir * span, y), fill=ACCENT, width=2)

        # The edge lighting and ticks are independent of terminal cell artwork.
        for n in range(6):
            x = left + n * 9
            draw.line((x, top - 9, x + 4, top - 9), fill=CORAL if n < 2 else "#416579", width=2)
        draw.line((right - span, bottom + 8, right - 7, bottom + 8, right, bottom + 3), fill=CORAL, width=2)
        return frame

    def draw_glyph(self, text, cells, bold, italic):
        width, height = cells * self.cell_width, self.cell_height
        mask = Image.new("L", (width, height))
        draw = ImageDraw.Draw(mask)
        if text in ("▀", "▄", "█", "▌", "▐", "│", "─", "━"):
            boxes = {
                "▀": (0, 0, width - 1, height // 2 - 1),
                "▄": (0, height // 2, width - 1, height - 1),
                "█": (0, 0, width - 1, height - 1),
                "▌": (0, 0, width // 2 - 1, height - 1),
                "▐": (width // 2, 0, width - 1, height - 1),
                "│": (width // 2, 0, width // 2, height - 1),
                "─": (0, height // 2, width - 1, height // 2),
                "━": (0, height // 2, width - 1, height // 2 + 1),
            }
            draw.rectangle(boxes[text], fill=255)
        else:
            face = self.bold if bold else self.italic if italic else self.regular
            if not text.isascii() and bytes(face.getmask(text)) == self.missing[face]:
                face = next((fallback for fallback in (self.symbols, self.wide)
                             if bytes(fallback.getmask(text)) != self.missing[fallback]), face)
            draw.text((width / 2, self.baseline), text, font=face, anchor="ms", fill=255)
        return mask

    def cell_style(self, style, transform, palette):
        if style not in self.styles:
            attr = transform.transform_attrs(self.style.get_attrs_for_style_str(style))
            fg = color(attr.color, INK if palette else "#efefef")
            bg = color(attr.bgcolor, FIELD if palette else "#101010")
            if attr.reverse:
                fg, bg = bg, fg
            self.styles[style] = fg, bg, attr
        return self.styles[style]

    def prepare(self, app, palette):
        current = app.renderer.style
        transform = app.style_transformation
        style_hash = current.invalidation_hash(), transform.invalidation_hash(), palette
        if style_hash != self.style_hash or len(self.styles) > 4096:
            self.style = merge_styles([current, PALETTE]) if palette else current
            self.style_hash = style_hash
            self.styles.clear()

        foreground, background, _ = self.cell_style("", transform, palette)
        screen = app.renderer.last_rendered_screen
        return screen, transform, background, self.details(app, screen, foreground, palette)

    def row(self, screen, y):
        if screen is None or y >= screen.height:
            return ()
        row = screen.data_buffer.get(y, {})
        return tuple(row.get(x, EMPTY_CELL) for x in range(self.size.columns))

    def paint_rows(self, frame, draw, rows, first, top, transform, background, palette):
        for y, row in enumerate(rows, first):
            y0 = self.top + y * self.cell_height - top
            y1 = y0 + self.cell_height
            cells = [(x, cell, *self.cell_style(cell.style, transform, palette))
                     for x, cell in enumerate(row) if cell is not EMPTY_CELL]
            for bg, group in groupby(cells, key=lambda item: item[3]):
                if bg == background:
                    continue
                items = list(group)
                x0 = self.left + items[0][0] * self.cell_width
                x1 = self.left + (items[-1][0] + 1) * self.cell_width
                if palette and bg in (ACTIVE, SELECTION):
                    draw.rounded_rectangle((x0, y0 + 2, x1 - 1, y1 - 2), radius=4, fill=bg)
                    draw.line((x0 + 4, y1 - 2, x1 - 5, y1 - 2), fill=ACCENT if bg == ACTIVE else CORAL)
                else:
                    draw.rectangle((x0, y0, x1 - 1, y1 - 1), fill=bg)
                    if palette and bg == BAR:
                        draw.line((x0, y0, x1 - 1, y0), fill="#204051")
                        draw.line((x0, y1 - 1, x1 - 1, y1 - 1), fill="#315061")
            for x, cell, fg, _, attr in cells:
                x0 = self.left + x * self.cell_width
                width = min(cell.width, self.size.columns - x)
                if width and cell.char.strip() and not attr.hidden:
                    glyph = self.glyph(cell.char, width, attr.bold, attr.italic)
                    frame.paste(fg, (x0, y0, x0 + glyph.width, y0 + glyph.height), glyph)
                if not attr.hidden:
                    for enabled, line in ((attr.underline, y0 + self.cell_height - 3),
                                          (attr.strike, y0 + self.cell_height // 2)):
                        if enabled:
                            draw.line((x0, line, x0 + self.cell_width - 1, line), fill=fg)

    def details(self, app, screen, foreground, palette):
        if screen is None:
            return ()
        accent = ACCENT if palette else foreground
        cursor_color = CORAL if palette else foreground
        details = []
        window = app.layout.current_window
        if position := screen.visible_windows_to_write_positions.get(window):
            x0, y0 = self.cell_position(position.xpos, position.ypos)
            x1, y1 = self.cell_position(position.xpos + position.width, position.ypos + position.height)
            details.extend((
                ("line", (x0, y0 + 10, x0, y0, x0 + 20, y0), accent, None),
                ("line", (x1 - 21, y1 - 1, x1 - 1, y1 - 1, x1 - 1, y1 - 11), accent, None),
            ))
        if screen.show_cursor and (cursor := screen.cursor_positions.get(window)):
            x, y = self.cell_position(*cursor)
            if app.editing_mode == EditingMode.VI and app.vi_state.input_mode != InputMode.INSERT:
                details.append(("rectangle", (x, y + 2, x + self.cell_width - 1, y + self.cell_height - 3),
                                None, cursor_color))
            else:
                details.append(("rectangle", (x, y + 2, x + 1, y + self.cell_height - 3), cursor_color, None))
        return tuple(details)

    def cursor_sprite(self, palette):
        return cursor_sprite(max(19, min(56, self.font_size + 1)), palette)

    @staticmethod
    def paint_details(draw, details, top=0):
        for shape, points, fill, outline in details:
            coordinates = tuple(value - top if i % 2 else value for i, value in enumerate(points))
            if shape == "line":
                draw.line(coordinates, fill=fill)
            else:
                getattr(draw, shape)(coordinates, fill=fill, outline=outline)

    def paint(self, app, pointer=None, palette=True):
        screen, transform, background, details = self.prepare(app, palette)
        frame = self.backdrop.copy() if palette else Image.new("RGB", (self.width, self.height), background)
        draw = ImageDraw.Draw(frame)
        rows = min(self.size.rows, screen.height) if screen else 0
        self.paint_rows(frame, draw, (self.row(screen, y) for y in range(rows)), 0, 0, transform, background, palette)
        self.paint_details(draw, details)
        if screen is not None and pointer is not None:
            sprite = self.cursor_sprite(palette)
            frame.paste(sprite, pointer, sprite)
        return frame

    def paint_pointer(self, target, pointer, palette=True):
        return target.paint_cursor(pointer, self.cursor_sprite(palette))

    def paint_native(self, target, app, pointer=None, palette=True):
        screen, transform, background, details = self.prepare(app, palette)
        rows = tuple(self.row(screen, y) for y in range(self.size.rows))
        style = self.style_hash, background
        previous_style, previous_rows, previous_details = target.snapshot
        count = len(rows)
        if style != previous_style or len(previous_rows) != count:
            bands = [(-1, count + 1)]
        else:
            dirty = {y for y, (old, new) in enumerate(zip(previous_rows, rows)) if old != new}
            for _, coordinates, _, _ in set(details) ^ set(previous_details):
                ys = coordinates[1::2]
                first = max(-1, (min(ys) - self.top) // self.cell_height)
                last = min(count, (max(ys) - self.top) // self.cell_height)
                dirty.update(range(first, last + 1))
            bands = []
            for y in sorted(dirty):
                if bands and bands[-1][1] == y:
                    bands[-1] = bands[-1][0], y + 1
                else:
                    bands.append((y, y + 1))

        damage = list(target.restore_cursor()) if bands else []
        for first, end in bands:
            top = 0 if first < 0 else self.top + first * self.cell_height
            bottom = self.height if end > count else self.top + end * self.cell_height
            if bottom <= top:
                continue
            frame = (self.backdrop.crop((0, top, self.width, bottom)) if palette
                     else Image.new("RGB", (self.width, bottom - top), background))
            draw = ImageDraw.Draw(frame)
            first = max(0, first)
            self.paint_rows(frame, draw, rows[first:end], first, top, transform, background, palette)
            self.paint_details(draw, details, top)
            target.write(frame, top)
            damage.append((0, top, self.width, bottom))
        target.snapshot = style, rows, details
        target.has_screen = screen is not None
        return (*damage, *self.paint_pointer(target, pointer, palette))
