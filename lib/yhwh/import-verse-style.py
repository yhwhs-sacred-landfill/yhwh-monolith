#!/usr/bin/env python3
"""Import verse browser and mail display markup using the book's ebook renderer.
Usage: python3 lib/yhwh/import-verse-style.py '/path/to/We The Nameless'
Plain text and original TeX remain in the verse library; this is display data.
"""
import html
import importlib.util
import json
import re
from pathlib import Path
import shutil
import sys

source = Path(sys.argv[1]).resolve()
root = Path(__file__).resolve().parents[2]
share = root / 'share/yhwh'
spec = importlib.util.spec_from_file_location('wtn_ebook', source / 'ebook/build.py')
book = importlib.util.module_from_spec(spec)
spec.loader.exec_module(book)
library = json.loads((share / 'verses/we-the-nameless.json').read_text())

hebrew_marks = re.compile(r'[\u0591-\u05bd\u05bf\u05c1\u05c2\u05c4\u05c5\u05c7]')
hebrew_letters = 'אבגדהוזחטיכלמנסעפצקרשת'
finals = str.maketrans('ךםןףץ', 'כמנפצ')
historical_punctuation = {ord('־'): '-', ord('׀'): '|', ord('׃'): '', ord('׳'): "'", ord('״'): '"'}
# master.tex uses distinct slots for these fonts, including missing letters.
historical_slots = {
    'ProtoA': ('a', 'b', 'g', 's', 'h', 'w', 'Z', 'x', 'j', 'y', 'k', 'l', 'm', 'n', '', ']', 'p', 'c', 'q', 'r', 'f', 't'),
    'ProtoF': ('A', 'B', 'G', 'D', 'H', 'W', 'Z', 'X', 'J', 'Y', 'K', 'L', '', 'N', 'S', ']', 'P', 'C', 'Q', 'R', 'V', 'T'),
    'PaleoM': tuple('ABGDHWZXJYKLMNS]PCQRVT'),
}
historical_tables = {source: str.maketrans(dict(zip(hebrew_letters, slots, strict=True))) | historical_punctuation
                     for source, slots in historical_slots.items()}
book.SOURCE_NAMES['PaleoM'] = 'Paleo M'
book.LEGACY_LTR_CODEPOINT_SOURCE_KEYS.add('PaleoM')
ebook_encoding = book.historical_hebrew
legacy_sources = book.LEGACY_LTR_CODEPOINT_SOURCE_KEYS.copy()


def consonantal(text):
    return hebrew_marks.sub('', text)


def encode(text, source):
    if source == 'P':
        return text
    text = consonantal(text)
    if source in historical_tables:
        return text.translate(finals).translate(historical_tables[source])
    return ebook_encoding(text, source)


def strip_unpointed_runs(markup):
    # Keep markup intact while stripping points in text outside an hP run.
    pointed = []
    output = []
    for token in re.split(r'(<[^>]+>)', markup):
        if token == '<span>' or token.startswith('<span '):
            pointed.append('class="source source-p hebrew"' in token or bool(pointed and pointed[-1]))
        elif token == '</span>' and pointed:
            pointed.pop()
        elif not token.startswith('<') and not (pointed and pointed[-1]):
            token = consonantal(token)
        output.append(token)
    return ''.join(output)


def display(verse):
    samuel = verse['source']['file'].startswith('08-samuel/')
    book.historical_hebrew = (lambda text, _source: consonantal(text)) if samuel else encode
    book.LEGACY_LTR_CODEPOINT_SOURCE_KEYS = set() if samuel else legacy_sources
    style = {key: book.tex_to_markdown(verse['tex'][key], compact=True) for key in ('original', 'english')}
    # Inline Hebrew outside an hP source follows the same consonantal policy.
    style['original'] = strip_unpointed_runs(style['original'])
    # TeX suppresses the line break between the narrator and the song.
    if verse['book'] == 'Exodus' and verse['chapter'] == '15':
        style = {key: re.sub(r'</span>(?=<(?:span|bdo) class="source source-protoa )', '</span> ', value)
                 for key, value in style.items()}
    return style


