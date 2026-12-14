"""Offline generator of the Search word-form dictionary (search-word-forms slice contract, section 3.1).

Reads the Russian words of the Production KB package (canonical RU names, `ru` aliases) and writes `word-forms.v1.csv` (`group,form`, sorted).
Run it manually in a disposable container (see README.md); it is not part of the application, CI or `pnpm verify`.
The result is reviewed by a human as a diff before it is merged.

Rules (contract R1-R5):
  R1  only dictionary-known parses (`is_known`) of NOUN, ADJF, ADJS, PRTF, PRTS; a group is every form of the lexeme of
      the top such parse of a source word.
  R2  forms are normalized like `searchWords`: lower case, e -> yo folded, letters a-ya only, length >= 2.
  R3  a form that belongs to two groups is removed from both, except the reviewed same-lexeme merges below.
  R4  function words never enter a group: a form that the dictionary ALSO reads as a preposition, conjunction, particle,
      pronoun, interjection or predicative (PREP, CONJ, PRCL, NPRO, INTJ, PRED) is removed from its group. Reviewed exceptions
      kept because they are catalogue product names: KEEP_AS_PRODUCT = хрен (horseradish), апорт (an apple variety),
      блин (pancake; Production KB v2 «Блинчики» / «блины»).
      Found by the tests: without this rule the stop word «из» was a form of the noun «иза» (a KB alias).
  R5  no semantic expansion: only grammatical forms of one lexeme.

Reviewed lexeme choices (production-kb-v2): for a few source words the top dictionary parse is another word than the one the
catalogue means (e.g. «сливы» -> «слив», a drain; «теста» -> «тест»). REVIEWED_LEMMA picks, among the word's own dictionary
parses, the lexeme the catalogue means; the group is still every form of ONE lexeme (R1, R5). SKIP_SOURCE lists source words
that get no group of their own, because their lexeme would share forms with a catalogue word and R3 would strip those forms.
"""
import csv
import re
import sys
from importlib.metadata import version
from pathlib import Path

PINNED = {'pymorphy3': '2.0.6', 'pymorphy3-dicts-ru': '2.4.417150.4580142'}
for package, expected in PINNED.items():
    actual = version(package)
    if actual != expected:
        sys.exit(f'{package} {actual} is installed, {expected} is required')

import pymorphy3  # noqa: E402  (after the version check)

ALLOWED_POS = {'NOUN', 'ADJF', 'ADJS', 'PRTF', 'PRTS'}
# R4: a form that the dictionary also reads as a function word (preposition, conjunction, particle, pronoun, interjection,
# predicative) is removed, so a stop word of a query can never match through a form of an unrelated noun.
FUNCTION_POS = {'PREP', 'CONJ', 'PRCL', 'NPRO', 'INTJ', 'PRED'}
# Reviewed exceptions: catalogue product names that the dictionary also reads as an interjection (horseradish, an apple variety).
KEEP_AS_PRODUCT = {'хрен', 'апорт', 'блин'}
# Reviewed splits of ONE lexeme: the second group is merged into the first.
MERGES = [('сом|NOUN', 'сома|NOUN'), ('белый|ADJF', 'белые|NOUN')]
# Reviewed lexeme choices: source word -> the group (normal form|part of speech) of the lexeme the catalogue means. The parse
# used is the word's own dictionary parse with that normal form; an adjective's short-form parse (ADJS) files the same
# adjective lexeme under its ADJF group.
REVIEWED_LEMMA = {
    'сливы': 'слива|NOUN',        # plums, not «слив» (a drain)
    'свинины': 'свинина|NOUN',    # pork, not the plural-only «свинин»
    'теста': 'тесто|NOUN',        # dough, not «тест» (a test)
    'лука': 'лук|NOUN',           # onion («перо лука»), not «лука» (a bend)
    'маша': 'маш|NOUN',           # mung bean, not the name «Маша»
    'холодного': 'холодный|ADJF', # «холодного копчения», not the noun «холодное» (cold weapons)
    'варено': 'вареный|ADJF',     # «варёно-копчёная», the adjective, not the verb «варить»
    'копчено': 'копченый|ADJF',   # «варёно-копчёная», the adjective, not the verb «коптить»
    'шоколадно': 'шоколадный|ADJF',  # «шоколадно-ореховая», the adjective's short form
    'суши': 'суши|NOUN',          # sushi, not «суша» (dry land)
    'манты': 'манты|NOUN',        # the dumplings (plural only: мантов, мантами), not «манта» (a ray)
}
# «кура» (a KB alias of chicken) is its own lexeme whose plural forms (куры, кур, курам ...) are also forms of «курица».
# «том» (of the dish «Том Ям») is read only as the demonstrative pronoun «тот» (ADJF Apro: тот, того, той, ту ...), which
# R4's part-of-speech list does not catch.
SKIP_SOURCE = {'кура', 'том'}
MAX_FORMS = 15000
MAX_GROUP = 100

