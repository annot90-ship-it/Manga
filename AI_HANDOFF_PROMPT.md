# Промт для будущих AI-ассистентов — Manga-Озвучка

Скопируйте текст ниже в начало новой сессии с AI-ассистентом, чтобы он сразу понимал архитектуру, все внесённые изменения, точные пути к справочникам и правила стабильности проекта.

---

```text
Ты работаешь над проектом «Manga-Озвучка» (ранее Manga-Re-St / MangaReader Studio) — полностью автономным (офлайн) приложением для чтения манги/манхвы/маньхуа, русского OCR и многоголосой озвучки на Windows/Web.

**Текущая версия проекта:** `v1.1.6` (единый источник — поле `"version"` в `package.json`).

### 1. Стек и ключевые факты (НЕ менять без явного запроса)
- Frontend: React 19 + TypeScript + Vite 8 + Tailwind CSS v4 (без отдельных CSS-файлов, без window.alert/window.open).
- Версионирование: единый источник `package.json` (`"version"`) → `vite.config.ts` (`__APP_VERSION__` + `transformIndexHtml` для `<title>`/`og:title`) → `src/version.ts` (`APP_VERSION_LABEL`) → `TopBar.tsx`, левая панель `App.tsx`, окно «О программе», `document.title`; в десктоп-версии `electron/main.cjs` (`app.getVersion()`), `package.json` (`artifactName` + `nsis.uninstallDisplayName`), `.github/workflows/build.yml` (ZIP и отдельный GitHub Release тег `vX.Y.Z`).
- Backend: Express + Vite middleware (`server.ts`, порт 3000, JSON/text лимит 25mb).
- OCR: локальный Tesseract.js v7 строго на русском (`rus`, `public/tessdata/rus.traineddata.gz`).
- TTS: локальная нейросеть Silero v5 RU через `onnxruntime-web` (`.silero-models/`). Старый Piper TTS полностью удалён.
- Голоса (`src/utils/voiceProfiles.ts`): женский `baya` (опционально `kseniya`), мужской `aidar`, рассказчик/системные окна `eugene`.
- Видео/MP4: `canvas` + `MediaRecorder` → `/usr/bin/ffmpeg` (`POST /api/video/to-mp4`, H.264 `yuv420p` + AAC `128k 48kHz`, без субтитров и подсветки в записываемом/экспортируемом видео).
- Десктопная сборка: Electron + electron-builder (`.github/workflows/build.yml`). При каждом пуше в main/master или теге `v*` собирается `Manga-Ozvuchka-Setup-vX.Y.Z.exe` и готовый архив `release/Manga-Ozvuchka-vX.Y.Z-Windows-x64.zip` (публикуется отдельным релизом с тегом `vX.Y.Z` в GitHub Releases, чтобы прошлые версии сохранялись для отката; резервный upload в Actions → Artifacts на 1 день).

### 2. Где лежат все справочники, базы и модели (ВАЖНО)
1. Справочник слов (встроенный + расширенный словарь словоформ, лимит до 350 000 слов):
   - `src/utils/russianMangaDict.ts` — `1 640` базовых русских слов + автозагрузка `public/custom-dictionary.txt` (итого **`275 069`** активных форм), автоопределение шрифта `print` / `cursive`, удаление случайных дробей/палочек внутри кириллических слов (`П/ЛЕВАТЬ` -> `ПЛЕВАТЬ` с защитой `м/с`, `км/ч`, `и/или`, `м/ж`), сохранение регистра (`ВСЕ ЗАГЛАВНЫЕ` / `С большой буквы` / `строчные`), **защита окончаний** (`ENDING_SAFE_PAIRS`: `е↔ё/с`, `ь↔ъ`, `и↔й`, `о↔0`, `з↔3` на последних 2 буквах при `len >= 5` и последней букве при `len === 4`), усиленное исправление внутренней буквы `Л` (`л↔п/д/а` в `PRINT_CONFUSION_PAIRS` и `CURSIVE_CONFUSION_GROUPS`, двухпроходный `scanPass(false)` -> `scanPass(true)` строго вне окончания), быстрый O(L×K) поиск (`4.59 мс` на 500 слов), экспорт/импорт TXT и JSON, IndexedDB (`mangareader_dictionary_db_v1`).
   - `public/custom-dictionary.txt` — постоянный офлайн-словарь на **`275 000`** чистых русских словоформ (`4.99 МБ` UTF-8, А–Я, с падежами/числами/родами/временами и `ё`, отфильтрованы `859` обрезанных фрагментов вроде `сильн`/`сдела`/`любов`). Пересечение `hermitdave/FrequencyWords` (`count >= 3`) и `danakt/russian-words` (`cp1251`). Читается и сохраняется через `GET /api/dictionary` и `POST /api/dictionary` (лимит `350 000` слов) в `server.ts`, автоматически грузится при старте в `src/App.tsx`.

2. Справочник окон (облачка персонажей, плашки, системные окна LitRPG — 26 типов):
   - `src/utils/ocrCorrectionsStore.ts` — база правок OCR v2 (`textRules`, `missedBubbles`, `frameTemplates`, `ignoredRegions`, `pageSnapshots`), встроенный визуальный справочник `BUILTIN_WINDOW_CATALOG` на **26 типов окон** (`FRAME_SHAPE_GROUPS`: 11 персонажей Авто М/Ж, 8 рассказчик/вне-рамочный текст, 7 система/чат/экраны), `matchDistinctBuiltinTemplate()` (визуальный подбор для `system`, `system_alert`, `system_reward`, `scroll_panel`, `chat_blue`, `floating_black`, `colored_speech`), автоподбор формы `suggestFrameShape()`, редактирование `updateFrameTemplate()`, экспорт/импорт `ocr-corrections.json` и отдельного `window-catalog.json`, функция `getUserLearnedWordSet()`.
   - `public/ocr-corrections.json` — сохранённая база правок v2 (`seed-fu-0dollar`: `0$` -> `ФУ`, шаблоны рамок, `ignoredRegions`, снимки страниц; `GET /api/corrections` и `POST /api/corrections` в `server.ts`).

3. Справочники правил определения голоса (Мужской / Женский):
   - `src/utils/genderRulesStore.ts` — два независимых редактируемых справочника (`male` и `female`: `selfVerbs`, `selfAdjectives`, `selfIdentities`, `names`, `phrases`), `localStorage` (`mangareader_gender_rules_v1`), экспорт/импорт `gender-rules.json`, сброс к стандартным.
   - `public/gender-rules.json` — постоянный файл обоих справочников (`GET /api/gender-rules` и `POST /api/gender-rules` в `server.ts`, автозагрузка при старте в `src/App.tsx`).

4. Визуальный интерфейс справочников:
   - `src/components/DictionaryAndWindowsModal.tsx` — модальное окно с тремя вкладками: «Справочник слов» (TXT/JSON, drag-and-drop, «Добавить / Заменить», проверка слова «Печатный / Прописной»), «Справочник окон» (все 26 стандартных типов с фильтрами «Все / Персонажи М/Ж / Рассказчик / Система и чат» + пользовательские рамки, смена роли и формы, экспорт/импорт `window-catalog.json`) и «Голос М/Ж» (редактор мужского и женского справочников, тест реплики, экспорт/импорт `gender-rules.json`).
   - `src/components/WindowShapePreview.tsx` — уникальные SVG-превью всех 26 типов окон и показ сохранённой миниатюры рамки со страницы.

4. Локальные модели ИИ:
   - `public/tessdata/rus.traineddata.gz` — словарь русского OCR Tesseract.
   - `.silero-models/` — веса Silero v5 RU (`acoustic_v5_ru.onnx`, `vocoder_v5_ru.onnx`, `ngram_core.onnx`, `ngrams.json`, `exceptions.json`).

5. Остальные ключевые файлы и тестовые данные:
   - `src/components/ReaderWorkspace.tsx` — режимы `reader` и `training` («Читалка» и «Обучение»), интерактивные перетаскиваемые и 8-маркерные изменяемые рамки, точечный ре-OCR, «Запомнить рамку», «Обучение текста» (без создания озвучки), многострочные поля `AutoGrowTextarea`, автоскролл до 500 px/с, модульный кэш `persistedOcrCache`, подбор шаблона рамки (сначала пользовательские, затем `matchDistinctBuiltinTemplate`).
   - `src/utils/ocrEngine.ts` — русский OCR с фильтрацией пустого фона/арта/штриховки (`isArtworkNoiseRegion`, `hasNeutralDarkCaptionBackground` на `invertedDarkBoxCanvas`), 24-лучевым `detectEnclosingBubbleRing` (`speech` / `spiky` / `rect_box` включая угловатые шипастые облачка и рваные чёрные ореолы), поддержкой мелкого голубого чата на белом фоне (`isBlueChatComment`), кэшированием `setPsm`, удалением контура кружков + утончением штрихов, выпрямлением курсива (-11°), `stripEdgeBorderFragments`, `stripStraySlashesInsideWords`, `runOcrOnSingleCropWithMeta`.
   - `src/utils/voiceAi.ts` — склейка переносов (`joinHyphenatedWraps`, `joinBrokenLinePair`), раскрытие криков/смеха через дефис (`expandVocalScreamDashes`: `А-А-А` -> `а  а  а`, сохраняя `НАКОНЕЦ-ТО`, `кто-то`, `всё-таки`, `по-моему`, `из-за`) и анализ роли М/Ж/Рассказчик строго по двум справочникам (`genderRulesStore.ts`) с мужским голосом по умолчанию. **НЕ менять без явной просьбы пользователя.**
   - `src/data/demoSeries.ts` + `1.jpg` (исходная демо-страница 720×22000) + `public/test-manhwa-720x22000.jpg` (синтетический «Тестовый атлас рамок (720×22000)» со всеми 26 типами окон, мелким голубым чатом и приманками-логотипами `TURBO-X 900` и `STAR-99`).
   - `CHANGELOG.md` — полный журнал изменений.

### 3. Внесённые изменения (актуальный статус)
- Название приложения в интерфейсе и заголовке изменено на «Manga-Озвучка»; начиная с `v1.1.1` версия берётся из единого источника `package.json` (ранее в UI было жёстко написано `v1.0.0`, а в `package.json` было `1.1.0`). Внутренние ключи хранилищ `mangareader_*` не менялись, чтобы сохранить данные пользователя.
- Разделены «Сканировать страницу (ИИ)» и «Начать озвучку» (строго ручной старт, без автовоспроизведения при открытии/прокрутке).
- Чистое видео MP4 без субтитров и подсветки + режим ожидания записи (`isRecordingArmed`).
- Фоновая музыка по кругу (до 5 треков, старт строго вместе с озвучкой).
- Вкладка «Обучение»: интерактивные рамки (двигать и растягивать за 8 точек), «Распознать рамку», «Запомнить рамку» (по умолчанию «Авто (М/Ж)», сохраняет реальную миниатюру и форму), «Обучение текста» (правила OCR без озвучки + бейдж `печатный`/`прописной`), явная кнопка «Сохранить обучение».
- Все галочки правой панели «Читалки» (включая «Автоскролл с паузой») сохраняются в `localStorage` (`appSettings.ts`).
- Склейка переносов слов (`ПЛЕ- ВАТЬ` -> `ПЛЕВАТЬ`), очистка лишних штрихов/апострофов после `! ? …`, удаление дробей внутри слов (`П/ЛЕВАТЬ` -> `ПЛЕВАТЬ`), раскрытие криков через дефис (`А-А-А` -> `а  а  а`).
- Встроенный офлайн-словарь на 1 640 слов + подключён полный словарь русских словоформ **`public/custom-dictionary.txt` (275 000 форм, 4.99 МБ UTF-8; всего активно 275 069 форм, лимит 350 000)** + защита окончаний (`ENDING_SAFE_PAIRS`, без перебора алфавита по последним 1–2 буквам) + исправление внутренней буквы `Л` (`л↔п/д/а`). Тесты (`npx tsx`): `KEEP_EXACT 20/20`, `ENDING_PROTECTED 8/8`, `INTERNAL_L_PRINT 20/20`, `INTERNAL_L_CURSIVE 6/6`, `SAFE_ENDING 5/5`, `500 слов за 4.59 мс`.
- В `.github/workflows/build.yml` добавлена упаковка установщика в готовый `release/Manga-Ozvuchka-Windows-x64.zip` (сразу доступен в зелёном запуске GitHub Actions → Artifacts 30 дней и в Releases).
- В `package.json` (`build.files`) включены `public/ocr-corrections.json`, `public/custom-dictionary.txt` и `public/gender-rules.json`. Удалён `/bun.lock` (используется только `npm`).
- В `voiceAi.ts` убрано слепое чередование после мужской реплики и ложные срабатывания женского рода; по умолчанию для персонажей всегда выбирается `male`, женский — только по явному 1-му лицу из женского справочника (`Голос М/Ж`).
- Исправлены ложные срабатывания OCR на пустых участках арта/колоннах/штриховке лиц, добавлены угловатые шипастые и рваные чёрные ореолы (→ авто М/Ж), исправлены прямоугольные рамки рассказчика (`rect_box`), добавлено чтение мелкого голубого чата на белом фоне, ускорен OCR (`setPsm`, приоритет замкнутых рамок, единичный проход очистки краёв).
- Создан и протестирован `public/test-manhwa-720x22000.jpg` («Тестовый атлас рамок (720×22000)»). Реальный OCR-тест (`tesseract.js` + `rus`): `1.jpg` — 6/6 контрольных зон, атлас — 10/10 полос, голубой чат 7/7 с усилением контраста, логотипы-приманки (`TURBO-X 900`, `STAR-99`) отсеяны.
- Исправлена мобильная вёрстка (`App.tsx`, `TopBar.tsx`, `ReaderWorkspace.tsx`): добавлена верхняя полоса переключения `md:hidden` («Меню и скан» / «Страница» / «Озвучка» или «Правки») при `h-[100dvh] overflow-hidden`, portal-контейнеры не размонтируются, страница занимает почти всю ширину телефона (`sidePad = 20px`), нижняя панель прокручивается по горизонтали (`overflow-x-auto`). Отдельной мобильной версии нет — десктоп и телефон работают из одного SPA.
- **Исправлены 7 багов OCR по реальным фото главы (`src/utils/ocrEngine.ts`, 2026-12-19):**
  1. **Отсеяны ложные рамки на лицах со штриховкой (`#10`), колоннах/портале (`#16`) и крае крыши/деревьев (`#4` «ой»):** в **Pass 3a (`darkRois`)** добавлены `isArtworkNoiseRegion`, `hasNeutralDarkCaptionBackground` и фильтр коротких фрагментов; в `isArtworkNoiseRegion` добавлены `interiorDarkCols` (ловит вертикальные линии скорости при `v/h >= 1.50` и пересекающиеся балки `>= 3x2`); добавлен `hasCleanPaperBackgroundForUnframedShortText` (4-сторонний контроль фона вокруг бесрамочного текста `<= 3` букв).
  2. **Устранены разрывы облачков и пропущенные средние строки (`#2+#3`, `#7+#8`, `#12+#13`, «СЕГОДНЯ ВЫ ВЫБЕРЕТЕ...»):** Pass 2 больше не пропускает ROI из-за одной строки Pass 1 (`computeMergedVerticalCoverage` проверяет покрытие и внутренние разрывы) и заменяет частичные фрагменты полным результатом под общим `roiGroupId`; порог бумаги в `prepareCleanBubbleCrop` смягчён (`188` → `206`).
  3. **Белые прямоугольные рамки рассказчика (`rect_box`, `#12/#13`) больше не красятся в синий:** `detectEnclosingBubbleRing` переведён на точную аппроксимацию осей прямоугольника по узким кардинальным конусам (`|dx|>0.9`, `|dy|>0.9`); `mergeDualPassBoxes` даёт полному `rect_box` из Pass 2 приоритет над ошибочным одиночным `speech` из Pass 1.
  4. **Серая градиентная декоративная рамка рассказчика («СУ ЦЯНЬ СИН, СВЯЩЕННЫЙ МАГ 80-ОГО УРОВНЯ»):** добавлены `isNeutralFramedPanelBox` и `enhanceNeutralPanelCrop` (построчное выравнивание градиента + мягкая нормализация `gamma 1.5` + апскейл до `2×`, в тесте `conf: 0` → `70`).
  5. **CJK и ранги героев:** добавлены `CJK_CHAR_RE`, `isDegenerateShortRepetition` (блокирует «43, сай. сай. сай.», сохраняет «ХА! ХА! ХА!»), а также `HERO_RANK_TOKEN_RE` / `STANDALONE_HERO_RANK_RE` (сохраняют `S`, `A`, `B`, `C`, `D`, `E`, `F`, `SS`, `SSS`, `S+`, `A-`, `F!`, при отсеве `TURBO-X 900` / `STAR-99`). Тесты: `TEXT_CASES 22/22`, все 3 ложных фото отсеяны, обе рамки рассказчика `rect_box` (`24/24` и `22/22`).
