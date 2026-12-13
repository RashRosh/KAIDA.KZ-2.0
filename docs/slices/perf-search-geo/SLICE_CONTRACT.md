# Indexed Search & geo-bounded Nearby — Slice Contract (`O-PERF-SEARCH-GEO`, Шаг 3.1)

**Status:** APPROVED — PO 2026-12-14 (D-1 = A, D-2 = A).

**Base:** `main` at `e6dd4ee` (after `v0.0.138-seller-photo-input` and its docs closure).

**Requirement:** `O-PERF-SEARCH-GEO` (`EXECUTION_PLAN.md` §5.2, решение PO 2026-12-03): индексированный Поиск и гео-ограниченное
«Рядом» в PostgreSQL 18 перед допуском реальных пользователей, без изменения UX и со 100% сохранением семантики выдачи.
Closed contracts touched (поведение не меняется, меняется только способ чтения): `S0-search` / S9 / Stage 6 Rev 3 (выдача и
порядок Поиска), `search-word-forms` (словоформы, §3.6 стоимость), `S11-discovery` + `offer-actuality` (Рядом: радиус, ярусы
свежести, порядок), `road-distance` (OSRM opt-in), `operator-post-check` (снятая оператором карточка не видна покупателю),
`offer-photos` (обложка = фото с позицией 0), `search-typo-suggestions` (словарь видимых Offer).

## 1. User task

Покупатель ищет товар или открывает «Рядом» и получает **ту же** выдачу, что и сейчас, но база отвечает по индексам, а не
полным просмотром всех Offer и подзапросом на каждую строку. Пользователь изменений не видит.

## 2. Решения PO

- **D-1 = A.** Nearby читает в SQL не больше **200** Offer внутри радиуса (как `MAX_STOREFRONT_OFFERS = 200` у витрины точки).
  Порядок до `LIMIT`: сначала свежие (`last_confirmed_at > ageingSince`), затем стареющие (`<= ageingSince`); внутри яруса —
  округлённое расстояние по прямой ASC, затем `last_confirmed_at DESC`, затем `offers.id ASC`. Это единственное
  наблюдаемое изменение: в радиусе с > 200 видимыми Offer покупатель видит первые 200 из этого порядка.
- **D-2 = A.** Узкий scope: Search, Nearby и словарь опечаток (`offers` + `locations` + `word_form_groups`). **Не**
  трогаем `manage-favourites.ts`, `photos.repository.ts`, `reminders.repository.ts`, подсказки каталога и индексы
  `products` / `product_aliases` / `product_localized_names`.
- **Без изменений UX / API:** тот же интерфейс, те же публичные JSON-схемы; сырые `latitude` / `longitude` / `geo` /
  `rank` / `score` никогда не попадают в ответ; ранжирование и локали Поиска те же; OSRM road distance — тот же opt-in.

## 3. Граница CC BY-SA 3.0 (`word-forms.v1.csv`)

- `src/modules/search/word-forms/word-forms.v1.csv` остаётся **отдельным файлом данных**, который приложение читает во время
  работы (`PROVENANCE.md`). Его строки **никогда** не копируются и не встраиваются в `.sql`-миграцию.
- Миграция создаёт **пустую** таблицу `word_form_groups`. Её заполняет только runtime-синхронизация
  `syncWordFormGroups` из уже загруженного в память словаря (`getWordFormDictionary()`): `pnpm db:sync-word-forms`,
  автоматически после `drizzle-kit migrate` в `pnpm db:migrate`, в `pnpm db:seed` и в `pnpm db:test:prepare`.
- Тест проверяет, что ни один файл `drizzle/migrations/*.sql` не содержит ни одного имени группы словаря.
- Docker: образ `tools` копирует весь `src` (CSV и CLI внутри), `runtime` уже копирует `word-forms.v1.csv` + `PROVENANCE.md`.

## 4. Миграция `0038_perf_search_geo.sql`

1. `CREATE EXTENSION IF NOT EXISTS pg_trgm;` (trusted extension PG 18, официальный образ `postgres:18` содержит contrib).
2. `word_form_groups (form text PRIMARY KEY, group_name text NOT NULL)` — **ноль строк**.
3. Новые столбцы `offers` (только производные; код приложения их не пишет):
   - `cover_photo_id uuid` NULL — `photo_id` строки `offer_photos` с `position = 0` (тип `uuid`, как у источника
     `offer_photos.photo_id`; в JSON это та же строка, что раньше давал подзапрос); backfill в миграции;
   - `is_operator_removed boolean NOT NULL DEFAULT false` — есть активное снятие карточки
     (`offer_card_removals.restored_at IS NULL AND cleared_at IS NULL`); backfill в миграции;
   - `search_groups text[] NOT NULL DEFAULT '{}'` — отсортированные (`COLLATE "C"`) уникальные `group_name` слов
     `title_search`; заполняется runtime-синхронизацией (таблица в миграции пуста).
