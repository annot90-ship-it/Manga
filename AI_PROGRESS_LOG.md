# AI_PROGRESS_LOG — Manga AI

## 2026-12-22 — начальный технический аудит перед созданием единой модели

- Репозиторий: `annot90-ship-it/Manga`
- Ветка: `main`
- Проверенный HEAD на момент аудита: `c46246ed6d4afa1a69fb881482db53ab1433c69f`
- Версия приложения: `1.8.0`
- Главная спецификация: `MANGA_AI_MASTER_PROMPT.md`
- Статус: `AUDIT COMPLETE / MODEL IMPLEMENTATION NOT STARTED`

### 1. Фактическая архитектура текущего приложения

1. Главный OCR-модуль: `src/utils/ocrEngine.ts` (около 278 KB).
   - Импортирует `createWorker`, `PSM`, `Worker` из `tesseract.js`.
   - Создаёт и переиспользует worker pool Tesseract.
   - Основной публичный вход: `runComicOcr(...)`.
   - Дополнительный ручной вход: `runOcrOnSingleCropWithMeta(...)`.
   - Внутри много проходов, обработки ROI, фильтрации и эвристик.
2. Production-вызов `runComicOcr` найден в `src/components/ReaderWorkspace.tsx`. Ручное распознавание через `runOcrOnSingleCropWithMeta` используется ReaderWorkspace и BubbleTrainingWorkspace.
3. Контекст реплик и определение голоса сейчас отдельно реализованы в `src/utils/voiceAi.ts`, правила пола хранятся в `src/utils/genderRulesStore.ts`.
4. Коррекции и геометрические шаблоны хранятся в `src/utils/ocrCorrectionsStore.ts`. Формат DB v2 включает `textRules`, `missedBubbles`, `frameTemplates`, `ignoredRegions`, `pageSnapshots`.
5. `src/utils/ttsEngine.ts`, `sileroOffline.ts`, `voiceProfiles.ts` — существующая озвучка. Их не менять при AI-миграции без отдельного разрешения.
6. UI разделы: `ReaderWorkspace.tsx`, `BubbleTrainingWorkspace.tsx`, `SettingsView.tsx`; общая маршрутизация в `App.tsx`.

### 2. Что реально найдено из моделей/артефактов

- Есть Tesseract.js worker/core и русские данные `public/tessdata/rus.traineddata.gz`.
- Есть ONNX Runtime Web WASM runtime в `public/ort/` и зависимость `onnxruntime-web`.
- В дереве нет обнаруженных весов новой Manga-модели: не найдено файлов `.onnx`, `.pt`, `.pth`, `.safetensors` или аналогичного checkpoint для bubble/text/face/speaker model.
- `scripts/prefetch-models.mjs` загружает/проверяет Silero TTS, Tesseract Russian data и runtime assets. Он не загружает новую модель распознавания.
- В `package.json` нет PyTorch/transformers/training stack; training scripts и каталога `training/` в репозитории нет.
- В репозитории нет готового train/validation/test набора с разметкой bounding boxes, полными транскрипциями, speaker IDs и face identities.
- `public/ocr-corrections.json` содержит только одно seed text correction; `missedBubbles`, `frameTemplates` и `pageSnapshots` пусты.
- `public/gender-rules.json` — словарные правила, не обученная модель.
- Большой `public/custom-dictionary.txt` — лексический словарь, не OCR dataset.
- Существующие изображения/скриншоты могут быть полезны как исходные изображения, но без подтверждённых annotations они не являются готовым обучающим набором.
- В репозитории есть только три текущих тестовых файла: OCR wrap, OCR selection, adaptive contour/dedupe. Нет тестов нейросетевой модели, face matching, speaker association, memory archive или model inference.

### 3. Сборка

- Windows workflow: `.github/workflows/build.yml`.
- Он устанавливает npm зависимости, выполняет `prefetch-models`, TypeScript check, OCR tests, Windows NSIS build и ZIP/Release.
- При последней проверке workflow run для commit `c46246e` был `in_progress`; результат не подтверждён.
- Версия `1.8.0`; пока версия не повышалась.

### 4. Технический вывод — блокирующие зависимости

Пользовательская цель — одна общая обученная мультимодальная Manga AI, а не ансамбль независимых OCR/детекторов. Для неё необходимы:
- единая архитектура с общим визуально-языковым backbone и multi-task heads/decoder;
- размеченные страницы с регионами/текстом/типом окна/связью реплики с говорящим/ID персонажа;
- воспроизводимый training pipeline и GPU training;
- экспорт реального checkpoint в формат локального inference (предпочтительно quantized ONNX после проверки совместимости);
- интеграционные и регрессионные тесты.