def terminal_display(verse):
    if re.search(r'\\hP\s*\{', verse['tex']['original']) and not verse['source']['file'].startswith('08-samuel/'):
        # The terminal uses ordinary Hebrew codepoints with the same pointing.
        book.historical_hebrew = lambda text, key: text if key == 'P' else consonantal(text)
        original = strip_unpointed_runs(book.tex_to_markdown(verse['tex']['original'], compact=True))
        return {'originalText': html.unescape(re.sub(r'<[^>]+>', '', original.replace('<br/>', '\n')))}
    return {}


destination = share / 'verses'
genesis = [v for v in library['verses'] if v['book'] == 'Genesis']
# The browser retains draft Genesis entries. Mail resolves canonical chapters.
(destination / 'genesis-display.json').write_text(json.dumps({v['id']: display(v) for v in genesis}, ensure_ascii=False) + '\n')

# Include current mail sources even when they come from books outside the
# original mail series. The standalone plugin uses these compact records.
defaults = root / 'etc/default'
mail_sources = json.loads((defaults / 'mail-sources.json').read_text())
mail_use = json.loads((defaults / 'mail-use.json').read_text())
references = {*mail_sources.values(), *(letter['verse'] for letter in mail_use['invitations'])}
requested_numbers = {}
for reference in references:
    match = re.fullmatch(r'(.+ \d+):(\d+)(?:[a-z]|[-–](\d+))?', reference)
    if not match:
        raise ValueError(f'Invalid mail source: {reference}')
    book_chapter, first, last = match.groups()
    requested_numbers.setdefault(book_chapter, set()).update(range(int(first), int(last or first) + 1))

mail_books = {'Exodus', 'Numbers', 'Joshua', '1 Samuel', '2 Samuel'}
mail_styles = {}
for verse in library['verses']:
    if verse['variant'] or not verse['chapter']:
        continue
    book_chapter = f"{verse['book']} {verse['chapter']}"
    cited = bool(requested_numbers.get(book_chapter, set()).intersection(verse['numbers']))
    style = {}
    if verse['book'] in mail_books or (cited and verse['book'] != 'Genesis'):
        style.update(display(verse))
    if verse['book'] in mail_books or cited or verse['book'] == 'Genesis':
        style.update(terminal_display(verse))
    if cited and verse['commentary']:
        style['commentary'] = verse['commentary']
    if style:
        mail_styles[verse['id']] = style
entries = [f'  {json.dumps(key)}: {json.dumps(value, ensure_ascii=False)}' for key, value in mail_styles.items()]
(destination / 'mail-display.json').write_text('{\n' + ',\n'.join(entries) + '\n}\n')
css = (source / 'ebook/epub.css').read_text()
font_rules = css[:css.index('/*')]
font_dir = share / 'fonts'
for font in [*book.FONT_FILES, source / 'fonts/proto-sinaitic-13-izbet-sartah.ttf']:
    if not (font_dir / font.name).exists() or (font_dir / font.name).read_bytes() != font.read_bytes():
        shutil.copyfile(font, font_dir / font.name)
# Keep the app layout; import only the book's typefaces and source profiles.
profiles = css[css.index('.source-j,'):css.index('.smallcaps')]
# Retain inline variants used inside Genesis without importing ebook page layout.
classes = {'paleo', 'source-ra', 'source-rb', 'source-rc', 'highlight-a',
           'highlight-b', 'highlight-c', 'annotation-a', 'annotation-b',
           'alternate-reading', 'footnote-voice', 'red', 'blue', 'green', 'gray'}
for selectors, declarations in re.findall(r'([^{}]+)\{([^{}]*)\}', css):
    selectors = re.sub(r'/\*.*?\*/', '', selectors, flags=re.S).strip()
    if not selectors.startswith('@') and classes.intersection(re.findall(r'\.([\w-]+)', selectors)):
        profiles += '\n' + selectors + ' {' + declarations + '}'
# Scope semantic styles to verse cards so application chrome keeps its theme.
profiles = re.sub(r'([^{}]+)\{([^{}]*)\}',
                  lambda match: ', '.join('.verse-block ' + selector.strip()
                                           for selector in re.sub(r'/\*.*?\*/', '', match[1], flags=re.S).split(','))
                  + ' {' + match[2] + '}', profiles)
