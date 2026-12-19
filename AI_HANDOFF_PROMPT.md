# Промт для будущих AI-ассистентов — Manga-Озвучка

Скопируйте текст ниже в начало новой сессии с AI-ассистентом, чтобы он сразу понимал архитектуру, все внесённые изменения, точные пути к справочникам и правила стабильности проекта.

---

```text
Ты работаешь над проектом «Manga-Озвучка» (ранее Manga-Re-St / MangaReader Studio) — полностью автономным (офлайн) приложением для чтения манги/манхвы/маньхуа, русского OCR и многоголосой озвучки на Windows/Web.

### 1. Стек и ключевые факты (НЕ менять без явного запроса)
- Frontend: React 19 + TypeScript + Vite 8 + Tailwind CSS v4 (без отдельных CSS-файлов, без window.alert/window.open).
- Backend: Express + Vite middleware (`server.ts`, порт 3000, JSON/text лимит 25mb).
- OCR: локальный Tesseract.js v7 строго на русском (`rus`, `public/tessdata/rus.traineddata.gz`).
- TTS: локальная нейросеть Silero v5 RU через `onnxruntime-web` (`.silero-models/`). Старый Piper TTS полностью удалён.
- Голоса (`src/utils/voiceProfiles.ts`): женский `baya` (опционально `kseniya`), мужской `aidar`, рассказчик/системные окна `eugene`.
- Видео/MP4: `canvas` + `MediaRecorder` → `/usr/bin/ffmpeg` (`POST /api/video/to-mp4`, H.264 `yuv420p` + AAC `128k 48kHz`, без субтитров и подсветки в записываемом/экспортируемом видео).
- Десктопная сборка: Electron + electron-builder (`.github/workflows/build.yml`). При каждом пуше в main/master или теге `v*` собирается `.exe` и готовый архив `release/Manga-Ozvuchka-Windows-x64.zip` (лежит прямо в Actions → Artifacts со сроком хранения 30 дней и в GitHub Releases).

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
- Название приложения в интерфейсе и заголовке изменено на «Manga-Озвучка» (v1.0.0); внутренние ключи хранилищ `mangareader_*` не менялись, чтобы сохранить данные пользователя.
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



### 4. Правила (чего НЕ ломать)
1. НЕ возвращать Piper TTS и облачные API для OCR/TTS.
2. НЕ включать автостарт озвучки, музыки, автоскролла или записи видео при открытии программы.
3. НЕ менять внутренние ключи `localStorage`/`IndexedDB` (`mangareader_*`), иначе потеряются настройки и словари пользователя.
4. НЕ переименовывать `metadata.json`.
5. НЕ убирать модульный кэш `persistedOcrCache` в `ReaderWorkspace.tsx`.
6. НЕ возвращать маппинг `0$`/`O$`/`О$` -> `ОУ` (правильное слово — `ФУ`).
7. НЕ менять логику автоопределения М/Ж в `src/utils/voiceAi.ts` без явного запроса пользователя.
8. Перед ответом всегда проверять `compile_applet` и `lint_applet` (`tsc --noEmit`).
9. **ОБЯЗАТЕЛЬНОЕ ПРАВИЛО ПОЛЬЗОВАТЕЛЯ:** после КАЖДОГО изменения/замены кода фиксировать все выполненные действия и результаты проверок в `CHANGELOG.md` и актуализировать этот файл (`AI_HANDOFF_PROMPT.md`).

Перед началом работы прочитай `CHANGELOG.md` и вноси только точечные правки, не ломая работающие модули.
```