Сейчас в репозитории нет ни такого датасета, ни checkpoint, ни training pipeline. Поэтому нельзя технически честно собрать и объявить готовую обученную модель только из имеющегося кода. Написание UI/обёртки или эвристического orchestrator не решит поставленную задачу и не должно выдаваться за полноценный AI.

### 5. Что не менялось в этом аудите

- Runtime-код не изменён.
- Старый OCR/Tesseract не удалён и не подменён.
- TTS/голоса не менялись.
- Пользовательские изображения/скриншоты/обучающие данные не удалялись.
- Версия приложения не повышалась.
- Новая модель не обучалась; checkpoint не создан.

### 6. Точный следующий технический шаг

1. Создать в репозитории единый dataset schema и конвертеры, которые собирают подтверждённые пользовательские исправления/аннотации в один multi-task формат (page image, bubble/text polygon, transcript, speaker ID, face/person ID, age category if explicitly labeled, source and confidence).
2. Добавить annotation/validation tooling и dataset audit, который считает реально доступные labels и не превращает непроверенные OCR predictions в ground truth.
3. Подготовить воспроизводимый GPU training notebook/script (Colab T4-compatible) для единой shared-backbone модели; разделить данные по страницам/главам, не допуская утечки.
4. Обучить модель на реальных подтверждённых данных и зафиксировать метрики/checkpoint. Если данных недостаточно, прямо показать недостающие классы/примеры и не выдавать случайно инициализированную модель за обученную.
5. После появления проверенного checkpoint реализовать ONNX inference и только затем переключать production-вызовы ReaderWorkspace с Tesseract на новую модель. Сохранить TTS и совместимость старых ручных данных.

**Точка остановки:** аудит завершён. Ни один runtime-файл не изменён. Следующая работа должна начинаться с dataset schema + проверяемого data pipeline, а не с косметического UI и не с удаления Tesseract до готовности replacement.


## 2026-12-22 — Этап B1: схема датасета и shared-model baseline

- Созданы `schemas/manga-ai-sample.schema.json`, `scripts/validate-manga-ai-dataset.mjs`, `training/train_shared_model.py`, `training/README.md`.
- Схема описывает страницу, нормализованный полигон, тип региона, русскую транскрипцию, speaker/person IDs, возрастную категорию только при явной разметке, источник и подтверждение пользователя.
- Валидатор проверяет JSONL, наличие изображений, безопасные относительные пути, полигоны, уникальность sample_id и статистику классов/подтверждений. Неподтверждённые OCR predictions не считаются ground truth.
- Trainer реализует один shared visual encoder и task heads: region mask, region kind, Russian CTC text, speaker, person. Обучение использует только подтверждённые пользователем непустые транскрипции. Train/validation/test делятся по split_group, требуется минимум три независимые группы.
- Код добавлен в репозиторий, но локальный запуск проверки/обучения ещё не выполнен. Размеченный набор в аудите не найден; checkpoint, метрики и ONNX не созданы. Не подключать baseline к production до обучения, held-out test и регрессионной проверки.
- Production OCR и TTS не менялись. Версия приложения остаётся 1.8.0.
- Следующий шаг: проверить JS/Python синтаксис в CI, конвертировать существующие подтверждённые пользовательские annotations/corrections (не predictions), получить реальный manifest и аудит классов; затем запустить GPU training и отдельно оценить test split.

Текущий HEAD после этапа B1: `70e6f4d5e963221d62fef9b5203cac81154db9c9` (последний из четырёх последовательных коммитов этапа).


## Уточнение состояния после фиксации handoff

- Последний коммит этапа B1 и журналирования: `12d9119c06467f0833da9db7dd7b14e00fa59944` (ветка `main`).
- Поиск файлов аннотаций/manifest в текущем репозитории Manga не обнаружил готовых совпадений. Это согласуется с аудитом: реального подтверждённого dataset пока нет.
- Для SHA `12d9119c06467f0833da9db7dd7b14e00fa59944` запрос связанных push workflow runs вернул пустой список; следовательно, CI результат не подтверждён. Локальные синтаксические и training tests также не запускались в этой сессии.
- Версия приложения не повышалась: добавлены исследовательские инструменты подготовки и обучения, production runtime не менялся.


## 2026-12-22 — Этап B2: импорт ручной разметки и тесты качества данных