- **Исправлено применение импортированного обучения и сопоставление шаблонов рамок (2026-12-19):**
  1. `findEnclosingFrameFromRgba` / `expandBboxToEnclosingFrame` (`ocrEngine.ts`) расширяют тесный текстовый `bbox` до настоящей внешней границы окна (`white` / `gray` / `dark`), а `ReaderWorkspace.tsx` (`applyTrainingPassToBlocks`) сопоставляет `frameTemplates` уже по внешней рамке и геометрии (`rect_box` / `spiky` / `speech`).
  2. `extractFrameFingerprintFromRgba` и `rgbToSaturation` (`ocrCorrectionsStore.ts`): медиана самых контрастных пикселей границы относительно `fillLuma` + подавление ложной насыщенности околочёрных цветов (`max < 24` → `0`); `matchFrameTemplate` учитывает семейство формы (`+80` штраф за конфликт `rect_box` ↔ `speech`/`spiky`) и `aspectRatio`.
  3. Импорт JSON (`ReaderWorkspace.tsx`, `DictionaryAndWindowsModal.tsx`) и сохранение новой рамки автоматически вызывают `persistCorrectionsToServer`, сбрасывают кэш активной страницы (`invalidateActivePageScanCache`) и сразу применяют правила/окна/шаблоны к текущей странице; `mergeDbs` (`preferIncoming: true`) обновляет существующие ID; `handleStartFullPageScan` автоматически пересканирует при изменении `correctionsDb.updatedAt`.
  4. `isSamePageKey` / `findPageSnapshot` сопоставляют страницы по нормализованному имени (без пути/расширения) + точным `WxH`; `userWords` (`getUserLearnedWordSet`) передаётся напрямую в `runComicOcr` → `cleanLine` / `joinClusterLines` / `clusterAndSortBoxes`.




