# Неиспользуемые тексты словаря — список для O-TRANSL (`O-PERF-I18N`, Шаг 3.3)

**Решение PO D-2 = A** (2026-12-17, [SLICE_CONTRACT.md](SLICE_CONTRACT.md) §10): эти ключи **не удаляются**. Они лежат в
словаре продавца (`src/i18n/dictionaries/seller.{ru,kk}.ts`), поэтому покупатель их не скачивает, а продавец получает их
вместе с остальными текстами кабинета. Список — входные данные для `O-TRANSL` (проверка казахских текстов носителем):
там решают, что из этого удалить, а что ещё понадобится.

**Как получен:** граф импортов от корневого layout и страниц `(buyer)` плюс поиск ключей в коде (литералы и шаблоны вида
`prefix.${…}`, полный список значений шаблона — в unit-тесте `tests/unit/perf-i18n-dictionaries.test.ts`). Ключ попал
сюда, если ни один файл `src/` не обращается к нему ни литералом, ни шаблоном. Всего: **275** из 1 427.

Оценка в контракте (§2.1, ~305) считала неиспользуемыми ещё 30 ключей, которые кабинет продавца собирает из частей:
формы числа через `pluralKey('card.willCreate', n)` → `card.willCreate.one|few|many` (`points.cards`, `showcase.points`,
`card.willCreate`, `card.willChange`, `card.summary`, `confirm.willPublish`, `actuality.taskCount`,
`actuality.taskHidden`, `actuality.bulkDone`) и пояснения `actuality.how2|7|14Text` через `${key}Text`. Они на экране
продавца используются, поэтому в этот список не входят (их наличие в словаре продавца проверяет тот же unit-тест).

## `actuality.*` — 1

| Ключ | Текст (RU) |
|---|---|
| `actuality.confirmedOn` | Подтверждено {when} |

## `auth.*` — 4

| Ключ | Текст (RU) |
|---|---|
| `auth.checking` | Проверяем вход… |
| `auth.signOut` | Выйти |
| `auth.signOutPhone` | Выйти ({phone}) |
| `auth.signingOut` | Выходим… |

## `availability.*` — 2

| Ключ | Текст (RU) |
|---|---|
| `availability.error` | Не удалось подготовить выключение. Попробуйте ещё раз. |
| `availability.submit` | Выключить отмеченные · {count} |

## `batch.*` — 2

| Ключ | Текст (RU) |
|---|---|
| `batch.eyebrow` | Пакетные изменения |
| `batch.pageTitle` | Пакетное изменение ассортимента |

## `brand.*` — 1

| Ключ | Текст (RU) |
|---|---|
| `brand.home` | KAIDA.KZ, главная |

## `buyer.*` — 3

| Ключ | Текст (RU) |
|---|---|
| `buyer.captionFresh` | Сначала актуальные |
| `buyer.captionNear` | Рядом с вами · сначала актуальные |
| `buyer.sellerLine` | Продаёте продукты? Откройте свою витрину |

## `cabinet.*` — 5

| Ключ | Текст (RU) |
|---|---|
| `cabinet.close` | Закрыть |
| `cabinet.contacts` | Контакты |
| `cabinet.offers` | Предложения |
| `cabinet.overview` | Обзор |
| `cabinet.title` | Кабинет продавца |

## `card.*` — 5

| Ключ | Текст (RU) |
|---|---|
| `card.dictate` | Надиктовать |
| `card.ownPrice` | Своя цена |
| `card.ownPriceFor` | Своя цена: {name} |
| `card.samePrice` | Как у всех |
| `card.sharedFields` | Название, «Цена за», фото и комментарий — общие для всех точек. |

## `clear.*` — 2

| Ключ | Текст (RU) |
|---|---|
| `clear.action` | Очистить |
| `clear.field` | Очистить поле «{field}» |

## `complaints.*` — 1

| Ключ | Текст (RU) |
|---|---|
| `complaints.retry` | Повторить |

## `confirm.*` — 6

| Ключ | Текст (RU) |
|---|---|
| `confirm.cardFailed` | Не удалось опубликовать. Всё введённое сохранено. |
| `confirm.noPhotos` | Без фото |
| `confirm.photos` | Фото |
| `confirm.photosCount` | {count} шт. |
| `confirm.points` | Точки |
| `confirm.status` | Статус |