4. Функции и триггеры:
   - `offer_search_groups(text) → text[]` (SQL, STABLE): `COALESCE(array_agg(DISTINCT group_name ORDER BY group_name) по
     unnest(string_to_array(title_search, ' ')) JOIN word_form_groups, '{}')`; пустой/NULL заголовок → `'{}'`.
   - `offers_sync_search_groups` — `BEFORE INSERT OR UPDATE OF title_search ON offers`.
   - `offers_sync_operator_removed_on_offer` — `BEFORE INSERT OR UPDATE OF card_id ON offers`:
     `NEW.is_operator_removed = EXISTS(активное снятие карточки NEW.card_id)` (новая точка уже снятой карточки сразу скрыта).
   - `sync_offers_operator_removed_from_removals` — `AFTER INSERT OR UPDATE OR DELETE ON offer_card_removals`: пересчёт
     для `OLD.card_id` (UPDATE/DELETE) и `NEW.card_id` (INSERT или UPDATE со сменой карточки); пишутся только строки, где
     значение `IS DISTINCT FROM`.
   - **Гонка Read Committed** (одновременная вставка Offer и снятия одной карточки): обе стороны берут транзакционный
     advisory lock карточки `lock_card_removal_state(card)` =
     `pg_advisory_xact_lock(hashtext('kaida:card-removal'), hashtext(card::text))` — Offer-триггер до чтения
     `offer_card_removals` (строки снятий не блокирует), триггер снятий до пересчёта; при смене `card_id` снятия обе
     карточки блокируются в порядке `LEAST`, `GREATEST` (без взаимоблокировки). Второй ждёт фиксации первого и читает его
     строку новым снимком, поэтому Offer снятой карточки никогда не фиксируется с `is_operator_removed = false`.
   - `sync_offers_cover_photo_from_offer_photos` — `AFTER INSERT OR UPDATE OR DELETE ON offer_photos`: если
     `OLD.position = 0` или `NEW.position = 0`, пересчёт обложки затронутых `offer_id` (оба при переносе), только `IS
     DISTINCT FROM`. AFTER ROW триггеры видят итог всего оператора, поэтому перестановка фото внутри одного UPDATE
     сходится к правильной обложке.
5. Индексы (`WHERE status = 'active' AND is_operator_removed = false` — далее «видимые»):
   - `offers_product_visible_idx (product_id, last_confirmed_at DESC, id)` видимые `AND product_id IS NOT NULL`;
   - `offers_location_visible_idx (location_id, last_confirmed_at DESC, id)` видимые;
   - `offers_seller_visible_idx (seller_id, location_id)` видимые;
   - `offers_visible_confirmed_idx (last_confirmed_at DESC, id)` видимые (словарь опечаток: свежие видимые, `LIMIT 5000`);
   - `offers_title_search_trgm_idx USING gin ((' ' || title_search) gin_trgm_ops) WITH (fastupdate = off)` видимые;
   - `offers_search_groups_gin_idx USING gin (search_groups) WITH (fastupdate = off)` видимые;
   - `locations_lat_lng_idx (latitude, longitude) WHERE latitude IS NOT NULL AND longitude IS NOT NULL`.
   `fastupdate = off`: поиск никогда не просматривает несведённый pending list GIN, поэтому время ответа не зависит от
   того, когда прошёл autovacuum (на тестовом объёме pending list делал индекс дороже полного просмотра). Запись Offer
   редка по сравнению с чтением.

Drizzle-схема (`offers.table.ts`, `locations.table.ts`, `word-form-groups.table.ts`) описывает те же столбцы и индексы.

## 5. Контракты запросов

### Видимость и обложка

- `notRemovedByOperatorPredicate` = `offers.is_operator_removed = false` вместо коррелированного `NOT EXISTS` по
  `offer_card_removals`; `buyerVisibleOffersPredicate` / `buyerGeoVisibleOffersPredicate` остаются единственным
  источником видимости (lifecycle + снятие оператором [+ координаты для гео]).
- `offerCoverPhotoIdSelection` = столбец `offers.cover_photo_id` вместо подзапроса на строку.

### Search (`titleWordsMatch`, семантика не меняется)