### 3.1. Актуальное исправление OCR (2026-12-19 — по скриншотам пользователя)
- Для отсечения китайских/декоративных надписей, ошибочно превращённых Tesseract rus в короткие русские фрагменты, в `src/utils/ocrEngine.ts` используется дополнительная геометрическая проверка: ширина исходной строки сопоставляется с количеством распознанных кириллических/латинских букв. Проверка применяется к строкам всех основных проходов полного OCR; короткие нормальные русские реплики и отдельные ранги не отбрасываются этой проверкой.
- Светлые серые панели с умеренным холодным/лиловым оттенком допускаются в `detectTextRoiCandidates`, `isNeutralFramedPanelBox`, `detectEnclosingBubbleRing` и `findEnclosingFrameFromRgba`; насыщенные иллюстрации не должны приниматься без закрытой прямоугольной рамки.
- `runOcrOnSingleCropWithMeta` получает специальную нормализацию `enhanceNeutralPanelCrop` для распознанной светло-серой/лиловой рамки. Полный скан и одиночный OCR используют одинаковую подготовку текста для таких панелей.
- В `ReaderWorkspace.tsx` режимы «Распознать рамку» и «Обучение текста» расширяют исходное выделение до найденной внешней рамки через `expandBboxToEnclosingFrame` и вызывают `runOcrOnSingleCropWithMeta` с одинаковыми параметрами (`expandPx: 0`). Кнопка «Из скана» в обучении собирает все перекрывающиеся строки в порядке чтения, а не одну лучшую строку.
- Для неполных многострочных облачков: вертикальный bridge светлых OCR-областей увеличен на одну ячейку (24→32 px), порог повторного полного OCR для замкнутых рамок поднят с 0.56 до 0.62.
- Информационные записи проекта синхронизированы: `README.md`, `CHANGELOG.md`, это handoff-описание и встроенный текст «О программе» в `src/App.tsx`.
- Не менять существующие сохранённые рамки/роли, логику импорта обучения, словари, `localStorage` / IndexedDB ключи, фильтры леса/порталов/колонн или автоопределение голосов.
- Проверки: GitHub Actions запущен при обновлении `main`; до получения результата не считать `npm run lint` и Windows-сборку подтверждёнными.

