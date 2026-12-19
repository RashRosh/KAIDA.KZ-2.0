# P1 (`pilot-legal-support-copy`) — Юридические страницы, поддержка в Telegram, согласие, ответственность и демо-дисклеймер — Slice Contract

- **Статус:** `CLOSED — v0.0.147-pilot-legal-support-copy (2026-12-19)` *(решения PO: `1A` + email `propenza@gmail.com`, `2A`, `3B`; PR #346)*
- **База:** `main` `a911dc2` (PR #345 — фиксация решений PO по Шагу 4 и очереди P1 → P2 → P3; последний чекпоинт-тег `v0.0.146-concurrency-f1-lock`)
- **Покрываемые ID:** `O-LEGAL`, `B-PRIVACY-LINK`, `B-SUPPORT-TG`, демо-дисклеймер из `O-PRELAUNCH-COPY` (`EXECUTION_PLAN.md` §4, §4.1, §5.2, §5.7)
- **Связанный черновик текстов:** [LEGAL_TEXTS_DRAFT.md](LEGAL_TEXTS_DRAFT.md)
- **Визуальный стандарт:** [DESIGN_BASELINE.md](../../product/DESIGN_BASELINE.md) («Светлое атмосферное стекло» + дисциплина чистого фронтенд-дизайна, `Medeo Sans`, радиусы `4/8/12/16 px`, WCAG AA ≥ 4.5:1, цели ≥ 44 / 52 px)
- **Граница доставки:** mobile + desktop, `ru` и `kk` (KK предварительный; полная вычитка `O-KK-PROOF` — после пилота по решению PO 2026-12-19)

---

## 1. Задача пользователя и цели slice

Перед допуском реальных пользователей в закрытый пилот покупатель и продавец должны:
1. Открывать понятные и честные страницы **Политики конфиденциальности** (`/privacy`) и **Условий использования** (`/terms`) на русском и казахском языках из «Ещё» (обе роли) и из модального окна входа (`AuthModal`).
2. Иметь прямую внешнюю ссылку **«Поддержка в Telegram»** (`@kaidasup`, конфигурируется через переменную среды, скрывается fail-closed при отсутствии/ошибке) в «Ещё» покупателя и продавца.
3. Видеть короткую строку согласия с `/privacy` и `/terms` рядом с отправкой номера телефона в `AuthModal`.
4. Как продавец — видеть уведомление об ответственности и публикации без предмодерации (`confirm.responsibility`) на **всех** путях публикации/изменения/включения карточек на витрине в `SellerConfirmChange`, а не только в `cardMode` и части текстового разбора.
5. Не видеть на экране «Ещё» покупателя служебную строку «Предложения и цены в этой версии вымышлены.» (`common.disclaimer`), противоречащую реальной витрине пилота.

---

## 2. Объём (Scope)

### 2.1 Встроенные юридические страницы `/privacy` и `/terms` (`RU` + `KK`)
- **Маршруты:** `src/app/(buyer)/privacy/page.tsx` → `/privacy` и `src/app/(buyer)/terms/page.tsx` → `/terms` (доступны и гостям, и вошедшим покупателям/продавцам, без авторизации и без запросов к БД/API).
- **Нулевое раздувание клиентского словаря (`O-PERF-I18N`, PR #336):**
  - Обе страницы реализуются как **Server Components**: читают локаль через `getRequestLocale()` на сервере и рендерят утверждённый контент из отдельного серверного модуля (например, `src/modules/legal/legal-documents.ts`).
  - Полные юридические тексты **не помещаются** в `src/i18n/dictionaries/buyer.*.ts` и `seller.*.ts` — клиентский JS-словарь покупателя на `/`, `/nearby`, `/offers/[id]`, `/favourites`, `/more` и других маршрутах не растёт и сохраняет запас под лимитом `≤ 25 %` полного словаря (`tests/e2e/perf-i18n.spec.ts`).
- **Контент:** строго утверждённые PO тексты из [LEGAL_TEXTS_DRAFT.md](LEGAL_TEXTS_DRAFT.md) с утверждёнными реквизитами владельца (`Оператор сервиса KAIDA.KZ (частный пилотный проект, г. Алматы, Республика Казахстан)` / KK `KAIDA.KZ сервисінің операторы (жеке пилоттық жоба, Алматы қ., Қазақстан Республикасы)`), email `propenza@gmail.com` (`mailto:propenza@gmail.com`) и датой редакции `19.12.2026`. Если переменная поддержки `NEXT_PUBLIC_SUPPORT_TELEGRAM_USERNAME` задана и валидна — в разделе контактов отображается кликабельная ссылка `https://t.me/<username>`; если не задана — строка Telegram-поддержки не выводится.
- **Оформление и навигация:**
  - Единый визуальный паттерн с `/more/help` (`src/app/(buyer)/more/help/buyer-help.module.css` / общий модуль статичных страниц): «Светлое атмосферное стекло» Level 2 (`.sheet` с `1 px` разделителями между секциями, без «коробок в коробках»), `Medeo Sans`, основной текст `15 px` (`0.9375rem`), `max-width <= 65ch`, `prefers-reduced-transparency` и `prefers-reduced-motion`, `0 px` горизонтального переполнения на `360 px`, `320 px + 200%` и desktop.
  - Шапка `.top` без нижней навигации: компактный клиентский контрол «Назад» (`48×48 px`, логика `hasSameOriginBackEntry()` → `router.back()`, fallback → `/more`) и `<h1>` с названием документа.
  - Взаимная ссылка между `/privacy` и `/terms` (в тексте и/или внизу листа) для быстрого переключения; локализованный `<title>` через `generateMetadata` (с сохранением `robots: { index: false, follow: false }`).

### 2.2 Единый безопасный резолвер контакта поддержки (`B-SUPPORT-TG`)
- Серверный/чистый хелпер (например, `src/modules/legal/support-telegram.ts`), читающий `process.env.NEXT_PUBLIC_SUPPORT_TELEGRAM_USERNAME` и пропускающий значение через существующий `normalizeTelegramUsername` и `telegramLink` (`src/modules/locations/details/telegram-username.ts`):
  - пустая переменная, пробелы, ссылка-приглашение (`t.me/+...`, `joinchat/...`) или невалидный формат → **fail-closed `null`** (пункт «Поддержка в Telegram» не рендерится, сломанная или посторонняя ссылка невозможна);
  - валидный username (например, `kaidasup` или `@kaidasup` в пилотном окружении) → `{ username: 'kaidasup', handle: '@kaidasup', url: 'https://t.me/kaidasup' }`.
- Чтение выполняется в динамических Server Components (`await connection()`, аналогично `src/app/seller/more/page.tsx`) и передаётся пропсом в `BuyerMore`, `SellerMore`, `/privacy` и `/terms` — значение подхватывается из runtime-окружения без пересборки Docker-образа.
- В `.env.example` добавляется документированная переменная `NEXT_PUBLIC_SUPPORT_TELEGRAM_USERNAME=` (пустая по умолчанию).

### 2.3 «Ещё» покупателя (`/more`, `BuyerMore.tsx` + `src/app/(buyer)/more/page.tsx`)
- В карточку ссылок в «Ещё» (рядом с «Как работает KAIDA») добавляются три пункта (высота цели ≥ 44 px, разделители `1 px`, иконки из существующего набора `Ic` / `SearchIcon`, шеврон справа):
  1. **«Поддержка в Telegram»** / **«Telegram қолдауы»** — внешняя ссылка `<a href={supportTelegram.url} target="_blank" rel="noopener noreferrer" data-testid="buyer-more-support">`, показывается **только** когда `supportTelegram !== null` (закрывает `B-SUPPORT-TG` на стороне покупателя);
  2. **«Конфиденциальность»** / **«Құпиялылық»** — `<Link href="/privacy" data-testid="buyer-more-privacy">` (закрывает `B-PRIVACY-LINK`);
  3. **«Условия использования»** / **«Пайдалану шарттары»** — `<Link href="/terms" data-testid="buyer-more-terms">`.
- Существующие элементы `/more` (вход/телефон/выход, `InlineLanguage`, «Перейти в кабинет продавца», «Как работает KAIDA», нижняя навигация `BuyerNav`) не меняются.

### 2.4 «Ещё» продавца (`/seller/more`, `SellerMore.tsx` + `src/app/seller/more/page.tsx`)
- В «Ещё» продавца на токенах `seller-screen.module.css` (`card`, `detailActions`, `detailActionRow` ≥ 52 px, `SellerIcon` — добавляется линейная иконка `telegram` с тем же контуром Tabler, что в `SearchIcon`, плюс `shield` / `list`; `src/app/seller/kaida.css` **не изменяется**) добавляются те же три пункта:
  1. **«Поддержка в Telegram»** (`data-testid="seller-more-support"`, скрыт при `supportTelegram === null`, закрывает `B-SUPPORT-TG` на стороне продавца);
  2. **«Конфиденциальность»** (`<Link href="/privacy" data-testid="seller-more-privacy">`);
  3. **«Условия использования»** (`<Link href="/terms" data-testid="seller-more-terms">`).
- Существующие пункты (`/seller/complaints`, `PushToggle`, `InlineLanguage`, переход к покупателю, выход, `Nav`) сохраняются.

### 2.5 Строка согласия в `AuthModal` (`src/app/_components/AuthModal.tsx`)
- На шаге ввода телефона (`step === 'phone'`) непосредственно под кнопкой «Получить код» выводится компактная строка согласия (`RU` + `KK`, размер ≥ 13–14 px, контраст WCAG AA ≥ 4.5:1):
  - **RU:** `Продолжая, вы принимаете Условия использования и Политику конфиденциальности.`
  - **KK:** `Жалғастыра отырып, сіз Пайдалану шарттарын және Құпиялылық саясатын қабылдайсыз.`
- «Условия использования» (`/terms`) и «Политика конфиденциальности» (`/privacy`) — настоящие кликабельные ссылки с `target="_blank" rel="noopener noreferrer"`, чтобы открытие документа не закрывало модальное окно и не стирало введённый номер телефона (включая сценарий `/login` и контекстный вход из избранного / жалобы / перехода в продавца).
- Клавиатурная доступность: `a[href]` уже входит в `getTabStops(dialog)` (`AuthModal.tsx:26`), поэтому focus-trap, Escape, backdrop и возврат фокуса работают без регрессий; гидратация (`useSyncExternalStore`, `v0.0.145`) и OTP API не затрагиваются.

### 2.6 Полный охват `confirm.responsibility` в `SellerConfirmChange.tsx`
- **Фактический аудит `src/app/seller/change-sets/[id]/_components/SellerConfirmChange.tsx`:**
  - `cardMode` (создание/правка одной карточки и мультиточечной карточки из `CardEditor`, строка 462): `responsibility` **уже показан**.
  - `textDraftBatch` и `groupTextItems` (пакетное создание из текстового ввода и смешанные группы, строка 523): `responsibility` **уже показан**.
  - **Обнаруженные пробелы (строка 523 сейчас показывает только `confirm.hint`):**
    1. `priceListReview` (`/seller/price-list` — быстрый прайс-лист, основной рабочий путь закрытого пилота при выключенном AI!);
    2. однотипный `fromTextReview` только с `update_offer` или `activate_offer` (`visibleGroups.length === 1`);
    3. пакетное обновление `/seller/batch` (`isBatch`), содержащее `create_offer` / `update_offer` / `activate_offer`;
    4. одиночное включение карточки (`!isBatch && first.action === 'activate_offer'`, т.к. `cardMode` покрывает только `create_offer`/`update_offer`).
- **Изменение в P1:** в ветке не-`cardMode` (строка 523) показывать блок `responsibility` (`confirm.responsibility`) во всех случаях, когда `ChangeSet` содержит хотя бы одно публикующее/обновляющее/включающее действие (`items.some((item) => item.action === 'create_offer' || item.action === 'update_offer' || item.action === 'activate_offer')`), скрывая его во время `busy` аналогично `cardMode`. Для чистого выключения/деактивации (`deactivate_offer`) и служебного подтверждения актуальности без публикации остаётся `confirm.hint`. Существующий текст `confirm.responsibility` сохраняется.

### 2.7 Демо-дисклеймер `common.disclaimer` (`O-PRELAUNCH-COPY`, часть P1)
- **Фактический аудит кода и тестов:**
  - Ключ `common.disclaimer` («Предложения и цены в этой версии вымышлены.» / «Бұл нұсқадағы ұсыныстар мен бағалар ойдан шығарылған.») используется **в одном-единственном месте**: `src/app/(buyer)/more/BuyerMore.tsx:111`.
  - Ни один unit- или E2E-тест в `tests/` не проверяет текст `common.disclaimer`.
  - В `tests/unit/perf-i18n-dictionaries.test.ts` зафиксирован снимок `BASE_HASH` и `1427` ключей момента самого разбиения словаря (`O-PERF-I18N`), который в любом случае требует обновления при первом намеренном добавлении новых ключей UI в P1 (структурные инварианты — паритет `ru`/`kk`, непересечение `buyer`/`seller`, динамические семейства ключей, запрет импорта полного словаря вне `app/layout.tsx` и лимит размера `≤ 25 %` в `perf-i18n.spec.ts` — сохраняются полностью!).
- **Утверждённое решение PO (2026-12-19, `2A`):** полностью убрать вывод `common.disclaimer` из `BuyerMore.tsx` и удалить неиспользуемый ключ `common.disclaimer` из `buyer.ru.ts` / `buyer.kk.ts`, чтобы в закрытом пилоте и production надпись о «вымышленных ценах» никогда не показывалась пользователям.
- **Явная граница между P1 и P2:** отключение показа тестового OTP-кода (`auth.testCode` и `testOtpDelivery` в `AuthModal` и `PointDetailsFields` / `point-details.application.ts`) **НЕ входит в P1** — это часть **P2 (`pilot-auth-telegram-otp`)**, чтобы не ломать текущие локальные и CI E2E-тесты до подключения реального Telegram-бота.

---

## 3. Вне границ slice (Explicit out of scope)

- Доставка OTP через Telegram-бота, allowlist 10–30 продавцов, fail-closed отключение `testOtpDelivery` / `auth.testCode` — **P2 (`pilot-auth-telegram-otp`)**.
- `ops/deployment/Caddyfile` (`X-Kaida-Client-IP`), rate limits публичных POST, ежедневные `purge`-задачи и ротация логов/бэкапов — **P3 (`pilot-perimeter-retention`)**.
- Вычитка казахских переводов всего приложения (`O-KK-PROOF` — после пилота).
- Встроенный чат поддержки, форма тикетов, переработка `/more/help`, новые API-эндпоинты, миграции БД, правки `src/app/seller/kaida.css`, любые изменения логики OTP/сессий/поиска/публикации.

---

## 4. Сверка с CJM (`PROJECT_RULES.md` §3.1)

Проверено по [CUSTOMER_JOURNEY_MAP.md](../../product/CUSTOMER_JOURNEY_MAP.md) на базе `main` `a911dc2`.

| Шаг CJM | Поведение в карте пути | Что делает P1 и соответствие |
|---|---|---|
| `P1-16.1` (Вход: телефон и код) | Пользователь вводит телефон в `AuthModal`, понимает зачем вход и может закрыть окно без потери контекста. | **Соответствует.** Добавляется короткая строка согласия со ссылками на `/terms` и `/privacy` (открываются в новой вкладке, не сбрасывая модалку и введённый номер). |
| `P1-16.3` (Открываю «Ещё») | Покупатель меняет язык, читает справку и конфиденциальность, обращается в поддержку Telegram KAIDA (отдельно от Telegram продавца), выходит или переходит в продавца. | **Соответствует полностью.** Закрывает разрыв CJM: в `/more` появляются «Конфиденциальность», «Условия использования» и «Поддержка в Telegram» (`@kaidasup` через env var, скрывается при отсутствии). |
| `P2-01.1` – `P2-01.3` (Перейти в продавца и войти) | Вход в кабинет через общий `AuthModal`; ясно, что телефон входа не становится публичным автоматически. | **Соответствует.** Согласие видно при входе, а в `/privacy` явно зафиксировано, что телефон входа не публикуется без указания в карточке точки; в `/seller/more` добавлены `/privacy`, `/terms` и «Поддержка в Telegram». |
| `P2-11.3` (Явное подтверждение изменений) | Продавец видит точный состав Change Set и явно подтверждает публикацию. | **Соответствует.** Устраняет пробел в `SellerConfirmChange`: блок `confirm.responsibility` виден на всех путях публикации/обновления/включения (включая `/seller/price-list`, `/seller/batch`, одиночное включение и однотипные правки из текста). |
| `P2-12.1` и `X-03.1`–`X-03.3` (Публикация, пост-проверка и жалобы) | Публикация без предмодерации + пост-модерация оператором, снятие карточек с нарушением, хранение аудита. | **Соответствует.** `/terms` и `/privacy` честно описывают немедленную публикацию без предмодерации, ответственность продавца по закону РК, пост-модерацию и хранение жалоб/снятий 1 год (`O-ABUSE` 2A). |
| `X-08.1` – `X-08.3` (Допуск реальных пользователей) | Фиксируем правила, политику и каналы поддержки; демонстрационные тексты не выдаются за реальные. | **Соответствует.** Убирает/закрывает `common.disclaimer` в `/more` и даёт реальные юридические страницы и канал поддержки для пилота. |

Несогласий с CJM нет.

---

## 5. Влияние на закрытые контракты (`PROJECT_RULES.md` §4)

| Закрытый контракт | Статус / влияние в P1 |
|---|---|
| `buyer-screens-mockup` | Сохраняется; в `/more` добавляются утверждённые PO 2026-12-19 ссылки (`/privacy`, `/terms`, Telegram-поддержка). |
| `buyer-nav-unify` | 4-пунктовая нижняя навигация не меняется; **явная узкая ревизия пункта приёмки #4** (удаление/скрытие `common.disclaimer` по решению PO 2026-12-19 `O-PRELAUNCH-COPY` 3A). |
| `buyer-help` | `/more/help` не меняется; `/privacy` и `/terms` повторяют его проверенный light-glass паттерн чтения и возврата. |
| `design-seller-more-batch-text` (E8) | `/seller/more` остаётся на токенах `seller-screen.module.css` (строки ≥ 52 px, `kaida.css` не трогается); добавляются 3 строки в существующий формат карточки. |
| `design-seller-preview-confirm` (E6) | Оформление `SellerConfirmChange` и текст `confirm.responsibility` сохраняются; охват `responsibility` расширяется на пропущенные пути публикации (`priceListReview`, `batch`, single `activate_offer`, single-group text update/activate). |
| `UX1A2-auth-modal` + `login-hydration-fix` | Focus trap, Escape, backdrop, возврат фокуса, `useSyncExternalStore` гидратация (`v0.0.145`) и OTP API не меняются; добавляется строка согласия под кнопкой на шаге телефона. |
| `perf-i18n` (PR #336) | Инвариант сохранён: полные тексты `/privacy` и `/terms` серверные (0 байт в клиентский словарь покупателя); в `buyer.*.ts` добавляется ≤ 8 коротких ключей меню и согласия (~0.6 КБ, далеко ниже порога `≤ 25 %`). В `tests/unit/perf-i18n-dictionaries.test.ts` заменяется/обновляется разовый pre-split хэш `BASE_HASH` на проверки структурных инвариантов (паритет `ru`/`kk`, непересечение `buyer`/`seller`, непустые значения, динамические семейства, запрет клиентского импорта `messages.ts`). |
| `design-ag2-buyer-glass`, `design-ag3-seller-glass`, `design-ag4-auth-operator-glass` | Сохраняются токены «Светлого атмосферного стекла», `Medeo Sans`, радиусы `4/8/12/16 px`, WCAG AA ≥ 4.5:1, `prefers-reduced-transparency` / `prefers-reduced-motion`, цели ≥ 44 / 52 px. |

---

## 6. Risk flags, Acceptance criteria и Verification

### Risk flags (`PROJECT_RULES.md` §5)
| Риск | Есть | Защита / проверка |
|---|---|---|
| DB migration / Public API / Concurrency / Data loss | нет | Никаких изменений схемы БД, API-маршрутов или хранения данных |
| Auth / Security / Privacy | **да (низкий)** | Ссылка Telegram строится только через `normalizeTelegramUsername` + `telegramLink` (fail-closed `null` для невалидных/invite значений); `rel="noopener noreferrer"`; в `AuthModal` не меняется ни логика OTP, ни focus trap |
| Performance / Bundle (`O-PERF-I18N`) | **да** | Юридические тексты — только Server Components; E2E `perf-i18n.spec.ts` проверяет отсутствие утечки других языков/поверхностей, гидратацию и лимит `≤ 25 %` |
| Presentation / Accessibility | **да** | `360 px`, `320 px + 200%`, desktop, `ru` и `kk`, `0 px` overflow, цели ≥ 44 / 52 px, контраст ≥ 4.5:1, клавиатурная навигация в `AuthModal` и на `/privacy`, `/terms` |

### Acceptance criteria
1. `/privacy` и `/terms` открываются для гостя и вошедшего пользователя на `ru` и `kk`, рендерят утверждённый PO текст из `LEGAL_TEXTS_DRAFT.md` (с заполненными реквизитами владельца, email и датой редакции), имеют кнопку «Назад» (`48×48 px`, возврат по истории или на `/more`), не показывают нижнюю навигацию и оформлены в стиле «Светлого атмосферного стекла» (`/more/help`).
2. Полные тексты `/privacy` и `/terms` **не попадают** в клиентский словарь покупателя (`perf-i18n.spec.ts` зелёный, buyer-словарь `≤ 25 %`, 0 предупреждений гидратации, 0 сырых ключей).
3. В `/more` (покупатель) и `/seller/more` (продавец) присутствуют «Конфиденциальность» (`/privacy`) и «Условия использования» (`/terms`), а при заданном валидном `NEXT_PUBLIC_SUPPORT_TELEGRAM_USERNAME` — внешняя ссылка «Поддержка в Telegram» (`https://t.me/<username>`, `target="_blank" rel="noopener noreferrer"`). При пустом или невалидном значении (включая invite-ссылки) пункт поддержки **скрыт** на обеих поверхностях и в юридических страницах.
4. В `AuthModal` (шаг телефона, на `/more`, `/login` и контекстных входах) под кнопкой «Получить код» видна строка согласия с кликабельными ссылками на `/terms` и `/privacy` (`ru` + `kk`), открывающимися в новой вкладке без сброса модалки; focus trap, Escape и возврат фокуса сохранены.
5. В `SellerConfirmChange` блок `confirm.responsibility` показывается на всех путях публикации/обновления/включения (включая `priceListReview`, `cardMode`, `textDraftBatch`, `groupTextItems`, однотипные текстовые правки/включения, `batch` и одиночный `activate_offer`), и не навязывается для чистой деактивации.
6. Демо-дисклеймер `common.disclaimer` полностью удалён из `/more` и из словарей `buyer.ru.ts` / `buyer.kk.ts` (решение PO `2A`). `auth.testCode` / `testOtpDelivery` в P1 не тронуты (относятся к P2).
7. `0 px` горизонтального переполнения и клиппинга на `360 px` и `320 px + 200%` (`ru` + `kk`) для `/more`, `/seller/more`, `/privacy`, `/terms`, `AuthModal` и `SellerConfirmChange`; `src/app/seller/kaida.css` не изменён.

### План верификации
- **Unit (`pnpm test:unit`):**
  - новый тест для резолвера `NEXT_PUBLIC_SUPPORT_TELEGRAM_USERNAME` (пусто, `@kaidasup`, `kaidasup`, `https://t.me/kaidasup`, невалидный формат, invite `+abc` / `joinchat/...` → fail-closed `null`);
  - обновлённый `tests/unit/perf-i18n-dictionaries.test.ts` (паритет `ru`/`kk`, непересечение, динамические ключи, отсутствие полных юридических текстов в клиентских словарях);
  - unit-проверка условия показа `confirm.responsibility` для всех типов `ChangeSet`.
- **E2E (`pnpm build` + Playwright `mobile` и `desktop`):**
  - новый `tests/e2e/pilot-legal-support-copy.spec.ts`: `/more` и `/seller/more` (с заданным и пустым `NEXT_PUBLIC_SUPPORT_TELEGRAM_USERNAME`), переходы на `/privacy` и `/terms` + Back, `ru`/`kk`, `AuthModal` consent links + focus trap, `SellerConfirmChange` на `/seller/price-list`, отсутствие `common.disclaimer` по умолчанию, геометрия `360 px` и `320 px + 200%` + 2x-скриншоты для ручной приёмки PO;
  - регрессия `buyer-help.spec.ts`, `buyer-nav-unify.spec.ts`, `perf-i18n.spec.ts` (включая `/privacy` и `/terms` в списке проверки!), `design-seller-more-batch-text.spec.ts`, `design-seller-preview-confirm.spec.ts`, `seller-manual-price-list.spec.ts`, `ux1a2-auth-modal` / `auth-otp-source.spec.ts`.
- **Финальный gate:** `pnpm typecheck`, `pnpm lint`, `pnpm test:unit`, `pnpm test:integration`, `pnpm build`, Playwright E2E, ручная приёмка PO по 2x-скриншотам, независимый **KAIDA Controller**, зелёный branch CI, merge и чекпоинт-тег.

---

## 7. Решения PO и утверждение P1 (2026-12-19)

1. **`1A` + `propenza@gmail.com` — утверждены тексты `/privacy` и `/terms` (`RU` + `KK`) в [LEGAL_TEXTS_DRAFT.md](LEGAL_TEXTS_DRAFT.md):**
   - оператор: `Оператор сервиса KAIDA.KZ (частный пилотный проект, г. Алматы, Республика Казахстан)` (KK: `KAIDA.KZ сервисінің операторы (жеке пилоттық жоба, Алматы қ., Қазақстан Республикасы)`);
   - контакты по персональным данным и юридическим обращениям: `propenza@gmail.com` (`mailto:propenza@gmail.com`) и поддержка в Telegram `@kaidasup` (динамически через `NEXT_PUBLIC_SUPPORT_TELEGRAM_USERNAME`);
   - дата редакции: `19.12.2026`.
2. **`2A` — демо-дисклеймер `common.disclaimer`:** полностью удалить вывод из `BuyerMore.tsx` и ключ из `buyer.ru.ts` / `buyer.kk.ts`.
3. **`3B` — авторизация цикла:** реализация на ветке `slice/pilot-legal-support-copy`, полная локальная проверка, независимый аудит KAIDA Controller, затем commit/push/PR/CI/merge/tag.

### Seams тестирования (для аудита KAIDA Controller)
| Seam | Уровень | Что ловит / что пропускает |
|---|---|---|
| `resolveSupportTelegram(raw)` | Unit | Ловит все форматы username, пробелы, пустоту, invite-ссылки (`+`, `joinchat`), невалидные символы → fail-closed `null`. Пропускает рендер в UI. |
| `getLegalDocument(kind, locale)` | Unit | Ловит наличие утверждённых реквизитов (`19.12.2026`, оператор, `propenza@gmail.com`), отсутствие `[ЗАПОЛНИТЬ`/`[PO ТОЛТЫРАДЫ`, структуру секций `ru`/`kk` и отсутствие полных текстов в клиентских словарях. Пропускает визуальный рендер. |
| `shouldShowConfirmResponsibility(items)` | Unit | Ловит все комбинации `create_offer`, `update_offer`, `activate_offer`, `deactivate_offer`, `reconfirm_offer`, `undo_reconfirm_offer` (одиночные и пакетные). Пропускает интеграцию с `SellerConfirmChange`. |
| `perf-i18n-dictionaries.test.ts` | Unit | Ловит паритет `ru`/`kk`, непересечение `buyer`/`seller`, непустые переводы, отсутствие `common.disclaimer`, запрет клиентского импорта `messages.ts` и отсутствие юридических секций в клиентском словаре. Пропускает реальный webpack-бандл (закрывается `perf-i18n.spec.ts`). |
| `/privacy`, `/terms`, `/more`, `/seller/more`, `AuthModal`, `SellerConfirmChange` | Playwright E2E | Ловит SSR/гидратацию, `ru`/`kk`, работу `NEXT_PUBLIC_SUPPORT_TELEGRAM_USERNAME` (задан vs пуст), навигацию Back, `AuthModal` consent + focus-trap, `confirm.responsibility` в `/seller/price-list`, удаление `common.disclaimer`, бюджет словаря `≤ 25 %` (`perf-i18n.spec.ts`), `0 px` overflow на `360 px` и `320 px + 200%`. |

---

## 8. Закрытие

- **Статус:** `CLOSED` (2026-12-19)
- **PR:** `#346` (`slice/pilot-legal-support-copy` → `main`)
- **Final head SHA:** `0f6d50b1e11d8cc80addd34f3d5d04a946c3fec9`
- **Merge SHA (`main`):** `920f33823c8d1cfdc7f74d8fd0854480f0cd3a69`
- **Branch CI (PR #346):** `verify` (`50407168103`, `50407246874`), `Analyze JavaScript / TypeScript` (`50407246719`), `CodeQL`, `Review dependency changes` (`50407247088`) — все PASS.
- **Merged-main CI (`920f338`):** `KAIDA verify` `50445331330` PASS; `CodeQL` `50445331298` PASS.
- **Annotated checkpoint tag (`origin`):** `v0.0.147-pilot-legal-support-copy` (проверен на `origin` через `git ls-remote --tags origin`).
- **Независимый аудит KAIDA Controller:** PASS.
- **Закрытый объём:** `O-LEGAL` (`/privacy`, `/terms` `RU + KK` как Server Components без роста клиентского словаря, строка согласия в `AuthModal`, полный охват `confirm.responsibility` в `SellerConfirmChange`), `B-PRIVACY-LINK`, `B-SUPPORT-TG` (fail-closed `NEXT_PUBLIC_SUPPORT_TELEGRAM_USERNAME` в `/more`, `/seller/more`, `/privacy`, `/terms`) и удаление демо-дисклеймера `common.disclaimer` из `O-PRELAUNCH-COPY`.
- **Явная граница:** отключение `testOtpDelivery` / `auth.testCode` в production остаётся в **P2 (`pilot-auth-telegram-otp`)**. Новой работы в P1 нет.
