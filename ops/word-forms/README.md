# Word-form dictionary generator

Offline tool for `src/modules/search/word-forms/word-forms.v1.csv` (slice contract `docs/slices/search-word-forms/SLICE_CONTRACT.md`, section 3). It is **not** part of the application, CI or `pnpm verify`; the application has no Python or pymorphy3 dependency.

## Regenerate

Needs Docker. From the repository root (Git Bash on Windows needs `MSYS_NO_PATHCONV=1`):

```sh
docker run --rm -v "$(pwd):/repo" python:3.12-slim sh -c \
  "pip install -q pymorphy3==2.0.6 pymorphy3-dicts-ru==2.4.417150.4580142 && python /repo/ops/word-forms/generate.py /repo"
```

The script refuses to run on other package versions. It reads the Russian words of the Production KB package `src/modules/catalog/kb-package/v2` (`products.csv` canonical RU names, `aliases.csv` rows with `language = ru`), writes the sorted dictionary file and prints the number of groups and forms, the source words the dictionary does not know, and the forms removed because two groups shared them.

## Review (required before a dictionary change is merged)

1. Review the diff of `word-forms.v1.csv` and the printed report; regenerating on the pinned versions must give a byte-identical file.
2. Run `pnpm test:unit` (rules, caps, collision tests) and the Search integration tests.
3. Keep `src/modules/search/word-forms/PROVENANCE.md` in sync (source, versions, licence).

Rules, caps (15,000 forms, 100 per group), reviewed merges and the licence notice are in the contract and in `PROVENANCE.md`.

## Function words (rule R4)

A form that the dictionary also reads as a function word (preposition, conjunction, particle, pronoun, interjection, predicative) is removed from its group, so a stop word of a query never matches through a form of an unrelated noun. The generator prints the removed forms (currently «из по со собственно»). Reviewed exceptions kept because they are catalogue products: «хрен» (horseradish), «апорт» (an apple variety) and «блин» (pancake) — the set `KEEP_AS_PRODUCT` in `generate.py`. Adding to that set is a reviewed change like any dictionary change. Covered by `tests/unit/word-forms.test.ts`.

## Reviewed lexeme choices and skipped source words

When the dictionary's first parse of a catalogue word is another word of the same spelling («сливы» → «слив», a drain), `REVIEWED_LEMMA` in `generate.py` names the lexeme the catalogue means; it must be one of the word's own dictionary parses (the script stops otherwise), so a group stays the forms of one lexeme. `SKIP_SOURCE` lists source words that get no group because their lexeme would take forms from a catalogue word (R3) or is a pronoun. Both are reviewed changes; the current lists and reasons are in `PROVENANCE.md` and `docs/slices/production-kb-v2/SLICE_CONTRACT.md` §6.