### 3.2. Актуальное изменение — v1.1.1 (2026-12-20 — сквозное версионирование и правила отката)
- Введён единый источник версии (`package.json` → `1.1.1`) через `src/version.ts` + `vite.config.ts` (`__APP_VERSION__` и подстановка в `<title>` / `og:title`) и `electron/main.cjs` (`app.getVersion()`).
- Версия теперь синхронно видна в `TopBar`, левой панели рядом с «Manga-Озвучка», модальном окне «О программе», заголовке вкладки/окна Electron, имени установщика (`Manga-Ozvuchka-Setup-v1.1.1.exe`), строке в «Программах и компонентах» Windows (`nsis.uninstallDisplayName`), имени архива (`Manga-Ozvuchka-v1.1.1-Windows-x64.zip`) и теге GitHub Release (`v1.1.1`).
- В `build.yml` убрана перезапись одного тега `latest-windows` — теперь каждая версия сохраняется отдельным релизом `vX.Y.Z` для сравнения и отката.
- В `CHANGELOG.md` добавлена сводная таблица версий (`v1.0.0` → `v1.1.0` → `v1.1.1`) и инструкция по откату.
- Настроен Windows NSIS-установщик (`build/installer.nsh`, подключён через `build.nsis.include`, `deleteAppDataOnUninstall: false`): по умолчанию подставляется `D:\Manga-Ozvuchka` (если диск `D:` доступен), перед установкой тихо закрывается старая копия, запускается деинсталлятор старой версии и очищаются оставшиеся файлы программы в `$INSTDIR` и старой `D:\Manga-Озвучка` с сохранением данных пользователя в `%APPDATA%`. Версия по прямой просьбе пользователя оставлена `v1.1.1`.
- Миграция репозитория (ранее): удалён `bun.lock` (только `npm`), добавлен `.env.example`, проверено наличие `ffmpeg`.
- Логика OCR, словари, правила М/Ж, Silero v5 RU, видеозапись MP4, музыка и «Обучение» в `v1.1.1` НЕ затрагивались.

