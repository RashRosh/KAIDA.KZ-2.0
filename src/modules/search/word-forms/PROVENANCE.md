# Provenance and licence of `word-forms.v1.csv`

`word-forms.v1.csv` lists, for each Russian word of the Production KB package, the grammatical forms of that word (`group,form`). It is generated offline; the application only reads the file.

## Licence of this file

**Creative Commons Attribution-ShareAlike 3.0 Unported (CC BY-SA 3.0)** — <https://creativecommons.org/licenses/by-sa/3.0/legalcode>.

Attribution (required): this file is derived from morphological dictionary data of **OpenCorpora** (<https://opencorpora.org>, dictionary version 0.92, revision 417150), compiled for pymorphy by the pymorphy2/pymorphy3 projects into the package `pymorphy3-dicts-ru` 2.4.417150.4580142. **Changes made:** the dictionary was reduced to lists of grammatical forms of the words of this project's catalogue (nouns, adjectives, participles), normalized (lower case, `ё` folded to `е`), with forms shared between two lexemes removed, two reviewed same-lexeme merges applied (`сом|сома`, `белый|белые`) and, for a few source words, a reviewed choice among the word's own dictionary lexemes (see "Reviewed exceptions" below). No endorsement by OpenCorpora or the pymorphy authors is implied.

ShareAlike: if you distribute this file or an adaptation of it, distribute it under CC BY-SA 3.0 (or a licence Creative Commons lists as compatible), keep this notice, and mark your own changes.

Licence notice kept with the file: [`LICENSE-OPENCORPORA-CC-BY-SA-3.0.md`](LICENSE-OPENCORPORA-CC-BY-SA-3.0.md) (licence deed <https://creativecommons.org/licenses/by-sa/3.0/>, legal code, attribution and a summary of the terms).

## Sources and versions

| Item | Version | Licence as published |
|---|---|---|
| `pymorphy3` (analyzer, used offline) | 2.0.6 | MIT |
| `pymorphy3-dicts-ru` (code of the package) | 2.4.417150.4580142 (released 2022-01-08) | MIT |
| `pymorphy3-dicts-ru` (dictionary **data**) | same; `meta.json`: source `opencorpora.org`, source version 0.92, revision 417150, compiled 2022-01-08 | "The data is licensed under Creative Commons Attribution-Share Alike" (CC BY-SA 3.0), as stated in the package description on PyPI |
| Word list | Production KB v2 in this repository (`src/modules/catalog/kb-package/v2`, `kaida-kb-v2`, manifest SHA-256 `6778b642…c96c97e`): Russian canonical names and `ru` aliases (production-kb-v2; before it: Production KB v1) | this project |

## Current file (production-kb-v2, 2026-12-14)

853 groups, 10,931 forms (limit 15,000), largest group 76 forms (limit 100); SHA-256 of the LF file `be873d329780aad3894e59aaeca87a9a7913d2a0f9e3d28c8525f1442ed36c68`. Generator report: 217 source words unknown to the dictionary or of another part of speech; R4 removed `из по со собственно`; R3 removed 16 shared forms `абрикосов арахисов гранатов зеленей кабачков кокосов крабов медов осетров персиков печенью рисов уха ухе уху фиников`. Against the previous (Production KB v1) file: 3,990 forms added, 8 removed (`кабачков крабов персиков фиников печенью уха ухе уху`, each now also a form of another catalogue lexeme).

## Reviewed exceptions (generate.py)

- `MERGES` (same lexeme split by the dictionary): `сом|сома`, `белый|белые`.
- `KEEP_AS_PRODUCT` (R4: catalogue products the dictionary also reads as an interjection): `хрен`, `апорт`, `блин` (production-kb-v2).
- `REVIEWED_LEMMA` (production-kb-v2; the top parse is another word of the same spelling, the word's own dictionary parse with the catalogue lemma is used, one lexeme per group): `сливы`→слива, `свинины`→свинина, `теста`→тесто, `лука`→лук, `маша`→маш, `холодного`→холодный, `варено`→вареный, `копчено`→копченый, `шоколадно`→шоколадный, `суши`→суши, `манты`→манты.
- `SKIP_SOURCE` (production-kb-v2; no group of its own): `кура` (its forms куры, кур … also belong to «курица»), `том` (of «Том Ям»; read only as the pronoun «тот»).
- Kazakh aliases (`language = kk`) are not source words: the dictionary is Russian, and some Kazakh aliases are typed without Kazakh letters («сиыр ети»).

Decisions: `docs/slices/production-kb-v2/SLICE_CONTRACT.md` §6.

## Licence gate decision (Product Owner, 2026-10-07)

The Product Owner accepted the licence statement published with `pymorphy3-dicts-ru` 2.4.417150.4580142 as sufficient evidence to proceed. A secondary quotation of the OpenCorpora FAQ (CC BY-SA 3.0, attribution, same-terms redistribution) is supplementary evidence only.

- **Primary-source confirmation by OpenCorpora was unavailable** (opencorpora.org returned HTTP 522 on every attempt on 2026-10-07).
- **The interpretation for the application code is preliminary and is not a settled legal conclusion.** Working reading: the dictionary is a separate data file loaded at runtime with its own licence and attribution, pymorphy3 and its data are not part of the application, and the licence conditions are therefore treated as applying to this file, not to the application code. This was not reviewed by a lawyer.
- **Follow-up (before any public distribution of the product or of the dictionary):** re-check opencorpora.org, save a dated copy of its licence/FAQ page, and re-confirm that it matches this notice. Stop and report if it differs.

## Primary-source re-check (2026-12-20, `O-OC-LIC`)

- `https://opencorpora.org/` and `https://opencorpora.org/?page=downloads` answered HTTP 200 with the default web-server page («Welcome to nginx!»), not OpenCorpora content; `http://opencorpora.org/` redirects (301) to it; `https://opencorpora.org/faq.php` answered 404. The OpenCorpora licence/FAQ page could therefore again not be read and no dated copy of it could be saved.
- Nothing found contradicts this notice. The licence terms kept in the repository are unchanged: CC BY-SA 3.0 as stated with `pymorphy3-dicts-ru` 2.4.417150.4580142, the attribution above and the notice file `LICENSE-OPENCORPORA-CC-BY-SA-3.0.md`.
- `O-OC-LIC` is closed in `docs/product/EXECUTION_PLAN.md` on this basis (PO D-3 = A, 2026-12-20). The interpretation for the application code stays preliminary (see above). If the OpenCorpora site comes back before public distribution, compare its licence page with this notice and stop and report if it differs.

Evidence and the measured effects of the dictionary: `docs/slices/search-word-forms/EVALUATION_EVIDENCE.md` (sections 7-10).

## Generation

`ops/word-forms/generate.py` (instructions and review steps: `ops/word-forms/README.md`) on the pinned versions above. Re-running it must produce a byte-identical file. A change of this file is reviewed as a diff in a pull request; limits: 15,000 forms, 100 forms per group.