## `contacts.*` — 8

| Ключ | Текст (RU) |
|---|---|
| `contacts.description` | Эти контакты будут видны покупателям в ваших предложениях. |
| `contacts.eyebrow` | Связь с покупателем |
| `contacts.loading` | Загружаем контакты… |
| `contacts.save` | Сохранить контакты |
| `contacts.saveError` | Не удалось сохранить контакты. |
| `contacts.saved` | Контакты сохранены. |
| `contacts.saving` | Сохраняем… |
| `contacts.title` | Контакты для покупателей |

## `context.*` — 2

| Ключ | Текст (RU) |
|---|---|
| `context.login` | Вход |
| `context.seller` | Продавец |

## `editor.*` — 27

| Ключ | Текст (RU) |
|---|---|
| `editor.back` | Назад |
| `editor.cancel` | Отмена |
| `editor.comment` | Комментарий |
| `editor.commentPlaceholder` | Например, привоз по утрам |
| `editor.createTitle` | Новое предложение |
| `editor.discard` | Не сохранять |
| `editor.discardText` | Введённое пропадёт. |
| `editor.discardTitle` | Закрыть без сохранения? |
| `editor.editTitle` | Изменить предложение |
| `editor.errorText` | Введённое не потеряно. Проверьте связь и повторите. |
| `editor.errorTitle` | Не удалось сохранить |
| `editor.keepEditing` | Вернуться к форме |
| `editor.next` | Далее |
| `editor.noChanges` | Вы ничего не изменили. |
| `editor.point` | Торговая точка |
| `editor.price` | Цена |
| `editor.priceInvalid` | Цена — число, до двух знаков после запятой, например 3200 или 3200,50. |
| `editor.pricePrevious` | было {price} |
| `editor.priceRequired` | Укажите цену. |
| `editor.product` | Товар |
| `editor.productAmbiguous` | Под это название подходит несколько товаров — уточните. |
| `editor.productNotFound` | Такого товара нет в каталоге — проверьте название. |
| `editor.productPlaceholder` | Например, баранина |
| `editor.productRequired` | Укажите товар. |
| `editor.submitting` | Сохраняем черновик… |
| `editor.summaryMany` | Исправьте поля ({count}), чтобы продолжить |
| `editor.summaryOne` | Исправьте одно поле, чтобы продолжить |

## `header.*` — 3

| Ключ | Текст (RU) |
|---|---|
| `header.searchLabel` | Поиск из шапки |
| `header.searchPlaceholder` | Найти товар — баранина, мёд, картофель… |
| `header.searchProduct` | Поиск товара |

## `home.*` — 2

| Ключ | Текст (RU) |
|---|---|
| `home.title.accent` | сейчас |
| `home.title.before` | Найди где товар есть |

## `hoursEditor.*` — 6

| Ключ | Текст (RU) |
|---|---|
| `hoursEditor.copied` | Будни заполнены как понедельник |
| `hoursEditor.from` | {day}, промежуток {n}: с |
| `hoursEditor.kindFor` | {day}: режим |
| `hoursEditor.removeInterval` | {day}: убрать промежуток {n} |
| `hoursEditor.sameWeekdays` | Как в понедельник — на все будни |
| `hoursEditor.to` | {day}, промежуток {n}: до |

## `language.*` — 3

| Ключ | Текст (RU) |
|---|---|
| `language.kkShort` | ҚАЗ |
| `language.ruShort` | РУ |
| `language.switch` | Язык интерфейса |

## `menu.*` — 2

| Ключ | Текст (RU) |
|---|---|
| `menu.close` | Закрыть меню |
| `menu.open` | Открыть меню |

## `more.*` — 3

| Ключ | Текст (RU) |
|---|---|
| `more.done` | Готово |
| `more.languageNote` | Всё, что вы ввели, сохранится. |
| `more.languageTitle` | Язык / Тіл |

## `nav.*` — 1

| Ключ | Текст (RU) |
|---|---|
| `nav.seller` | Продавцу |

## `notice.*` — 2

| Ключ | Текст (RU) |
|---|---|
| `notice.createdVisible` | Опубликовано — предложение видно покупателям |
| `notice.enabledVisible` | Предложение включено и видно покупателям |

## `offer.*` — 9