repo = Path(sys.argv[1] if len(sys.argv) > 1 else '/repo')
kb = repo / 'src/modules/catalog/kb-package/v2'
out_path = repo / 'src/modules/search/word-forms/word-forms.v1.csv'


def normalize(value: str) -> str:
    return value.lower().replace('ё', 'е')


def valid(word: str) -> bool:
    return re.fullmatch(r'[а-я]{2,}', word) is not None


def kb_words() -> list[str]:
    words: set[str] = set()
    with open(kb / 'products.csv', encoding='utf-8', newline='') as handle:
        texts = [row['canonical_name_ru'] for row in csv.DictReader(handle)]
    with open(kb / 'aliases.csv', encoding='utf-8', newline='') as handle:
        # Russian aliases only: v2 also has Kazakh aliases, some typed without Kazakh letters («сиыр ети»), whose words
        # the Russian dictionary would misread («ети» as a form of «этот»).
        texts += [row['alias'] for row in csv.DictReader(handle) if row['language'] == 'ru']
    for text in texts:
        for token in re.split(r'[^\w]+', normalize(text)):
            if valid(token):
                words.add(token)
    return sorted(words)


morph = pymorphy3.MorphAnalyzer()
groups: dict[str, set[str]] = {}
unknown: list[str] = []
for word in kb_words():
    if word in SKIP_SOURCE:
        continue
    parses = morph.parse(word)
    known = [p for p in parses if p.is_known and p.tag.POS in ALLOWED_POS]
    if not known:
        unknown.append(word)
        continue
    best = known[0]
    key = f'{normalize(best.normal_form)}|{best.tag.POS}'
    if word in REVIEWED_LEMMA:
        key = REVIEWED_LEMMA[word]
        lemma = key.split('|')[0]
        chosen = [p for p in known if normalize(p.normal_form) == lemma]
        if not chosen:
            sys.exit(f'reviewed lemma {key} is not a dictionary parse of {word}')
        best = chosen[0]
    forms = groups.setdefault(key, set())
    for item in best.lexeme:
        form = normalize(item.word)
        if valid(form):
            forms.add(form)

for first, second in MERGES:
    if first in groups and second in groups:
        groups[first] |= groups.pop(second)

function_forms = sorted({
    form for forms in groups.values() for form in forms
    if form not in KEEP_AS_PRODUCT and any(p.is_known and p.tag.POS in FUNCTION_POS for p in morph.parse(form))
})
for forms in groups.values():
    forms.difference_update(function_forms)

owners: dict[str, set[str]] = {}
for key, forms in groups.items():
    for form in forms:
        owners.setdefault(form, set()).add(key)
shared = sorted(form for form, keys in owners.items() if len(keys) > 1)
rows = sorted((key, form) for key, forms in groups.items() for form in forms if len(owners[form]) == 1)

sizes: dict[str, int] = {}
for key, _ in rows:
    sizes[key] = sizes.get(key, 0) + 1
if len(rows) > MAX_FORMS or max(sizes.values()) > MAX_GROUP:
    sys.exit(f'caps exceeded: {len(rows)} forms (max {MAX_FORMS}), largest group {max(sizes.values())} (max {MAX_GROUP})')

out_path.parent.mkdir(parents=True, exist_ok=True)
with open(out_path, 'w', encoding='utf-8', newline='') as handle:
    writer = csv.writer(handle, lineterminator='\n')
    writer.writerow(['group', 'form'])
    writer.writerows(rows)

print(f'groups {len(sizes)}, forms {len(rows)}, largest group {max(sizes.values())}')
print(f'source words unknown to the dictionary or of another part of speech: {len(unknown)}')
print(f'reviewed lexeme choices ({len(REVIEWED_LEMMA)}) and skipped source words ({len(SKIP_SOURCE)}): '
      f'{" ".join(sorted(REVIEWED_LEMMA))} | {" ".join(sorted(SKIP_SOURCE))}')
print(f'R4 forms read as function words and removed ({len(function_forms)}): {" ".join(function_forms)}')
print(f'forms shared by two groups and removed from both ({len(shared)}): {" ".join(shared)}')