### 3.3. Актуальное изменение — v1.1.2 (2026-12-20 — объединение рамок, строгие правила окон, Lite-оптимизация, кнопка «Наверх ↑»)
- В `ocrCorrectionsStore.ts` в `FrameTemplate` добавлены `forceSingleBlock?`, `verticalMergeBoost?` (`1.0–2.2`), `paddingExpandPx?` (`0–16 px`), функции `normalizeTemplateBehavior`, `hasTemplateBehaviorRules` и строгий матчер `matchStrictBehaviorTemplate` (только пользовательские шаблоны, `score <= 40`, совпадение семейства формы). Поддержаны в экспорте/импорте `ocr-corrections.json` и `window-catalog.json`.
- В `ReaderWorkspace.tsx` добавлена кнопка **«Объединить рамки»** (выбор 2+ кусков, склейка с пересчётом аудио Silero) и **ручная галочка (выключена по умолчанию)** «Запомнить как правило для похожих облаков» в режимах объединения и редактирования реплики.
- В `ocrEngine.ts` `runComicOcr` принимает опциональный `frameTemplates`: строгие правила работают **только внутри одного замкнутого контура** (без слипания соседних облачков), `paddingExpandPx` ограничен `0–16 px`, все существующие фильтры и `stripEdgeBorderFragments` не менялись.
- В `DictionaryAndWindowsModal.tsx` добавлен бейдж правил (`Единый блок / Склейка ×N / Отступ +Npx`) и кнопка «Сбросить правило».
- В `server.ts` исправлено сохранение `ignoredRegions` в `GET/POST /api/corrections`.
- **Lite-оптимизация:** убраны все `backdrop-blur-*` (`App.tsx`, `DictionaryAndWindowsModal.tsx`, плашка субтитров `ReaderWorkspace.tsx`), добавлены микропаузы `yieldToUi(12)` между крупными шагами OCR (полосы / `uncoveredRois` / `darkRois`), `rAF`-защита для `liveWakeupRef` в `onScroll` (без `will-change: transform` на полотне 22 000 px).
- Рядом с масштабом в `ReaderWorkspace.tsx` добавлена кнопка **«Наверх»** (`ArrowUpToLine`: `scrollTop = 0` + остановка автоскролла).
- Восстановлен `build/installer.nsh` (для `D:\Manga-Ozvuchka` и автоудаления старой версии).
- **НЕ менялись:** `voiceAi.ts`, словари, Silero v5 RU, фильтры шума, видео MP4, фоновая музыка, ключи `mangareader_*`.