| Ключ | Текст (RU) |
|---|---|
| `offer.call` | Позвонить |
| `offer.moreContacts` | Дополнительные контакты |
| `offer.noPhoto` | Фото нет |
| `offer.open` | {name}: открыть карточку |
| `offer.point` | Торговая точка |
| `offer.primaryActions` | Основные действия |
| `offer.reportCard` | Пожаловаться на карточку |
| `offer.saving` | Сохраняем… |
| `offer.toSearch` | К поиску |

## `offerCreate.*` — 13

| Ключ | Текст (RU) |
|---|---|
| `offerCreate.continue` | Продолжить |
| `offerCreate.create` | Создать изменение |
| `offerCreate.creating` | Создаём… |
| `offerCreate.description` | Заполните товар и цену. Если торговой точки ещё нет, добавим её перед созданием изменения. |
| `offerCreate.error` | Не удалось создать изменение. |
| `offerCreate.locationRequired` | Выберите торговую точку. |
| `offerCreate.optional` | Необязательно |
| `offerCreate.point` | Точка: {name} |
| `offerCreate.priceRequired` | Укажите цену предложения. |
| `offerCreate.product` | Товар |
| `offerCreate.productRequired` | Укажите товар. |
| `offerCreate.resumed` | Торговая точка готова. Введённые данные товара сохранены — проверьте их и продолжите. |
| `offerCreate.title` | Добавить товар |

## `offerManage.*` — 11

| Ключ | Текст (RU) |
|---|---|
| `offerManage.active` | Активно |
| `offerManage.description` | Изменения применятся только после отдельного подтверждения. |
| `offerManage.empty` | Пока нет созданных предложений. |
| `offerManage.eyebrow` | Управление предложениями |
| `offerManage.inactive` | Выключено |
| `offerManage.loadError` | Не удалось загрузить предложения. |
| `offerManage.loading` | Загружаем предложения… |
| `offerManage.priceFirst` | Сначала укажите цену |
| `offerManage.priceRequired` | Требуется цена |
| `offerManage.review` | Проверить изменение |
| `offerManage.title` | Мои предложения |

## `offers.*` — 12

| Ключ | Текст (RU) |
|---|---|
| `offers.confirmedNow` | Подтверждено только что |
| `offers.confirmedOn` | Подтверждено {date} |
| `offers.confirmedToday` | Подтверждено сегодня, {time} |
| `offers.emptyText` | Добавьте товар и цену — после подтверждения предложение увидят покупатели. |
| `offers.emptyTitle` | Предложений пока нет |
| `offers.filterActive` | Активные · {count} |
| `offers.filterAll` | Все · {count} |
| `offers.filterEmpty` | В этом фильтре предложений нет. |
| `offers.filterInactive` | Выключены · {count} |
| `offers.moreActions` | Другие действия |
| `offers.moreActionsFor` | Другие действия: {name} |
| `offers.visible` | Видно покупателям |

## `overview.*` — 9

| Ключ | Текст (RU) |
|---|---|
| `overview.active` | активны |
| `overview.allOffers` | Все предложения |
| `overview.firstRunText` | Укажите товар и цену, торговую точку добавите по ходу. Покупатели увидят предложение после вашего подтверждения. |
| `overview.firstRunTitle` | Начните с первого предложения |
| `overview.inactive` | выключено |
| `overview.loadError` | Не удалось загрузить кабинет |
| `overview.points` | точки |
| `overview.recent` | Последние изменения |
| `overview.summary` | Сводка |

## `photos.*` — 2

| Ключ | Текст (RU) |
|---|---|
| `photos.limit` | Лимит |
| `photos.orderHint` | Первое фото — обложка. Удерживайте фото, чтобы перетащить, или нажмите на него, чтобы переставить кнопками. |

## `point.*` — 12

| Ключ | Текст (RU) |
|---|---|
| `point.address` | Адрес |
| `point.chooseExisting` | Выбрать из моих точек |
| `point.chooseFirst` | Сначала выберите точку |
| `point.continue` | Продолжить |
| `point.geoNo` | без координат |
| `point.kept` | Товар и цена сохранены: {summary} |
| `point.many` | Выберите точку для этого предложения |
| `point.name` | Название |
| `point.new` | Новая точка |
| `point.none` | Точек пока нет — создайте первую. |
| `point.one` | Предложение будет в этой точке |
| `point.title` | Где продаёте? |