- Изучен полный Git tree Manga: в репозитории есть скриншоты OCR-ошибок, изображения-примеры и public/ocr-corrections.json, но в базе corrections только одно seed text rule; missedBubbles/frameTemplates/pageSnapshots пусты. Скриншоты не содержат подтверждённых структурированных координат/транскрипций и не могут автоматически стать ground truth.
- Добавлен `training/import_human_annotations.py`: импорт JSON annotations с пиксельными полигонами, перевод координат в [0,1], привязка к исходным изображениям и split_group. Teacher proposals всегда остаются prediction; неподтверждённые метки остаются needs_review.
- Добавлена `training/ANNOTATION_FORMAT.md` с форматом ручной разметки и командами импорта.
- Валидатор `scripts/validate-manga-ai-dataset.mjs` дополнен проверкой, что одна page_id не попадает в несколько split_group.
- Добавлены `tests/manga-ai-dataset.test.mjs` и `tests/test_manga_ai_importer.py`: защита от утечки страниц, отказ считать teacher prediction обучающей меткой, подтверждение pixel-to-normalized conversion и защита от path traversal.
- package.json получил команду `test:ai-dataset`; Windows CI дополнен Python 3.11, node tests, py_compile importer/trainer и Python unittest.
- Локальные тесты в этой среде не выполнялись; ожидается результат GitHub Actions после последнего коммита. Обучение не запускалось: нет реального датасета с подтверждёнными метками. Checkpoint/ONNX отсутствуют.
- Production OCR/TTS не изменялись; версия приложения остаётся 1.8.0.
- Следующий шаг: дождаться CI, исправить только обнаруженные ошибки; затем начать фактическую ручную разметку реальных страниц (bubble/text polygons + transcripts + speaker/person IDs) и повторить dataset audit. Не запускать обучение на непроверенных данных.


## Контроль после этапа B2

- В Windows workflow оставлен один шаг проверки Manga AI: Node tests, Python py_compile и unittest. Дублирующий вызов npm test удалён.
- В Node test fixture исправлена сериализация JSONL: используется явный callback вместо передачи JSON.stringify напрямую в Array.map.
- Последний коммит кода: `e5ef38b3ee6787296b68dfec2891b9c573231b79`.
- GitHub Actions run для предыдущего workflow commit не вернулся через доступный commit-runs endpoint; CI не объявляется успешным. После последнего тестового коммита нужен новый фактический workflow result.


## 2026-12-22 — Этап B3: увеличение фрагментов без искажения пропорций

- В репозитории есть узкая длинная тестовая страница `public/test-manhwa-720x22000.jpg` и исходная демо-страница `1.jpg`. Синтетический атлас содержит искусственные типы рамок и подходит для геометрических smoke-тестов, но не заменяет реальные размеченные страницы.
- По требованию пользователя длинную страницу нельзя растягивать по ширине/высоте. Её нужно просматривать последовательными увеличенными участками; исходные координаты остаются привязаны к полной странице.
- `src/components/BubbleTrainingWorkspace.tsx`: preview crop увеличивается максимум в 4 раза с сохранением пропорций.
- `training/train_shared_model.py`: crop и polygon mask вписываются в квадрат модели с одинаковым масштабом; прежний resize в квадрат искажал узкие/длинные области.
- `training/README.md`: зафиксированы требования к просмотру, координатам и split_group.
- Это исправляет геометрию просмотра/подготовки примеров, но не создаёт ручную разметку и не обучает веса. Синтетический атлас не является подтверждённым ground truth.
- Версия приложения 1.8.0; production OCR/TTS не менялись. Проверки сборки и обучение не запускались.


## 2026-12-22 — Этап B4: увеличительный просмотр длинной демо-страницы

- В разделе «Облачка» добавлен просмотр первого исходного изображения выбранной манги отдельными вертикальными фрагментами.
- Доступны уровни 1×/2×/3×; изображение не растягивается, фрагмент строится из исходных пикселей с сохранением пропорций.
- Навигация перемещается шагом 75% высоты фрагмента, то есть соседние участки перекрываются на 25%.
- Загрузка выполняется через существующий tiled renderer; полный длинный bitmap не объединяется в один гигантский canvas.
- Это этап визуальной проверки/подготовки разметки. Контуры, текст и ID персонажей пока не записываются как подтверждённые labels; обучение весов не запускалось.
- Production OCR/TTS не изменялись. Версия приложения остаётся 1.8.0.
