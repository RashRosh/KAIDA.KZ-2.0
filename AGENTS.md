# KAIDA.KZ 2.0 — Agent Router

Этот файл — короткая навигация и критичные входные инструкции, не product spec и не roadmap. Правила и роли документов живут в `docs/PROJECT_RULES.md` (§2); здесь только: что читать.

## Перед любой работой

Сначала самостоятельно проверь фактический repository state: текущий `main`, relevant branch/PR, последний verified checkpoint/tag и CI evidence. Затем прочитай:

1. `docs/PROJECT_RULES.md` — процесс, verification, устойчивые boundaries, роли документов (§2), handoff (§21), reasoning effort (§22);
2. `docs/product/EXECUTION_PLAN.md` — общий production plan: текущее положение, утверждённый порядок, все оставшиеся workstreams и задачи с состоянием, зависимостями и следующим действием, соответствие открытым Issues. **Единственный источник очерёдности; не разрешение на реализацию;**
3. `docs/agents/CURRENT_STATE.md` — операционный снимок текущей задачи; сверь с git/GitHub, он может устареть;
4. `docs/product/FEATURE_MAP.md` — обзор capabilities и зависимостей (по необходимости);
5. `docs/product/REQUIREMENTS_REGISTER.md` — только когда нужен индекс требований: ID → источники → вспомогательные подробности. Требования по существу остаются в первоисточниках (спецификациях, контрактах, Issues). Состояний, приоритетов и порядка там нет (всё это в плане).

`docs/product/EXECUTION_HISTORY.md` (архив) и `docs/product/REQUIREMENTS_SOURCE_MAP.md` (снимок инвентаризации) читать только когда нужна история или трассировка источника.

Не используй chat memory, старый README, historical status line или номер следующего `Sxx` как замену актуальному `EXECUTION_PLAN.md`.

## Handoff

`CURRENT_STATE.md` — общая память между агентами; сессия может оборваться в любой момент. Порядок обновления и compactness policy — `PROJECT_RULES.md` §21. Кратко: сверь snapshot с git/CI в начале сессии; обнови `Current task` / `Next action` до существенного шага и после законченного шага; не копируй в snapshot историю и очередь. Фактический код и git сильнее snapshot.

## Если готовится или реализуется slice

Прочитай утверждённый `docs/slices/**/SLICE_CONTRACT.md`, contracts закрытых slices, которые реально затрагивает изменение, и detailed GitHub Issue, если на него ссылается запись реестра. Slice Contract определяет точное поведение и acceptance; Issue, Feature Map и макет не расширяют его scope молча. Какие документы обновлять при закрытии — `PROJECT_RULES.md` §19.1.

При подготовке Slice Contract найди затронутые шаги в [карте пути KAIDA](docs/product/CUSTOMER_JOURNEY_MAP.md) и заполни «Сверка с CJM» по [§3.1](docs/PROJECT_RULES.md#31-сверка-с-cjm). Несогласие вынеси Product Owner до реализации. Для неподтверждённого расхождения сначала нужно решение PO.

## Импорт с сайта продавца

При постановке задачи на подключение интернет-магазина, импорт каталога по ссылке или синхронизацию цен и остатков сначала проверь официальный API, товарный фид или выгрузку. Если их недостаточно и автоматический доступ разрешён площадкой и продавцом, до написания парсера предложи владельцу проекта [Reverse API Engineer](https://github.com/kalil0321/reverse-api-engineer). Для пробы сверь по одной позиции артикул, цену и наличие в конкретной точке.

Это инструмент разработчика. Не запускай его автоматически и не передавай модели личные данные, токены или cookies. Соблюдай [правила проекта](docs/PROJECT_RULES.md) §§10.1 и 12. Изменения предложений проходят через `SellerChangeSet` и подтверждение продавца.

## Commercial / Monetization / Backoffice

Перед planning или implementation, связанными с Free / Pro / Boost / Business, тарифами, entitlements, usage, Billing, Promotion или административными workflows, прочитай `docs/product/KAIDA.KZ_COMMERCIAL_ENTITLEMENTS_MODEL_v0.1.md`, `docs/product/KAIDA.KZ_BACKOFFICE_DEVELOPMENT_PIPELINE_v1.1.md` и, если затронут Demand, `docs/product/KAIDA_DEMAND_PRODUCT_CONCEPT_v0.1.md`. Это parent planning sources, а не разрешение на реализацию (`PROJECT_RULES.md` §17).

## UI / UX

Перед UI/UX Slice Contract прочитай `docs/product/DESIGN_BASELINE.md`: только два Claude Artifact, принятые PO 2026-11-05, задают главный визуальный стандарт. Старые brief/revision, exports, Wonder и внешние guides не являются визуальными целями. `PROJECT_RULES.md` §18.2–18.5 сохраняет продуктовые и accessibility boundaries. Конфликт с закрытым поведением — STOP, а не молчаливая замена. Полноту исследования источников и статус миграции проверяй по baseline и текущему Slice Contract.
Единый реестр линейных UI-иконок — `src/app/_components/KaidaIcon.tsx`; правила геометрии, доступности и 73-ключевой аудит — `docs/product/ICON_REGISTRY.md`.
Единый канонический реестр цветов (1:1 CreelMark parity, бренд/логотип ASTAP `#9900CC` + `#FFFFFF` при неизменной геометрии SVG-путей) живёт в `src/app/globals.css`; новые произвольные цветовые литералы в компонентных CSS/TSX запрещены и проверяются `tests/unit/color-parity-contract.test.ts`.
## KAIDA Controller

Если PO просит `Проверь <slice>`, `Запусти KAIDA Controller`, проверить contract, diff, readiness к manual acceptance/merge/checkpoint — прочитай `docs/agents/KAIDA_CONTROLLER.md`. Controller не проектирует и не реализует slice, он проверяет exact repository evidence и даёт gate verdict.

## Скиллы исполнителя

Когда реализуешь поведение из Slice Contract и пишешь тесты, прочитай `.agents/skills/tdd/SKILL.md`. Когда что-то сломано, падает или тормозит и причина не очевидна, прочитай `.agents/skills/diagnosing-bugs/SKILL.md`. Это способы работы внутри процесса `PROJECT_RULES.md`, а не его замена; при расхождении правила проекта сильнее.

Не создавай параллельный roadmap или второй набор инструкций без объективной необходимости: у каждого типа информации один владелец (`PROJECT_RULES.md` §2).

## Git и среда

- Product Owner — нетехнический, пишет по-русски. Commit, push, PR и tag — только по его прямому поручению.
- Merge агент делает сам, без отдельной команды, когда PR прошёл весь gate по `PROJECT_RULES.md` §6: зелёный branch CI на финальном head, нет конфликтов, для product slice — manual acceptance PO и положительный verdict KAIDA Controller. Если хоть что-то из этого не выполнено, merge не делать.
- Никогда не коммитить личные файлы PO: `docs/reviews/localization-foundation-kk-review.docx`, `scripts/`, `tmp/`, `.vscode/`. Идентификаторы моделей в коммиты и документы не писать.
- Облачный контейнер: `dockerd` запускать вручную, затем `docker compose up -d --wait`; `pnpm db:migrate`, `pnpm db:seed`, `pnpm db:test:prepare` (пересоздаёт тестовую БД). E2E идёт на production build (`pnpm build`, затем `pnpm test:e2e`; серверы 3100/3101). Integration с `ECONNREFUSED 5432` = БД не запущена. Операционные процедуры — `docs/ops/`.

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