- Каждое слово запроса обязательно (AND). Слово совпадает, если (а) префикс: `(' ' || title_search) LIKE '% <слово>%'`
  (то же выражение, что у trigram-индекса; метасимволы LIKE экранируются, хотя `searchWords` оставляет только буквы и
  цифры), **или** (б) слово есть в словаре: `search_groups @> ARRAY[groupOf(слово)]`.
- (б) эквивалентно прежнему `string_to_array(title_search, ' ') && <все формы группы>`: в заголовке есть форма группы ⇔
  группа есть в `search_groups` (у формы ровно одна группа, правило R3 словаря). Для слов вне словаря (`'на'`, `'10'`)
  остаётся только префикс; двухбуквенная форма словаря (`'эд'` → `эда|NOUN`) совпадает и как префикс, и по группе.
- Product-сигнал, уровни релевантности, сортировки, локали, проекция `BuyerOffer` — без изменений.

### Nearby

- `findVisibleDiscoveryCandidates(db, cutoff, locale, commentTranslationEnabled, { buyerLocation, radiusMeters, ageingSince,
  limit = NEARBY_LIMIT_DEFAULT = 200 })`, один SQL-запрос:
  - гео-видимость (`buyerGeoVisibleOffersPredicate`);
  - **bounding box** `geoBoundingBox(buyer, radius)` по `locations.latitude/longitude` (индекс `locations_lat_lng_idx`):
    радиус + 50 м запаса; `latDelta = (radius + 50) / 6_371_008.8` рад, зажат в `[-90, 90]`;
    `lngDelta = asin(sin(δ) / cos(lat))` (точная ширина сферической шапки); у полюса (`|lat| + latDelta ≥ 89.5`,
    `sin δ ≥ cos lat`) фильтра по долготе нет; через антимеридиан (`min < -180` или `max > 180`) — `lng ≥ min' OR lng ≤ max'`;
    при радиусе + 50 м ≥ `WHOLE_GLOBE_METERS = 20_020_000` (больше половины окружности) box — весь шар.
    Box только сужает чтение и никогда не отбрасывает точку, которую оставляет точный фильтр;
  - **сырое расстояние** `haversineMetersSql` — SQL-двойник `haversineDistanceMeters(...)` (без округления) в том же
    порядке операций и с тем же `EARTH_MEAN_RADIUS_METERS = 6_371_008.8`: `R * (2 * atan2(sqrt(a), sqrt(1 - a)))`,
    `a = least(1, greatest(0, sin²(Δlat/2) + cos(lat1)·cos(lat2)·sin²(Δlng/2)))`, градусы → радианы как `x * pi() / 180`;
  - фильтр `haversine_meters <= radiusMeters + 1` (`NEARBY_SQL_DISTANCE_SLACK_METERS = 1`, радиус передаётся как
    `double precision`, поэтому любой допустимый радиус, в том числе 2 147 483 648 м вне int4, работает). libm PostgreSQL
    и V8 могут разойтись в последнем бите (пример: точка на 5000.4999… м: SQL округлил бы до 5001, JS — до 5000), поэтому
    округление в SQL не делается: запас 1 м никогда не теряет Offer, который оставляет точный фильтр JS;
  - `ORDER BY (date_trunc('milliseconds', last_confirmed_at) <= ageingSince) ASC, haversine_meters ASC,
    date_trunc('milliseconds', last_confirmed_at) DESC, offers.id ASC LIMIT 200 + 32` (`NEARBY_SQL_SLACK = 32` строк
    запаса на отсев точным фильтром; миллисекунды — как сравнивает JS). Чтение строго ограничено 232 строками.
- `findNearbyOffers` остаётся read-only; дальше прежний путь: `selectNearbyCandidates` — **точный** фильтр
  `distanceMetersForRanking <= radiusMeters` (JS решает границу и даёт публичное `distanceMeters`),
  `roadDistancesForOffers` (OSRM opt-in), `rankNearbyOffers` (ярус → road/straight → свежесть → id), `buyerActuality`,
  затем `.slice(0, 200)` (D-1 = A). Без аргумента area функция читает всю гео-видимую выдачу (только для тестов проекции).

### Runtime-синхронизация словоформ