### 3.4. Актуальное изменение — v1.1.3 (2026-12-20 — фиксы OCR, ролей, ложных окон и `52-ГО`)
- В `src/utils/ocrEngine.ts`:
  - `uncoveredRois` (Pass 2): не отсекать подтверждённые `ring !== null || isNeutralPanel || isColorPanel` фильтрами иллюстраций/шума/бледности (из-за фона в отступе ROI); лимит `20 → 32`; порог `coverageFrac` для замкнутых рамок `0.62 → 0.72`; в `isArtworkNoiseRegion` правило #3 не бьёт по закрытым прямоугольным рамкам (`continuousDarkRows >= 2 && continuousDarkCols >= 2`).
  - `prepareCleanBubbleCrop`: `radialRing === 'speech'` перекрывает грубый `'rect_box'` (исправляет чёрные радиальные облака `#15`/`#17`, ставшие `Расск.`); в `uncoveredRois` для уже покрытых строк `speech`/`spiky` сбрасывают `isNarrationBox`/`isHeaderCandidate`.
  - Серые/металлические панели (`#36`): `detectEnclosingBubbleRing(..., true)` (`interiorMinLum 104`, `borderMaxLum 96`, кардинальный допуск `0.72`/`0.048`), `isNeutralFramedPanelBox` (`bgFrac 0.46`, `lum >= 108`), добавлена `isGrayGradientTextCrop` в `runOcrOnSingleCropWithMeta` (быстрый первый проход через `enhanceNeutralPanelCrop`).
  - Ложные окна: `stripUnmatchedEdgeQuotes`, ужесточён фильтр бесрамочного (`!ringKind`) короткого мусора `<= 3–4` букв в Pass 1 и Pass 2 (включая случаи с `...` на рубашке `#1` и `"че` на синем свечении `#12`).
  - Цифры: `fixNumericOrdinalConfusions` в `cleanLine` и `cleanSingleCropText` (`5Ё-ГО` / `5 Ё-ГО` / `5ё-го` / `5Е-ГО` / `5ЁГО` → `52-ГО`/`52-го`, без порчи `5-Е`/`5-ГО`/`50-ГО`).
- **НЕ менялись:** `voiceAi.ts`, словари, Silero v5 RU, `build/installer.nsh`, видео MP4, фоновая музыка, Lite-режим, ключи `mangareader_*`.

### 3.5. Актуальное изменение — v1.1.4 (2026-12-20 — единый OCR, расширение внутри рамки, мягкий серый fallback, `О/З/Б`, `Ж/Щ`)
- **ОБЯЗАТЕЛЬНОЕ ПРАВИЛО НА БУДУЩЕЕ (не нарушать):** логика OCR и постобработки для **полного сканирования страницы**, **«Обучения текста»**, **«Редактирование #N → Распознать рамку»** и **«Добавить → Распознать рамку»** должна оставаться **единой** (одинаковый внутренний кроп без чёрной обводки, одинаковый fallback при тонком/сером шрифте, одинаковые нормализации, `userWords` и словарь).
- В `src/utils/ocrEngine.ts`:
  - `findEnclosingFrameFromRgba(..., innerInsetPx = 0)` — при `innerInsetPx = 0` оставляет внешнюю границу для сопоставления шаблонов (`expandBboxToEnclosingFrame`), а при `innerInsetPx > 0` возвращает **внутреннюю** область окна (минус `4 px` от стенки).
  - Добавлены `expandBboxToInnerFrame` (экспорт для `ReaderWorkspace.tsx`) и `expandRoiToInnerFrame` (для Pass 2 `uncoveredRois`) с защитой от разрастания (`<= 2.6×` / `<= 85%` ширины-высоты).
  - Добавлены `hasDarkInkPixels` и общий `makeSoftGrayContrastCrop(canvas, roi, 6)` (мягкий линейный контраст в оттенках серого **без жёсткого бинарного порога** и с отступом `+6 px`). Используется и в Pass 2 (строго для `roiRing !== null || isNeutralPanel`), и в `runOcrOnSingleCropWithMeta` при пустом или `< 3` букв результате.
  - `fixNumericOrdinalConfusions` расширена внутри порядковых числительных (`-ГО`, `-ОГО`, `-Й`, `-Я`, `-Е`, `-Х`, `-МУ`, `-ОМУ`, `-М`, `-ОМ`): добавлены `О/о → 0` (`8О-ГО → 80-ГО`, `1О-Й → 10-Й`, `1ОГО → 10-ГО`), `З/з → 3` (`З-Й → 3-Й`, `1З-ГО → 13-ГО`), `Б/б → 6` (`Б-ГО → 6-ГО`, `5Б-ГО → 56-ГО`) с сохранением `5Ё-ГО`/`5Е-ГО → 52-ГО`, `5-Е`, `5-ГО`, `50-ГО`.
- В `src/utils/russianMangaDict.ts`:
  - Добавлена `findBrokenWideGlyphMatch` — **только** для слов, которых **нет** в словаре (275 069 форм) и `userSet`, проверяет замену `ік`/`iк`/`чк` → `ж` и `шч` → `щ` и принимает **только** однозначное точное совпадение со словарём/`userSet` (не трогает `ручка`, `очки`, `точка`, `бочка`).
- В `src/components/ReaderWorkspace.tsx`:
  - `handleRunSingleCropOcr` (`edit` и `add`) и `handleStartTextTrainer` переведены на `expandBboxToInnerFrame(ts, bbox, 4).bbox` (единый внутренний кроп с Pass 2). `applyTrainingPassToBlocks` и захват шаблонов оставлены на внешнем `expandBboxToEnclosingFrame`.