## `points.*` — 3

| Ключ | Текст (RU) |
|---|---|
| `points.addShort` | Добавить точку |
| `points.description` | Выберите карточку, чтобы изменить данные точки. Контакты покупателей общие для всех точек. |
| `points.eyebrow` | Рабочий кабинет |

## `preview.*` — 2

| Ключ | Текст (RU) |
|---|---|
| `preview.noteChange` | Предпросмотр изменений. Покупатели видят прежнюю версию, пока вы не опубликуете. |
| `preview.noteNew` | Предпросмотр. Покупатели этого пока не видят: карточка не опубликована. |

## `price.*` — 4

| Ключ | Текст (RU) |
|---|---|
| `price.error` | Не удалось подготовить изменение цены. Попробуйте ещё раз. |
| `price.pendingBanner` | Изменение цены ждёт подтверждения. Пока вы не подтвердите, цена прежняя. |
| `price.rule` | Цена не изменится до «Подтвердить» на следующем шаге. |
| `price.submit` | Обновить цены · {count} |

## `priceList.*` — 1

| Ключ | Текст (RU) |
|---|---|
| `priceList.subtitle` | Измените цены или переключите наличие и примените всё за раз. |

## `report.*` — 9

| Ключ | Текст (RU) |
|---|---|
| `report.entry` | Пожаловаться |
| `report.login` | Войдите, чтобы отправить жалобу. Ваш черновик сохранится. |
| `report.loginReady` | Вы вошли. Нажмите «Отправить жалобу», чтобы отправить её. |
| `report.noPhoto` | В карточке нет фото. Выберите другую причину. |
| `report.send` | Отправить жалобу |
| `report.sendError` | Не удалось отправить жалобу. Нажмите «Отправить жалобу» ещё раз. |
| `report.sent` | Жалоба отправлена |
| `report.title` | Пожаловаться на карточку |
| `report.whatWrong` | Что не так? |

## `review.*` — 32

| Ключ | Текст (RU) |
|---|---|
| `review.active` | Offer активен |
| `review.address` | Адрес |
| `review.awaiting` | Ожидает подтверждения |
| `review.back` | Вернуться к продавцу |
| `review.batchDone` | Пакет из {count} изменений применён целиком. |
| `review.batchPending` | Пакет содержит {count} изменений. До подтверждения ни одно из них не применяется. |
| `review.comment` | Комментарий |
| `review.confirmBatch` | Подтвердить весь пакет |
| `review.confirmCreate` | Подтвердить и создать Offer |
| `review.confirmDeactivate` | Подтвердить выключение |
| `review.confirmError` | Не удалось подтвердить изменение. |
| `review.confirmUpdate` | Подтвердить изменение |
| `review.confirmed` | Подтверждено |
| `review.confirming` | Подтверждаем… |
| `review.createDone` | Предложение подтверждено. Offer создан. |
| `review.createPending` | Предложение ещё не применено. Offer пока не создан. |
| `review.created` | Offer создан |
| `review.deactivateDone` | Offer выключен. |
| `review.deactivatePending` | Offer ещё не выключен и остаётся доступен покупателям по обычным правилам поиска. |
| `review.deactivated` | Offer выключен |
| `review.loginHelp` | Чтобы открыть изменение продавца, войдите по телефону. |
| `review.notSpecified` | Не указан |
| `review.pageDescription` | Offer создаётся только после явного подтверждения. |
| `review.pageEyebrow` | Изменение продавца |
| `review.pageTitle` | Проверка изменения |
| `review.price` | Цена |
| `review.refreshDone` | Актуальность Offer подтверждена. |
| `review.refreshPending` | Актуальность Offer ещё не подтверждена повторно. |
| `review.status` | Статус: {status} |
| `review.updateDone` | Новые цена и комментарий применены. |
| `review.updatePending` | Новые цена и комментарий ещё не применены. Покупатели пока видят прежние данные. |
| `review.updated` | Offer обновлён |

## `search.*` — 31