- `syncWordFormGroups(pool | client)`: одна транзакция; сначала `LOCK TABLE offers IN SHARE ROW EXCLUSIVE MODE` (ждёт
  фиксации пишущих Offer и держит новые до конца синхронизации; чтение покупателей не блокируется), затем
  `LOCK TABLE word_form_groups IN EXCLUSIVE MODE` (сериализует синхронизации). Порядок блокировок тот же, что у обычной
  записи Offer (`offers`, затем `word_form_groups` из триггера), поэтому взаимоблокировки нет, а Offer, прочитавший
  старый справочник, не может зафиксироваться после пересчёта. Затем bulk `UNNEST` upsert
  (`ON CONFLICT … WHERE group_name IS DISTINCT FROM`), удаление форм, которых нет в CSV, затем
  `UPDATE offers SET search_groups = offer_search_groups(title_search) WHERE search_groups IS DISTINCT FROM …`.
  Повторный запуск не меняет ни одной строки (идемпотентность `search.test.ts`, `db:test:prepare`).
- `WordFormDictionary.groupOf(word)` и `entries()` — из того же загруженного синглтона CSV.

## 6. Out of scope

Любые изменения UI/CSS, публичных DTO, ранжирования, локалей, текстов; избранное, фото-репозиторий, напоминания;
индексы и запросы подсказок каталога; PostGIS; пагинация «Рядом»; `O-PERF-PHOTOS`, `O-PERF-I18N`; изменение файла
словаря или его генерации.

## 7. Risk flags

- **Рассинхрон производных столбцов** (снятая карточка видна, неверная обложка, пропуск словоформы) → триггеры на все
  мутации источников + интеграционные тесты сырыми SQL-мутациями.
- **Расхождение SQL/JS расстояния на границе радиуса (последний бит libm)** → SQL не округляет и берёт запас 1 м; точный
  фильтр и публичное `distanceMeters` — только JS; тесты: найденная пара, обратная пара, 240 точек в пределах 1 мм от
  5000.5 м — совпадение с чистым JS `selectNearbyCandidates`; сырое SQL-расстояние совпадает с JS с точностью < 1e-6 м.
- **Переполнение int4 радиуса** → радиус передаётся как `double precision`; unit + integration на 2 147 483 648 м.
- **Гонки записи** (Offer + снятие одной карточки; Offer + синхронизация словоформ) → advisory lock карточки и табличные
  блокировки синхронизации; два реальных теста с двумя соединениями PostgreSQL 18.
- **Box отрезает точку** (полюс, антимеридиан) → unit-тесты кольцом точек на радиусе + 0.49 м.
- **Окно между миграцией и синхронизацией** (`search_groups` пусты → только префикс) — `db:migrate` запускает
  синхронизацию сразу после миграций; ops-шаг `migrate` уже вызывает `pnpm db:migrate`.
- **Лицензия CC BY-SA 3.0** → таблица заполняется только из отдельного файла; тест-сторож по всем миграциям.

## 8. Acceptance criteria

1. После `0037 → 0038` у существующих Offer `cover_photo_id` = фото позиции 0, `is_operator_removed` = активное снятие,
   `search_groups` = `{}`; `word_form_groups` пуста; повтор миграции ничего не меняет.
2. `syncWordFormGroups` загружает все 6 949 форм 537 групп, заполняет `search_groups`; повторный запуск — 0 изменений;
   удалённая из CSV форма исчезает из таблицы и из Offer.
3. Сырые `INSERT/UPDATE/DELETE` по `offer_photos`, `offer_card_removals` (снятие, возврат, очистка, удаление, новая точка
   снятой карточки, перенос Offer на карточку) и `offers.title_search` сразу дают верные производные столбцы.
4. Поиск по каждой форме каждой из 537 групп (голый заголовок и внутри длинного) возвращает ровно то же, что эталон
   «префикс или любая форма группы» (`search-word-forms-prefilter.test.ts`); все прежние тесты Поиска зелёные.
5. Nearby: 5000.4 м — в выдаче (5000), 5000.6 м — нет; стареющие идут после свежих даже ближе; при 215 свежих + 10
   стареющих в радиусе возвращаются ровно 200 ближайших свежих в детерминированном порядке.
6. Набор Offer «Рядом» совпадает с чистым JS-фильтром `selectNearbyCandidates` для пары, где libm и V8 округляют
   по-разному, для обратной пары и для 240 точек у границы 5000.5 м; радиус 2 147 483 648 м работает без ошибки.
6a. Одновременные вставки Offer и снятия одной карточки (в обоих порядках) не фиксируют Offer с
   `is_operator_removed = false`; Offer, записанный во время `syncWordFormGroups`, получает актуальные `search_groups`.