(root / 'etc/default/verse-source.css').write_text(
    '/* Imported from We The Nameless/ebook/epub.css. Regenerate with lib/yhwh/import-verse-style.py. */\n'
    + font_rules.replace('../fonts/', '../../share/yhwh/fonts/') + '\n' + profiles + '''

/* Source hands in the manuscript that the ebook stylesheet omits. */
@font-face { font-family: "WTN Proto-Sinaitic"; src: url("../../share/yhwh/fonts/proto-sinaitic-15.ttf"); }
@font-face { font-family: "WTN Izbet Sartah"; src: url("../../share/yhwh/fonts/proto-sinaitic-13-izbet-sartah.ttf"); }
@font-face { font-family: "WTN Ketef Hinnom"; src: url("../../share/yhwh/fonts/paleo-hebrew-ketef-hinnom-1.ttf"); }
/* Dark ink and highlights from We The Nameless/master.tex. These override the light EPUB colors. */
.theme-dark .verse-block :is(.source-j, .source-je, .source-jp, .source-jpp, .source-jm) { color: #94c091 !important; }
.theme-dark .verse-block :is(.source-e, .source-ep, .source-epp, .yellow) { color: #e0c99c !important; }
.theme-dark .verse-block :is(.source-p, .source-pr, .source-pp, .source-r, .source-rc, .source-diff, .annotation-p, .annotation-r) { color: #6d88ae !important; }
.theme-dark .verse-block :is(.source-pr, .source-r, .source-rc, .source-diff, .annotation-r) { background-color: #36414b !important; }
.theme-dark .verse-block :is(.source-rje, .annotation-rje) { color: #98c295 !important; background-color: #344837 !important; }
.theme-dark .verse-block :is(.source-dtra, .source-dtrh, .source-dtn) { color: #b1a383 !important; }
.theme-dark .verse-block .source-dtrb { color: #ad876e !important; }
.theme-dark .verse-block :is(.source-bookofrecords, .source-records) { color: #abb4a9 !important; }
.theme-dark .verse-block .source-other { color: #a3aea3 !important; }
.theme-dark .verse-block .source-x { color: #d9d4c6 !important; }
.theme-dark .verse-block :is(.source-proto, .source-protoa, .source-protof) { color: #b5bcb0 !important; }
.theme-dark .verse-block :is(.source-red, .source-rb) { color: #bd6e71 !important; background-color: #413d43 !important; }
.theme-dark .verse-block :is(.source-reblacktor, .source-ra) { color: #fff !important; background-color: #4a5156 !important; }
.theme-dark .verse-block :is(.annotation-a, .ink) { color: #e8e2d2 !important; }
.theme-dark .verse-block :is(.annotation-b, .red, .source-json) { color: #e7a8a2 !important; }
.theme-dark .verse-block :is(.annotation-c, .blue) { color: #a4b6d0 !important; }
.theme-dark .verse-block .green { color: #accaa4 !important; }
.theme-dark .verse-block .gray { color: #b1b9ad !important; }
.theme-dark .verse-block .highlight-a { background-color: #434a4d !important; }
.theme-dark .verse-block .highlight-b { background-color: #434347 !important; }
.theme-dark .verse-block .highlight-c { background-color: #3b454d !important; }

.verse-block .hebrew.source-protoa { font-family: "WTN Proto-Sinaitic", serif; font-weight: 400; }
.verse-block .hebrew.source-protof { font-family: "WTN Izbet Sartah", serif; font-weight: 400; }
.verse-block .hebrew.source-paleom { font-family: "WTN Ketef Hinnom", serif; font-weight: 400; }
.verse-block .source-paleom { color: #007800; }
.theme-dark .verse-block .source-paleom { color: #accaa4; }
.verse-block.verse-samuel .verse-original,
.verse-block.verse-samuel .verse-original .hebrew { font-family: "WTN Hebrew David", serif; }
.verse-block.verse-samuel .hebrew.source-dtrh { font-size: 1.15em; }
''')