- В `build/installer.nsh`: восстановлен NSIS-скрипт (`D:\Manga-Ozvuchka`, тихое закрытие/удаление старой версии, сохранение `%APPDATA%`, явная метка `_skip_legacy_manga_cleanup:` вместо числового прыжка через макрос).
- **`src/utils/voiceAi.ts` НЕ менялся:** реплики вне облачков (`rect_box`, `dark_box`, `title_banner`, `floating_caption`) уже всегда идут как `neutral`, а слова `МАСТЕР`/`УРОВНЯ`/`РАНГ` внутри обычных `speech`/`spiky` облачков НЕ переводятся в рассказчика.

### 3.6. Актуальное изменение — v1.1.5 (2026-12-20 — фиксы обрыва многострочных рамок, `#37`, `#18`, `#13`, `#12`, `КРУГ`, `ОДНОКЛАССНИК`)
- По 8 скриншотам `v1.1.4` (`некро 1`) устранены первопричины в `src/utils/ocrEngine.ts`:
  - **`#37` (оставалась 1 средняя строка):** в `runOcrOnSingleCropWithMeta` `scoreCandidate` раньше обрезал `uniqueCyrLetters * 7` на `115` (≈17 букв), из-за чего 1 чистая строка побеждала 3 строки — порог поднят до `Math.min(420, uniqueCyrLetters * 6)` + бонус `lineBonus`; `tryPass` не выходит досрочно при `lineBands >= 2 && nonEmptyLines < lineBands`; `edgeCleanGray` (`SPARSE_TEXT`) и `makeSoftGrayContrastCrop(..., 6)` (+ `PSM.SPARSE_TEXT`) запускаются и при нехватке строк; в `enhanceNeutralPanelCrop` понижен порог `rowBg` (`118 → 96`, `hi 138→122`, `lo 40→32`, `gamma 1.45`) и поднят порог стирания сплошных границ (`0.68 → 0.78`); в `findEnclosingFrameFromRgba` синхронизированы серые пороги (`104/96`, `tol 0.085`, `0.72`, `maxMedDist 0.048`).
  - **Многострочные обрывы и пропуски (`#3+#4`, `#7`, `#8+#9`, `#26`, `#28`, `КРУГ`, `ОДНОКЛАССНИК`):** лимит `uncoveredRois` в Pass 2 поднят `32 → 48`; `outerPadMargin` снижен `32 → 10` (`edgeMargin 0.08 → 0.06`); мягкий серый fallback в Pass 2 теперь запускается также при `roi.y1 - roi.y0 >= 72` и неполном вертикальном покрытии (`hasInternalGap || coverageFrac < 0.62`); замена `filteredPassA` ослаблена с `nextLetters > prevLetters + 2` до `nextLetters > prevLetters`.
  - **`#18` (широкое чёрное звёздчатое облачко стало `Расск.`):** `prepareCleanBubbleCrop` принимает `confirmedRing` и при наличии кольца отключает `isLargeCenteredHeader`; Pass 2 принудительно выставляет `frameKind = 'speech'` и `isHeaderCandidate = false` (перекрывая `title_banner`); в `mergeDualPassBoxes` сбрасывается утечка `isHeaderCandidate`; в `clusterAndSortBoxes` добавлено голосование по `frameKind` / авторитетной группе `roi-*` вместо `.some(i => i.isNarrationBox)`.
  - **`#12` (прямоугольник рассказчика стал `M`):** в `detectEnclosingBubbleRing` и `findEnclosingFrameFromRgba` добавлено правило `razorStraight` (`medWallDist <= 0.018` и `close >= 78%`, минимум `14`); в Pass 1 добавлен fallback на `isNeutralFramedPanelBox` → `'rect_box'`.
  - **`#13` (огромная пустая синяя рамка поверх светящихся штанов):** в `isColorFramedPanelBox` требуется нейтральный белый/тёмный цвет чернил (`lum >= 225 && chroma < 48` или `lum <= 65 && chroma < 38` на светлой панели `>= 135`), `borderFrac >= 0.008`, а для непрямоугольных областей — однородная заливка (`panelStdLum <= 30 && panelFrac <= 0.85`).
- **НЕ менялись:** `voiceAi.ts`, словари, Silero v5 RU, `build/installer.nsh`, видео MP4, фоновая музыка, Lite-режим, ключи `mangareader_*`, единый OCR (сохранено постоянное правило раздела 3.5).

### 3.8. Актуальное изменение — v1.1.8 (2026-12-20 — повторный OCR многострочных облачков)
- Исправлено условие в Pass 2 `runComicOcr`: ROI больше не пропускается только по геометрическому пересечению с `isolatedBoxesCanvas` Pass 1.5. Pass 1.5 может выделить контур, но распознать только верхние и нижние строки; Pass 2 теперь получает возможность дочитать пропущенные средние строки. Дублирующиеся строки сводятся существующим `mergeDualPassBoxes`.
- Прочитан `Справочник облочков/bubbleDirectory.ts`: 30 описанных визуальных архетипов, типы реплик и правила character/narrator/skip_sfx. Пока используется как справочник для последующей классификации; не является набором графических эталонов и не заменяет анализ контура по пикселям.
- Изменены: `src/utils/ocrEngine.ts`, `package.json` (v1.1.8), `CHANGELOG.md`, `AI_HANDOFF_PROMPT.md`. Не менялись `voiceAi.ts`, словари, TTS, механика воспроизведения, настройки и ключи хранения.