7. На ~3 000 Offer / 256 точках после `VACUUM ANALYZE` `EXPLAIN (FORMAT JSON)` реального запроса показывает: Поиск по
   товару — `offers_product_visible_idx`; по префиксу — `offers_title_search_trgm_idx`; по словоформе — trigram +
   `offers_search_groups_gin_idx` (BitmapOr); Рядом — верхний узел `Limit`, `locations_lat_lng_idx` и частичный
   видимый индекс Offer по точке; нигде нет `Seq Scan` по `offers` (и по `locations` у Рядом).
8. Ответы Search / Nearby не содержат `geo`, `latitude`, `longitude`, `rank`, `score`; OSRM-порядок «Рядом» прежний.
9. `pnpm lint`, `typecheck`, `db:migrate`, `db:seed`, `db:test:prepare`, `test:unit`, `test:integration`, `build` и
   E2E Поиска / Рядом / сортировки / избранного зелёные.

## 9. Verification seams

| Seam | Уровень | Ловит / не ловит |
|---|---|---|
| `geoBoundingBox` (`tests/unit/geo-bounding-box.test.ts`) | unit | Алматы, экватор, высокие широты и полюс, антимеридиан ±179.99°, граница округления 5000.4 / 5000.6; не проверяет SQL |
| `groupOf` / `entries` (`tests/unit/word-forms.test.ts`) | unit | известные/неизвестные слова, 2-буквенная форма, согласие с `formsOf` по всем 537 группам |
| upgrade 0037 → 0038 + sync (`tests/integration/perf-search-geo.test.ts`) | integration PG 18 | backfill, пустая таблица в миграции, идемпотентность sync, удаление формы |
| триггеры сырыми SQL-мутациями (там же) | integration | обложка, снятие/возврат/очистка/удаление, новая точка снятой карточки, `title_search` |
| Nearby SQL: граница, ярусы, `LIMIT 200`, паритет с чистым JS (пара libm/V8, кольцо у 5000.5 м), радиус 2 147 483 648 м (там же) | integration | порядок и отсечение в БД; не проверяет OSRM (покрыт `road-distance-lists`) |
| Конкурентные записи двумя соединениями (там же) | integration | Offer + снятие карточки в обоих порядках; Offer во время синхронизации словоформ |
| `EXPLAIN` на ~3 000 Offer (там же) | integration | индексы реально выбираются планировщиком на реальном запросе приложения |
| `search-word-forms-prefilter.test.ts`, `s11-nearby-discovery.test.ts`, `offer-actuality.test.ts`, `operator-post-check`, `offer-photos`, upgrade-тесты | integration | неизменность семантики закрытых контрактов |
| `design-search`, `design-nearby`, `search-sort-control`, `offer-favourites` | E2E | неизменность UI-пути покупателя |
| CC BY-SA сторож (`perf-search-geo.test.ts`) | integration | ни одна миграция не содержит строк словаря |

## 10. Manual acceptance

Технический slice без изменения UX: PO открывает Поиск («груши», «баранина», префикс «гру») и «Рядом» на seed-данных и
видит те же карточки, цены, фото и расстояния, что на `main`. SQL/EXPLAIN-проверки не дублируются вручную (§7).

## 11. Сверка с CJM

| Что записать | Содержание |
|---|---|
| Шаги и основание | [P1-02](../../product/CUSTOMER_JOURNEY_MAP.md#p1-02) (Поиск известного товара: словоформа, префикс, Product-сигнал), [P1-04](../../product/CUSTOMER_JOURNEY_MAP.md#p1-04) (выбор и сортировка), [P1-05](../../product/CUSTOMER_JOURNEY_MAP.md#p1-05) (Рядом: сетка предложений поблизости, расстояние по прямой), [P1-13](../../product/CUSTOMER_JOURNEY_MAP.md#p1-13) / [X-03](../../product/CUSTOMER_JOURNEY_MAP.md#x-03) (снятая карточка не видна). На `e6dd4ee` это поведение задают `search.repository.ts`, `discovery.repository.ts`, `buyer-offer-visibility.ts` и тесты S0/S9/S11/search-word-forms/operator-post-check. Slice меняет только способ чтения в БД. |
| Мнение автора | **Согласен.** Для П1 выдача, порядок, тексты, фото и расстояния остаются прежними (acceptance 4–8). Единственное отличие — D-1: в «Рядом» не больше 200 карточек внутри радиуса, свежие первыми; это согласуется с P1-05.2 («выдача следует доступности Offer», пустой район не маскируется) и с границей витрины точки. П2 и переходы между ролями не затронуты (снятие оператором действует сразу, как раньше). |
| Решение при расхождении | Расхождений с CJM нет; ограничение 200 — решение PO 2026-12-14 (D-1 = A). |