| Ключ | Текст (RU) |
|---|---|
| `search.activeFilters` | Активные фильтры |
| `search.allowLocation` | Разрешить геолокацию |
| `search.close` | Закрыть |
| `search.distanceLabel` | Расстояние |
| `search.distanceNeedsLocation` | Для сортировки по расстоянию нужен доступ к местоположению. |
| `search.editFilters` | Изменить фильтры |
| `search.filteredEmptyText` | Без фильтров по запросу «{query}» есть {count}. |
| `search.filteredEmptyTitle` | С такими фильтрами ничего нет |
| `search.filters` | Фильтры |
| `search.filtersActive` | Фильтры, активно {count} |
| `search.filtersTitle` | Фильтры |
| `search.loading` | Ищем… |
| `search.locationDisable` | Не учитывать местоположение |
| `search.locationEnable` | Учитывать моё местоположение |
| `search.locationEnabled` | Местоположение будет учтено при следующем поиске. |
| `search.locationError` | Не удалось определить местоположение. Поиск работает без учёта расстояния. |
| `search.locationLoading` | Определяем местоположение… |
| `search.locationNeeded` | Чтобы искать рядом, нужно ваше местоположение. Без него работает «Сначала актуальнее». |
| `search.popular` | Популярное: |
| `search.radius1` | до 1 км |
| `search.radius3` | до 3 км |
| `search.radius5` | до 5 км |
| `search.radiusAny` | Любое |
| `search.removeFilter` | Убрать фильтр {label} |
| `search.reset` | Сбросить |
| `search.resetFilters` | Сбросить фильтры |
| `search.results` | Результаты поиска |
| `search.sortActuality` | Сначала актуальнее |
| `search.sortDistance` | Сначала ближе |
| `search.sorting` | Сортировка |
| `search.tryAgain` | Попробовать снова |

## `seller.*` — 21

| Ключ | Текст (RU) |
|---|---|
| `seller.addProduct` | Добавить товар |
| `seller.addProductHint` | Начните с товара, цену и описание можно ввести сразу |
| `seller.backCabinet` | Назад в кабинет |
| `seller.backChoice` | Назад к выбору |
| `seller.batchLink` | Изменить несколько товаров |
| `seller.cabinet` | Кабинет продавца |
| `seller.contactsLoadError` | Не удалось загрузить контакты. |
| `seller.createFirstPoint` | Создайте первую точку продаж |
| `seller.createPointIntro` | Создайте первую торговую точку. Контакты и местоположение можно добавить позже. |
| `seller.draftKept` | Данные товара сохранены в этом окне. Создайте точку, чтобы продолжить. |
| `seller.firstChoice` | С чего хотите начать? Можно сначала настроить торговую точку или заполнить товар. |
| `seller.incompleteHint` | Товары можно добавлять уже сейчас. Контакты и geo влияют только на показ покупателям. |
| `seller.managePointOffers` | Управляйте торговой точкой и предложениями. |
| `seller.managePointProducts` | Управляйте торговой точкой и товарами. |
| `seller.newProduct` | Новый товар |
| `seller.offerAfterConfirm` | Предложение появится только после проверки и вашего подтверждения. |
| `seller.profile` | Профиль продавца |
| `seller.readyHint` | Точка готова. Теперь можно добавлять и обновлять товары. |
| `seller.setupComplete` | Настройка завершена |
| `seller.startTask` | Начните с понятной задачи |
| `seller.tradingPoint` | Торговая точка |

## `showcase.*` — 2

| Ключ | Текст (RU) |
|---|---|
| `showcase.complete` | Дополнить |
| `showcase.statusNow` | сейчас |

## `switchOn.*` — 2

| Ключ | Текст (RU) |
|---|---|
| `switchOn.mixedSubmit` | Применить изменения · {count} |
| `switchOn.submit` | Вернуть на витрину · {count} |

## `textBatch.*` — 4

| Ключ | Текст (RU) |
|---|---|
| `textBatch.genericError` | Не удалось подготовить публикацию. Попробуйте ещё раз. |
| `textBatch.publish` | Проверить и опубликовать · {count} |
| `textBatch.publishEmpty` | Выберите готовые карточки |
| `textBatch.publishing` | Готовим публикацию… |

## `textInput.*` — 5

| Ключ | Текст (RU) |
|---|---|
| `textInput.unavailableDrafts` | Часть карточек из этого списка уже опубликована или удалена. |
| `textInput.uncertainCatalog` | Каталог: выберите товар вручную |
| `textInput.uncertainGeneric` | Проверьте данные |
| `textInput.uncertainPrice` | Укажите цену |
| `textInput.uncertainUnit` | Проверьте единицу измерения |