### 3.7. Актуальное изменение — v1.1.6 (2026-12-20 — архитектурный фикс: Pass 1.5 заливка облачков от Pass 1 + масштаб `2.0×`)
- Диагностика реальным `tesseract.js` (`rus`) по скриншотам `image_92addf50.png` и `image_a894f3a3.png` выявила **3 истинные первопричины**, из-за которых `#3+#4`, `#6`, `#7`, `#8+#9` оставались одинаковыми в `v1.1.2–v1.1.5`:
  1. `detectTextRoiCandidates` (`lightRois`, `bridgeX=4, bridgeY=7`) склеивал белые облачка с небом/облаками/полями страницы в мега-блоки (`480×658` на `#3+#4`, `368×392` на `#7`, `296×202` на `#8+#9`) — из-за чего Pass 2 на них вообще не выполнялся.
  2. `prepareCleanBubbleCrop` оставлял `requestedScale = 1.0` для всех облачков выше `64px`, а `makeSoftGrayContrastCrop` снижал масштаб до `1.15×` при `h >= 220px` (многострочные облачка содержат мелкий шрифт `13–16px`, но их считали «крупными»).
  3. Пороги `line.confidence` (`52` в Pass 1, `44` в Pass 2, `36` в softCrop) выкидывали средние/широкие строки с confidence `22–43`, разрывая облачко на куски (`#3`+`#4`, `#8`+`#9`, `#7`, `#6`).
- В `src/utils/ocrEngine.ts` реализовано постоянное архитектурное решение:
  - Добавлен `isolateBubbleInteriorFromSeed` + **Pass 1.5**: из каждой строки Pass 1 запускается flood-fill строго до чёрной границы облачка (белые или нейтрально-серые рамки `#37`), отбрасываются утечки (`touchesEdge`), внешние шипы/небо/арт стираются в `#FFFFFF` без риска задеть широкие строки (`ОПОРОЙ НАШЕЙ`), фрагменты одного облачка (`#3`+`#4`, `#8`+`#9`) автоматически дедуплицируются в единое окно, выполняется `PSM.SINGLE_BLOCK` на `2.0×` бинаризованной (+ `softCanvas` / `enhanceNeutralPanelCrop` при необходимости) копии.
  - В `detectTextRoiCandidates` мост `lightRois` сужен `(4, 7) → (2, 4)` (лимит `40 → 48`).
  - В `prepareCleanBubbleCrop` и `makeSoftGrayContrastCrop` включён нормальный апскейл для многострочных облачков (`1.85×` / `2.0×`, потолок `1600px`).
  - Внутри **подтверждённого замкнутого контура** снижен `minConf` (`22` в Pass 1.5, `26` в Pass 2) и допуск `hasImplausibleRussianGlyphSpacing` (`0.95 → 1.18` в Pass 1.5).
- **НЕ менялись:** `voiceAi.ts`, словари, Silero v5 RU, видео MP4, фоновая музыка, Lite-режим, ключи `mangareader_*`.



### 4. Правила (чего НЕ ломать)
1. **ОБЯЗАТЕЛЬНО:** общаться с пользователем **ТОЛЬКО на русском языке**.
2. **ОБЯЗАТЕЛЬНОЕ ВЕРСИОНИРОВАНИЕ:** на КАЖДОЕ исправление/изменение кода увеличивать `"version"` в `package.json` (`+0.0.1` для багфиксов, `+0.1.0` для новых функций, `+1.0.0` для крупных переработок). Запрещено оставлять старый номер версии или хардкодить его в UI/установщике — всегда использовать `package.json` как единый источник.
3. **ОБЯЗАТЕЛЬНЫЙ ЖУРНАЛ И ПРОМТ:** после КАЖДОГО изменения кода записывать новую версию в `CHANGELOG.md` (что работало, что исправили, затронутые файлы, как откатить к прошлой версии) и актуализировать этот файл (`AI_HANDOFF_PROMPT.md`).
4. НЕ возвращать Piper TTS и облачные API для OCR/TTS.
5. НЕ включать автостарт озвучки, музыки, автоскролла или записи видео при открытии программы.
6. НЕ менять внутренние ключи `localStorage`/`IndexedDB` (`mangareader_*`), иначе потеряются настройки и словари пользователя.
7. НЕ переименовывать `metadata.json`.
8. НЕ убирать модульный кэш `persistedOcrCache` в `ReaderWorkspace.tsx`.
9. НЕ возвращать маппинг `0$`/`O$`/`О$` -> `ОУ` (правильное слово — `ФУ`).
10. НЕ менять логику автоопределения М/Ж в `src/utils/voiceAi.ts` без явного запроса пользователя.
11. Перед ответом всегда проверять `compile_applet` и `lint_applet` (`tsc --noEmit`).

Перед началом работы прочитай `CHANGELOG.md` (включая сводную таблицу версий для проверки регрессий и отката), подними версию в `package.json` и вноси только точечные правки, не ломая работающие модули.
```
