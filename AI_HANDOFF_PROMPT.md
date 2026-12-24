## АКТУАЛЬНОЕ ДОПОЛНЕНИЕ (ВЫПОЛНЕНО) — 2026-12-24 / v1.17.0: улучшение обучения MangaSegNet-v1 + смысловая проверка фраз

**Реализовано (архитектура `MangaSegNet-v1`, 10 классов `SEG_CLASSES` и формат `Manga-AI-annotations.json` НЕ менялись):**
1. **Обучение / дообучение `MangaSegNet-v1`:**
   - `training/train_shared_model.py`: добавлен `_load_init_checkpoint` и флаг `--init-checkpoint` для безопасного дообучения с `.pt` чекпоинта в `segmentation`-режиме.
   - `training/adapt_bubble_weights_to_mangasegnet.py`: добавлен тайлинг длинных страниц (`overlap_ratio=0.25`), `train/val` split + сохранение лучшей эпохи по `val_loss` + `speech_bubble` IoU, `BatchNorm2d` eval-guard для `batch_size == 1`, кэширование teacher-весов с SHA-256 и `--teacher-weights`.
   - `обучающий материал для нового ИИ/АДАПТАЦИЯ_ВЕСОВ_MangaSegNet.md`: обновлён (без лишнего `safetensors`, добавлен пример `--init-checkpoint`).
2. **Смысловая проверка фразы перед озвучкой (Читалка):**
   - `src/utils/semanticPhraseCheck.ts` + `POST /api/manga-ai/semantic-check` (`server.ts`) + кнопка **«Смысл»** и встроенные подсказки в `src/components/ReaderWorkspace.tsx`.
   - Переиспользует уже загружаемую локальную `Qwen2.5-0.5B-Instruct-Q4_0`; если LLM не установлена или занята — автоматически выполняет быструю офлайн-проверку (словарь, обрезанные фразы, SFX/шум, водяные знаки, роль).
3. **Не затронуты:** архитектура `MangaSegNet-v1`, 10 классов `SEG_CLASSES`, `visualModelInference.ts`, формат `Manga-AI-annotations.json`, старый детектор.
4. **Следующий шаг для пользователя:** при готовности прогнать обновлённый `adapt_bubble_weights_to_mangasegnet.py` и `train_shared_model.py --init-checkpoint` в Colab с GPU.

---

## АКТУАЛЬНОЕ ДОПОЛНЕНИЕ — v1.16.9: Colab без GitHub Token

Репозиторий: `annot90-ship-it/Manga`, ветка `main`. Версия приложения остаётся `1.16.9`.

- `training/MangaSegNet_Colab.ipynb`, шаг 2: публичный clone/pull `https://github.com/annot90-ship-it/Manga.git` без токена и без авторизации.
- Для работы этого варианта репозиторий Manga должен оставаться публичным.
- Регрессионный тест `tests/manga-ai-colab-notebook.test.mjs` проверяет наличие публичного клонирования и отсутствие token/getpass/GIT_ASKPASS.
- Изменение касается только Colab-загрузки и теста; версия приложения не повышается, так как код приложения не менялся. Windows installer пересобирать ради этого изменения не требуется.
- Следующий шаг: запустить `npm run test:ai-dataset` и проверить синтаксис ячеек ноутбука; затем открыть актуальный блокнот в Colab и выполнить шаг 2.

## АКТУАЛЬНАЯ ПЕРЕДАЧА — v1.16.9: словарь защищён от потери при миграции

Репозиторий: annot90-ship-it/Manga, main. Версия: 1.16.9.

Дополнение к v1.16.8:
- Legacy dictionary IDB read теперь различает пустую базу и ошибку чтения. При ошибке миграция не помечается завершённой и старый IDB key не удаляется.
- Добавлена обработка blocked IndexedDB open request.
- Тест round-trip пакета с 350 000 словами добавлен в tests/manga-ai-unified-store.test.ts.

### CI blocker
Commit v1.16.9: f6e2b1c5aeac60700d9bbc0e9df5b298fefe6acd.
- AI Tests #341, run ID 51342180853, attempt 2, job ID 158616331446.
- Windows Installer #744, run ID 51342180809, attempt 2, job ID 158616344515.
- В обоих job: runner_id=0, runner_name пустой, steps=[], logs отсутствуют, artifacts=[]; повтор failed jobs не помог. Runner не был назначен, исходники не запускались. Официальная страница GitHub Status на 23.12.2026 не показывает активного инцидента Actions.
- Проверить GitHub Settings → Billing and plans → Budgets and alerts / Actions usage; Settings → Actions → General. Если ограничений нет, открыть обращение в GitHub Support с run/job IDs и временем UTC. Не переписывать workflow, пока runner не назначен.

### Не закрывать задачу до
1. Проверить успешный lint, OCR/AI tests, Python importer tests.
2. Проверить миграцию localStorage + старой dictionary IDB + legacy server GET и round-trip 350 000 слов.
3. Проверить общий package import/export из Dictionary, Manga AI и Training.
4. Получить Windows Release с Manga-Ozvuchka-Setup-v1.16.9.exe и Manga-Ozvuchka-v1.16.9-Windows-x64.zip и проверить assets. Пока этого нет — установщик не готов.

## АКТУАЛЬНАЯ ПЕРЕДАЧА — v1.16.8: словарь включён в единое хранилище

Репозиторий: annot90-ship-it/Manga, ветка main. Версия: 1.16.8.

### Изменения
- Единое хранилище теперь IndexedDB database manga-ai-unified-db-v1, object store documents, key root. Инициализация выполняется до React mount. localStorage root и старые AI keys мигрируют и удаляются только после успешной записи в IndexedDB.
- Custom Russian dictionary slot: manga-ai-custom-dictionary-v1; migration marker: manga-ai-custom-dictionary-migrated-v1. До 350 000 слов сохраняются в том же IndexedDB root, не в localStorage.
- Legacy dictionary IndexedDB читается только для однократной миграции; ключ удаляется после durable flush. Legacy server GET — read-only migration source; POST /api/dictionary отключён.
- Dictionary UI export/import использует общий Manga-AI-annotations.json. Legacy TXT/JSON dictionary import оставлен для совместимости.
- Package import ждёт durable IndexedDB flush; при неудаче training projection восстанавливает прежний общий store.
- Добавлен round-trip тест для 350 000 слов. Версия package.json: 1.16.8.

### Проверки и следующий шаг
1. Проверить свежие GitHub Actions runs для commit v1.16.8. Предыдущие AI Tests #339 и Windows Installer #742 падали без шагов/логов/артефактов; это не являлось результатом тестирования исходников.
2. Если jobs стартуют, исправить конкретные lint/test/build ошибки по логам, не делать рефакторинг.
3. Проверить миграцию localStorage + legacy dictionary IDB + server GET на тестовом профиле, включая 350 000 слов; подтвердить отсутствие потери и повторного восстановления удалённых слов.
4. Проверить export/import общего пакета из Dictionary, Manga AI и Training; убедиться, что словарь, OCR, память и аннотации возвращаются в один root.
5. Убедиться, что Windows workflow создал Manga-Ozvuchka-Setup-v1.16.8.exe и Manga-Ozvuchka-v1.16.8-Windows-x64.zip; проверить Release assets. Пока этого нет — установщик не готов.

## АКТУАЛЬНАЯ ПЕРЕДАЧА — v1.16.7: следующий этап — объединить пользовательский словарь

Репозиторий: `annot90-ship-it/Manga`, ветка `main`. Версия: `1.16.7`.

### Текущий статус
- AI annotations, OCR corrections/templates/snapshots, structured memory, agent memory/chat/settings/action log/undo-redo используют canonical `manga-ai-unified-data-v1`.
- Основные export/import точки Manga AI, Training и OCR используют один `Manga-AI-annotations.json` и общий handler.
- Server training dataset импортируется через staging/validation/atomic swap; manifest/images — производная проекция.
- Отдельный server OCR corrections POST отключён; GET оставлен для миграции старых профилей.

### Обязательный незавершённый пункт
Пользовательский словарь в `src/utils/russianMangaDict.ts` всё ещё хранится отдельно: IndexedDB `mangareader_dictionary_db_v1` (store `dictionary`, key `custom_words_txt`) и legacy server file `custom-dictionary.txt`; он не включён в `sharedData`. Максимум 350 000 слов — не переносить его в localStorage без проверки размера/квоты. Следующий этап: единый IndexedDB/file-backed canonical store для всех пользовательских данных, миграция словаря, общий export/import, обновление UI Dictionary; удалить/отключить старые записи только после подтверждения round-trip и сохранности полного словаря.

### Проверки перед готовым релизом
1. Исправить/обойти GitHub Actions runner provisioning: последние AI Tests/Windows Installer jobs завершались без steps и логов.
2. Успешно выполнить lint/TypeScript, OCR/AI tests, Python importer tests, Windows installer.
3. Проверить migration старого localStorage + IndexedDB dictionary + server legacy files без потерь.
4. Проверить один package export/import из всех UI точек, включая Dictionary, и проверить отсутствие дублей.
5. Проверить staging/rollback training dataset на Windows.
6. Проверить Release с EXE и ZIP. До этого не считать сборку готовой.

## АКТУАЛЬНАЯ ПЕРЕДАЧА — v1.16.6: OCR storage также унифицирован

Репозиторий: `annot90-ship-it/Manga`, ветка `main`. Версия: `1.16.6`.

Дополнительно к v1.16.5:
- OCR corrections не записываются в отдельный серверный файл. POST `/api/corrections` отключён; GET оставлен только для миграции старого файла/seed в canonical store.
- «Справочник окон» теперь экспортирует/импортирует общий `Manga-AI-annotations.json` тем же pack helper, что Training и Manga AI. Legacy window catalog JSON поддержан как импорт совместимости.
- Следующий шаг: проверить CI на доступном runner; все прошлые jobs завершались без steps/logs. Затем тестировать migration/round-trip/Colab/Windows installer. Не выдавать сборку как готовую до успешного CI и EXE+ZIP.

---

## АКТУАЛЬНАЯ ПЕРЕДАЧА — v1.16.5: единое хранилище, пакет и Colab имя согласованы

Репозиторий: `annot90-ship-it/Manga`, ветка `main`. Версия: `1.16.5`.

Дополнение к v1.16.4:
- Colab notebook и Python importer используют строгое имя `Manga-AI-annotations.json`.
- README описывает одно хранилище `manga-ai-unified-data-v1`, общий пакет и роль встроенного OCR seed.
- Следующий шаг неизменен: получить реально выполняющиеся CI jobs (последние прогоны снова завершались без steps/runner), пройти TypeScript + OCR/AI/Python tests, проверить транзакцию staging на Windows и полный round-trip в приложении; затем проверить EXE + ZIP. Не считать версию готовой до этого.

---

## АКТУАЛЬНАЯ ПЕРЕДАЧА — v1.16.4: единый store + транзакционный training import

Репозиторий: `annot90-ship-it/Manga`, ветка `main`. Версия: `1.16.4`.

### Реализовано
- Canonical local dataset: один localStorage document `manga-ai-unified-data-v1`; все ручные аннотации, OCR corrections/templates/snapshots, structured memory, agent memory/chat/settings/auto-speak/action log/undo-redo проходят через него.
- Однократная миграция десяти прежних ключей; удаление legacy keys только после успешной записи canonical document.
- Общий генератор и обработчик `Manga-AI-annotations.json`: package = images + normalized annotations + один sharedData. Основные import/export точки Manga AI и Training используют один helper.
- Batch import обновляет canonical store одной записью; при неуспешном серверном импорте прежний local store восстанавливается.
- Server training import теперь staging/transactional: импортёр и валидатор работают во временной папке; активный dataset меняется только после успешной проверки; при ошибке восстанавливается backup.
- OCR/window catalog exports перенаправлены на общий пакет. Тесты покрывают миграцию, единственный ключ, batch, round-trip, idempotence, rollback.

### Следующий обязательный шаг
1. Проверить CI runs для HEAD v1.16.4. Повторять jobs, если GitHub не выделяет runner; не считать пустые steps ошибкой исходников.
2. Получить успешные TypeScript/lint, OCR/AI tests, Python importer tests и Windows installer.
3. Проверить staging transaction на реальном Windows runtime: merge сохраняет прежние изображения, replace заменяет набор, validation failure оставляет прежний датасет, rename failure восстанавливает backup.
4. Проверить полный round-trip из каждого доступного UI импорта/экспорта, включая OCR settings: один и тот же файл, все компоненты читают общий store; training manifest/images соответствуют imported package.
5. Проверить localStorage quota на полном пользовательском наборе. При переполнении legacy keys должны оставаться на месте. Если объём не помещается, переносить тот же API на одно IndexedDB/файловое хранилище, не вводить параллельные источники.
6. После успешных тестов проверить Release и наличие EXE + ZIP. До этого сборка не готова.

### Границы
Только `annot90-ship-it/Manga`, ветка `main`. Не менять OCR/TTS/модельную логику. Не удалять старые данные до подтверждения миграции. Каждый этап документировать и показывать точный diff.

---

## АКТУАЛЬНАЯ ПЕРЕДАЧА — v1.16.3: общий store и пакет реализованы, CI проверка обязательна

Репозиторий: `annot90-ship-it/Manga`, ветка `main`. Версия: `1.16.3`.

### Реализовано
- Единый документ `manga-ai-unified-data-v1` в `src/utils/mangaAiUnifiedStore.ts`.
- Однократная миграция десяти legacy ключей: manual annotations, structured memory, OCR corrections, chat, agent memory, agent settings, auto-speak, action log, OCR undo, OCR redo. Старые ключи удаляются только после успешной записи canonical document.
- Все основные store wrappers и оба рабочих пространства читают/пишут через unified store.
- Единый формат `Manga-AI-annotations.json` формируется через `src/utils/mangaAiAnnotationPack.ts`; внутри только обучающие `images[]`, `annotations[]` и один полный `sharedData` (не дублировать legacy поля).
- Общий import handler сначала атомарно записывает unified data batch, затем импортирует training projection; при ошибке серверного импорта восстанавливает прежний canonical store.
- OCR/window-catalog exports используют общий пакет.
- Добавлены тесты `tests/manga-ai-unified-store.test.ts`.

### Следующие обязательные шаги
1. Проверить актуальный HEAD и свежие GitHub Actions runs для AI Tests и Windows Installer.
2. Получить реальные логи. Не путать runner_id=0/steps пусто с ошибкой исходников.
3. Исправить только подтверждённые TS/test/build ошибки. Выполнить TypeScript, все AI tests и Windows installer.
4. Проверить миграцию на реальном старом профиле: все десять legacy ключей должны перейти в один canonical document, legacy удаляются только после успешной записи.
5. Проверить export/import round-trip: из Manga AI, из Training и из OCR settings. Пакет должен быть строго `Manga-AI-annotations.json`; после импорта все компоненты читают одни и те же данные.
6. Сверить training manifest/images как производную проекцию canonical store; повторный импорт не должен создавать дубли.
7. Проверить лимиты localStorage на реальном объёме. Если единый JSON документ превышает квоту, не удалять legacy данные и не вводить новые отдельные хранилища; оценить перенос того же единого API на IndexedDB или один серверный data file.
8. Только после успешного CI и проверки EXE + ZIP считать сборку готовой.

### Границы
Только `annot90-ship-it/Manga`, ветка `main`. Не менять OCR/TTS/модельную логику. Не терять существующие данные. Версии, CHANGELOG, AI_PROGRESS_LOG и этот handoff обновлять на каждом этапе. В финале каждого этапа показывать точный diff.

---

## АКТУАЛЬНАЯ ПЕРЕДАЧА — v1.16.2: исправление экспорта; единое хранилище ещё не завершено

Репозиторий: `annot90-ship-it/Manga`, ветка `main`. Версия: `1.16.2`.

### Что исправлено в этом этапе
- `MangaAIWorkspace.tsx`: сохранение ширины/высоты ImageBitmap до `close()`; экспорт больше не читает размеры закрытого bitmap.
- `MangaAIWorkspace.tsx` и `BubbleTrainingWorkspace.tsx`: единое имя экспортного файла `Manga-AI-annotations.json`.
- Обновлены версия, CHANGELOG и AI_PROGRESS_LOG.

### Критически важное незавершённое требование
Пользователь требует один общий источник данных для приложения, существующего ИИ-агента и новой Manga AI: все изменения сохраняются туда; один файл `Manga-AI-annotations.json` экспортирует полный набор; импорт этого же файла восстанавливает его всем компонентам. Никаких независимых хранилищ/обучающих наборов/копий.

Аудит v1.16.1 показал, что это требование ещё не выполнено полностью: сейчас используются отдельные localStorage ключи для manual annotations, OCR corrections, structured memory, chat/agent memory и action log; обучение использует серверные `manga-ai/training/dataset/manifest.jsonl` и файлы страниц. Экспорт объединяет части в один пакет, но это не делает внутреннее хранение единым.

### Следующий обязательный этап — не пропускать
1. Спроектировать один canonical Manga data store/API, сохраняемый в пользовательском data directory и доступный всем компонентам приложения.
2. Перевести чтение/запись ручной разметки, OCR corrections/templates/missed bubbles/page snapshots, structured memory/dialogues, agent memory/chat/action log и подтверждённые обучающие примеры на этот store. Не создавать новые параллельные ключи/файлы.
3. Сохранить старые данные: выполнить однократную миграцию legacy localStorage и существующего training manifest/images в canonical store, с проверкой количества записей и без удаления источников до подтверждения миграции.
4. Оставить `manifest.jsonl`/извлечённые изображения только как производную training projection, автоматически пересоздаваемую из canonical store; не считать их вторым источником истины.
5. Оставить один общий export/import path и точное имя `Manga-AI-annotations.json`; повторный импорт должен быть безопасным/идемпотентным, а ошибка импорта не должна оставлять частично изменённые данные.
6. Добавить тесты round-trip: сохранение через каждый компонент → чтение остальными; export → clean import → сравнение набора; repeated import без дублей; migration preserving all legacy records; training projection parity.
7. Только после тестов отметить все три правила как выполненные.

### Сборка
v1.16.2 пока не считается проверенной пользовательской сборкой. Проверить свежие AI Tests, TypeScript/lint и Windows Installer workflow; при успехе проверить Release и наличие EXE + ZIP. Не сообщать о готовности до этого.

### Границы
Работать только в `annot90-ship-it/Manga`, ветка `main`. Не менять OCR/TTS/model logic или имена существующих функций/переменных без необходимости для общей системы. Сохранять все данные при миграции. Каждый этап записывать в CHANGELOG, AI_PROGRESS_LOG и AI_HANDOFF_PROMPT, повышать версию по существующей последовательности. В конце каждого ответа показывать точный diff.

---

## АКТУАЛЬНАЯ ПЕРЕДАЧА — v1.16.1: package import/export fixes

Репозиторий: `annot90-ship-it/Manga`, ветка `main`. Версия: `1.16.1`.

### Изменения текущего этапа
- `BubbleTrainingWorkspace.tsx`: agent-only JSON импортируется без вызова серверного обучающего endpoint; incomplete pack с единственным непустым массивом images/annotations отклоняется; локальное восстановление агента не блокируется отсутствием обучающих примеров.
- `MangaAIWorkspace.tsx`: изображения с неизвестным MIME реально перекодируются в PNG перед экспортом; проверяется итоговый размер пакета.
- Версия 1.16.0 → 1.16.1. Журнал изменений и прогресса обновлены.

### CI: известное состояние
Предыдущие AI Tests run #271 (ID 51314739164) и Windows Installer run #674 (ID 51314739245) завершились до выполнения шагов. Jobs имели runner_id=0/steps пусто, логи отсутствовали. Это не позволяет обвинять исходники и не подтверждает сборку. Новый commit должен запустить свежие workflows.

### Следующий обязательный шаг
1. Проверить новый HEAD и свежие AI Tests/Windows Installer runs.
2. Если jobs стартовали — получить логи и исправлять только конкретные ошибки.
3. Если снова runner_id=0 и steps пусты — зафиксировать инфраструктурный отказ GitHub Actions отдельно, не менять исходники наугад.
4. После успешных тестов проверить Release v1.16.1 и наличие обоих файлов EXE + ZIP. Не выдавать промежуточную сборку.

### Границы
Не менять OCR/TTS, архитектуру моделей, UI и схему подтверждённых аннотаций без отдельной доказанной причины. После каждого изменения показать точный diff.

---

## АКТУАЛЬНАЯ ПЕРЕДАЧА — v1.15.0: Colab import and private repository access

Репозиторий: annot90-ship-it/Manga, ветка main. Версия: 1.15.0.

### Установленная причина ошибки импорта

Пользователь загрузил ocr-corrections.json и получил Input must contain images[] and annotations[]. Это не обучающий экспорт. Файл содержит textRules, missedBubbles, frameTemplates, ignoredRegions, pageSnapshots; в нём нет исходных изображений страниц и подтверждённых ручных полигонов.

Правильный экспорт уже существует в UI: **Обучение → Облачка → Экспорт датасета (.json)**. Он создаёт Manga-AI-annotations-YYYY-MM-DD.json формата manga-ai-annotation-pack, содержащий images[] (оригинальные изображения в data_url) и annotations[]. Существующий importer уже умеет извлекать embedded PNG/JPEG/WebP, проверять подпись/размер изображения и нормализовать полигоны.

### Изменения v1.15.0

- training/MangaSegNet_Colab.ipynb: шаг 2 теперь авторизует clone/pull приватного main через скрытый getpass + временный GIT_ASKPASS; токен не встраивается в файл и не печатается. Шаг 3 проверяет схему до импорта, объясняет, какой файл выбрать, и отдельно отклоняет ocr-corrections.json.
- training/import_human_annotations.py: при обнаружении OCR corrections backup выводится конкретное объяснение и правильный путь экспорта; общая ошибка для прочих неподходящих JSON стала понятнее.
- tests/test_manga_ai_importer.py: добавлен тест неправильного формата.
- tests/manga-ai-colab-notebook.test.mjs: проверяются подсказки формата, hidden token input и GIT_ASKPASS.
- training/README.md, training/ANNOTATION_FORMAT.md, MANGA_AI_MASTER_PROMPT.md, CHANGELOG.md, AI_PROGRESS_LOG.md обновлены.
- package.json: версия 1.14.0 → 1.15.0.

### Что не делалось

Не преобразовывали OCR snapshots в training labels; не меняли схему датасета, trainer, архитектуру модели, production OCR, TTS или UI ручной разметки. Никаких весов ONNX не создано. Точность модели не заявляется.

### Следующий шаг

Пользователь должен открыть актуальный notebook v1.15.0, выполнить шаги 1–3 и загрузить Manga-AI-annotations-*.json, экспортированный из Manga. Затем проверить число подтверждённых строк и split_group. Если меньше трёх независимых групп, обучение должно остановиться до добавления разметки из других серий. После этого выполнить обучение, held-out evaluation и ONNX parity; не выдавать модель за production-ready только по успешному экспорту.

---

## АКТУАЛЬНАЯ ПЕРЕДАЧА — v1.14.0: запуск чата и автоозвучка

Репозиторий `annot90-ship-it/Manga`, ветка `main`. Версия приложения `1.14.0`.

Пользователь разрешил изменения кода и новую Windows-сборку после ошибки на установленной v1.13.0: `Cannot find module 'shebang-regex'` в цепочке `cross-spawn`.

### Изменения
- `package.json`: прямой runtime dependency `shebang-regex ^3.0.0`, явное включение `node_modules/cross-spawn/**/*`, `node_modules/shebang-command/**/*`, `node_modules/shebang-regex/**/*` в Electron Builder files; версия 1.13.0 → 1.14.0.
- `src/components/MangaAIWorkspace.tsx`: локальная настройка «Автоматически озвучивать ответы ИИ», default ON и сохранение в localStorage; ответы озвучиваются существующим Silero v5 RU через `speakSingleBlockAwaitable`, `loadVoiceProfiles`, профиль neutral/рассказчик. На размонтировании останавливается активная речь через `stopAllSpeech`.
- `.github/workflows/build.yml`: smoke-test разрешения `cross-spawn` и `shebang-regex` после установки зависимостей, затем повторная проверка из собранного `release/win-unpacked/resources/app`.
- Обновлены `CHANGELOG.md` и `AI_PROGRESS_LOG.md`.

### Границы
- Существующие OCR, agent/tool-calling, Silero engine, профили и TTS манги не переписывались.
- Микрофонный STT не добавлен: в исходниках не обнаружен существующий локальный STT runtime. Не добавлять облачный Web Speech fallback и не заявлять, что голосовой ввод готов.
- Автоозвучка включена по умолчанию; пользователь может отключить её справа в «Настройки ИИ». Текстовые ответы сохраняются в истории.

### Следующий обязательный шаг
Проверить последний GitHub Actions Windows workflow для main и Release v1.14.0: type-check, все тесты, NSIS installer, проверку модулей в `win-unpacked`, ZIP и два Release assets. Не сообщать о готовом установщике, пока run не завершён успешно и assets не подтверждены. При сбое читать конкретный лог и делать минимальную правку, не затрагивая OCR/TTS логику.

## АКТУАЛЬНАЯ ПЕРЕДАЧА — публикация установщика v1.13.0

Пользователь запросил готовый Windows installer для тестирования. Обнаружено, что workflow собирал EXE, но пропускал Release/ZIP/Actions artifact на обычном push в main из-за трёх условий `if: startsWith(github.ref, 'refs/tags/v')`.

Исправлено только `.github/workflows/build.yml`: шаги публикации GitHub Release, ссылки в Actions Summary и upload ZIP теперь выполняются для всех событий, которые уже разрешены триггерами workflow (push main/master, tag v*, workflow_dispatch). На push в main имя релиза и тега берётся из package.json, сейчас это v1.13.0. Версию приложения не повышать: это исправление доставки сборки, не изменение приложения.

После последнего документального HEAD `cdd65375a5640bd553c9a6049b9968377ea7cb6e` workflow commit: `3b8b0635ee0a7f2506453c99184d09445f15337c`. Следом обновлены история и этот handoff; дождаться свежего Windows run, проверить все build/test steps, release assets и наличие обоих файлов:
- `Manga-Ozvuchka-Setup-v1.13.0.exe`
- `Manga-Ozvuchka-v1.13.0-Windows-x64.zip`

Не считать установщик готовым до успешного завершения workflow и проверки опубликованных asset URLs. Не использовать старый v1.8.3 для теста v1.13.0. Не менять приложение, OCR, TTS, AI/model logic или package.json ради этой задачи.


## ДОПОЛНЕНИЕ К ПЕРЕДАЧЕ — ПЛАН СЛЕДУЮЩЕГО ОБНОВЛЕНИЯ: ПОЛНЫЙ ЖИЗНЕННЫЙ ЦИКЛ МОДЕЛИ

Документационное дополнение после v1.13.0. Пользователь отдельно разрешил изменить только два промпта и информационные документы. **В этом этапе исходный код приложения, интерфейс, архитектура, настройки, OCR, TTS, модели и сборка не изменялись и не должны изменяться.**

### Что пользователь хочет заложить в следующее обновление

Не ограничиваться разовым обучением и ручным импортом ONNX. Следующий большой этап должен превратить текущую основу в полноценную систему управления собственной Manga AI на протяжении всего срока её использования:

1. **Хранение и версии датасета**
   - локальная пользовательская разметка остаётся первоисточником;
   - создавать неизменяемый snapshot перед каждым обучением;
   - manifest, sample_id, происхождение примеров, split_group, подтверждение, контрольные суммы и сравнение версий;
   - только подтверждённая человеком разметка является ground truth; predictions не повышать автоматически до подтверждённых labels;
   - объединение/замена/миграция — с предварительным просмотром и резервной копией.

2. **Резервирование и восстановление**
   - отдельные backup для пользовательских данных, датасетов, checkpoint/весов и отчётов;
   - атомарное восстановление, проверка целостности и возможность отката;
   - никогда не удалять и не перезаписывать единственную копию пользовательских данных или рабочей модели.

3. **Повторное обучение без забывания**
   - фиксировать текущую стабильную модель как champion;
   - обучать новую candidate отдельно;
   - использовать старые и новые подтверждённые примеры совместно (replay), контролировать баланс классов и предотвращать утечку между train/validation/test по сериям/группам;
   - сравнивать candidate с champion на неизменных held-out и регрессионных наборах;
   - проверять все важные классы областей и OCR-сценарии;
   - автоматически не активировать candidate только по факту успешного завершения training;
   - при ухудшении оставить champion и предоставить rollback.

4. **Реестр опубликованных моделей**
   - отдельный GitHub-репозиторий только для проверенных весов/манифестов/отчётов;
   - версии модели отдельно от версии Manga и версии датасета;
   - SHA-256, размер, архитектура, контракт входов/выходов, совместимость приложения, отчёт held-out качества, parity и release notes;
   - не публиковать пользовательские исходные страницы и приватные аннотации;
   - крупные веса хранить через Releases или Git LFS, если это уместно.

5. **Безопасная установка обновлений модели в Manga**
   - показывать доступные версии, размер, совместимость и контрольную сумму;
   - загрузка только по явной команде пользователя, без фоновых загрузок во время чтения;
   - проверять файл и контракт до установки;
   - временная запись → проверка → атомарное переключение;
   - сохранять предыдущую рабочую модель и возможность отката;
   - поддерживать ручную установку локального ONNX и полностью офлайн-режим.

6. **Понятное управление**
   - отдельное место для версий датасета, запусков обучения, метрик, резервных копий, опубликованных моделей, установки и отката;
   - журналировать все действия;
   - ясно различать: пример сохранён, разметка подтверждена, snapshot создан, обучение выполнено, модель проверена, модель опубликована, модель установлена.

### Последовательность после проверки v1.13.0

1. Пользователь проверяет текущую программу и размечает страницы разных независимых серий.
2. Проверяется первый настоящий цикл: экспорт пакета → обучение через Colab → held-out оценка → ONNX parity → импорт → тестирование на новых страницах.
3. На реальных результатах проектируются snapshots и backup.
4. Затем реализуются champion/candidate, безопасное повторное обучение, сравнение и откат.
5. После этого создаётся отдельный model registry/repository и формат публикации.
6. В конце добавляется безопасное получение/обновление моделей в Manga и проводится проверка Windows/offline/low-resource.

### Ограничения, которые нельзя забывать

- По состоянию на v1.13.0 в репозитории нет подтверждённых обученных весов .onnx и размеченного корпуса с минимум тремя независимыми split_group.
- Четыре исходные страницы «Некромант» не являются ground truth и не дают независимых train/validation/test групп.
- Успешный ONNX parity подтверждает техническое совпадение PyTorch и ONNX, но не качество распознавания.
- Не обещать сохранение прежних знаний до реального сравнительного теста candidate и champion.
- Colab/GPU может использоваться для обучения; приложение и инференс должны оставаться пригодными для слабого CPU и офлайн-работы.
- Не менять Silero v5 RU TTS и действующий production OCR без отдельного прямого запроса.

### Жёсткая граница текущего документационного этапа

В рамках этого этапа разрешено обновить только:
- MANGA_AI_MASTER_PROMPT.md;
- AI_HANDOFF_PROMPT.md;
- AI_PROGRESS_LOG.md;
- CHANGELOG.md.

Не изменять package.json, исходники, тесты, workflow, notebook, веса и сборку. Не повышать версию приложения только за документационное дополнение. Следующий этап реализации начинать отдельно и только после проверки пользователем текущей версии.

---

## АКТУАЛЬНАЯ ПЕРЕДАЧА — C51 / Google Colab блокнот, объединение пакетов, шкала этапов и метрики IoU / v1.13.0

Репозиторий `annot90-ship-it/Manga`, ветка `main`, версия `1.13.0`.

### Что сделано в C51 / v1.13.0
1. **`training/MangaSegNet_Colab.ipynb`:**
   - Готовый русский блокнот `nbformat v4.5` для бесплатного обучения `MangaSegNet-v1` на GPU Google Colab без установки PyTorch на ПК.
   - Умеет загружать и объединять **несколько `.json` пакетов** разных манг, проверять `split_group >= 3` (на чистом Python и через `node`, если доступен), запускать `--mode segmentation --augment`, выводить held-out `mean_foreground_iou` / `per_class_iou`, экспортировать ONNX с parity и скачивать `manga-ai-seg-model.onnx`, `.parity.json` и `segmentation-report.json`.
2. **`server.ts`:**
   - Добавлен `GET /api/manga-ai/training/colab-notebook` (офлайн-раздача локального файла как attachment).
   - `POST /api/manga-ai/training/import-pack` теперь поддерживает `X-Import-Mode: merge | replace` (по умолчанию `merge`): импорт через временный `.jsonl` слиянием по `sample_id` в `manifest.jsonl` атомарно через `.tmp` + `rename`, чтобы загрузка пакетов из разных глав/манг по очереди **не стирала** предыдущие группы. Возвращает `mode`, `addedRows`, `totalRows`.
3. **`src/components/BubbleTrainingWorkspace.tsx`:**
   - Добавлена кнопка **«Скачать блокнот Google Colab (.ipynb)»**.
   - Добавлена **4-шаговая шкала прогресса** (разметка `≥ 3` групп → чекпоинт → экспорт и parity → офлайн `.onnx` в читалке), привязанная строго к реальным данным сервера/модели.
   - Добавлен выбор режима импорта (**«Объединить с текущим» / «Заменить датасет»**).
   - Добавлены чипы распределения классов (`dataset.classCounts` через `VISUAL_SEG_META`) и блок отображения held-out IoU метрик из `segmentation-report.json` (`mean_foreground_iou`, `val loss`, `test loss`, `тайлов`, `per_class_iou`).
4. **`scripts/prefetch-models.mjs`, `.github/workflows/build.yml`, `tests/manga-ai-colab-notebook.test.mjs`, `package.json`, `training/README.md`:**
   - `prefetch-models.mjs`: необязательная проверка `public/models/visual-model.onnx` (размер + SHA-256, без падения сборки если файла нет).
   - `build.yml`: добавлен `training/export_onnx_and_check_parity.py` в шаг `python -m py_compile`.
   - `tests/manga-ai-colab-notebook.test.mjs`: 3 новых автотеста (подключены в `npm run test:ai-dataset`).
   - `package.json`: версия `1.12.0` → `1.13.0`.
   - Обновлены `CHANGELOG.md`, `AI_HANDOFF_PROMPT.md`, `AI_PROGRESS_LOG.md`, `training/README.md`. Silero v5 RU TTS не затрагивался.

### Проверенные тесты и API в этой среде
- `compile_applet` (Vite build): **PASS**
- `lint_applet` (`tsc --noEmit`): **PASS**
- `npm run test:ocr`: **PASS**
- `npm run test:ai-dataset`: **PASS (10/10, включая 3 новых теста Colab-блокнота и prefetch-models)**
- `npm run test:ai-agent`: **PASS (35/35)**
- `python3 -m py_compile` (`train_shared_model.py`, `export_onnx_and_check_parity.py`, `import_human_annotations.py`, `test_manga_ai_onnx_export_contract.py`, `test_manga_ai_importer.py`): **PASS (`PY_COMPILE_OK`)**
- Живые HTTP-проверки после `restart_dev_server`:
  - `GET /api/manga-ai/training/colab-notebook`: **HTTP 200** (`attachment; filename="MangaSegNet_Colab.ipynb"`)
  - `GET /api/manga-ai/training/status`: **HTTP 200**
  - `POST /api/manga-ai/training/import-pack` (`X-Import-Mode: merge`, пустые массивы): **HTTP 400**

### Честные ограничения и точный следующий шаг (C52)
- Вся программная инфраструктура (ручная разметка, экспорт/импорт со слиянием, аугментации, обучение `MangaSegNet-v1`, блокнот Colab, экспорт+parity `.onnx`, офлайн-импорт, инференс в читалке, оверлей, fallback, метрики и автотесты) **полностью готова**.
- **Единственное, чего ещё не хватает для реальной обученной модели — человеческие данные:** нужно вручную разметить страницы минимум из **3 разных манг/серий** (`split_group >= 3`), прогнать обучение через `MangaSegNet_Colab.ipynb` (или локально), проверить held-out IoU и импортировать готовый `manga-ai-seg-model.onnx` в читалку.
- После получения и проверки качественного `visual-model.onnx` его можно положить в `public/models/visual-model.onnx`, чтобы он автоматически попадал в офлайн-сборку Windows (`build.files` уже включает `public/models/**/*`).

---

## АКТУАЛЬНАЯ ПЕРЕДАЧА — C50 / импорт пакета разметки, контроль split_group и экспорт ONNX из UI / v1.12.0

Репозиторий `annot90-ship-it/Manga`, ветка `main`, версия `1.12.0`.

### Статус предыдущего шага (C49 / v1.11.0)
- Пользователь выгрузил C49 / `v1.11.0` в GitHub и **сообщил, что обе сборки прошли успешно** (точные SHA коммита и ID прогонов в этом чате не передавались — не выдумывать).

### Что сделано в C50 / v1.12.0
1. **`server.ts`:**
   - Добавлена функция `runProcessCapture()` и `readJsonIfExists()`, а также `inspectDatasetSummary()` для анализа `manifest.jsonl`.
   - `GET /api/manga-ai/training/status` расширен полями `dataset` (`manifestExists`, `rowCount`, `confirmedCount`, `needsReviewCount`, `predictionsCount`, `pagesCount`, `allSplitGroupsCount`, `splitGroupCount`, `splitGroups`, `minimumSplitGroups: 3`, `classCounts`, `readyForTraining`), `segReport`, `sharedReport`, `parityReport`.
   - Добавлен `POST /api/manga-ai/training/import-pack` (`express.raw` `application/octet-stream` до 150 МБ + fallback для JSON-объекта): проверка структуры, временная директория, вызов `training/import_human_annotations.py` (строгая проверка Pillow и точных размеров), вызов `scripts/validate-manga-ai-dataset.mjs` (код `3` для `< 3` групп обрабатывается как штатное предупреждение), очистка temp в `finally`, возврат обновлённой сводки.
   - Добавлен `POST /api/manga-ai/training/export-onnx`: проверка отсутствия активного обучения и наличия `.pt` чекпоинта, запуск `training/export_onnx_and_check_parity.py`, чтение `.parity.json`, для `segmentation` — атомарная установка `visual-model.onnx` + `visual-model.meta.json` (SHA-256, `inputSize`, `source: 'exported'`) и копирование `visual-model.parity.json` в `VISUAL_MODELS_DIR`.
2. **`src/components/BubbleTrainingWorkspace.tsx`:**
   - В `exportManualAnnotations` добавлен clamp координат пиксельного полигона в `[0, width] × [0, height]` и счётчик независимых `split_group` с предупреждением при `< 3`.
   - Во вкладке «Обучение → Обучение ИИ» добавлены кнопки **«Импортировать пакет разметки (.json)»** и **«Экспортировать чекпоинт в .onnx»**, живая сводка датасета (строки, подтверждённые, страницы, `split_group N/3`, список групп, предупреждение при `< 3`), блокировка старта обучения при `readyForTraining === false` и показ статуса `ONNX parity`.
   - После успешного экспорта сегментации сбрасывается сессия ONNX и обновляется офлайн-статус.
3. **`training/README.md`:**
   - Добавлена краткая русская инструкция C50 по импорту пакета из интерфейса, обучению `MangaSegNet-v1 --mode segmentation --augment` (локально или в Google Colab), экспорту `.onnx` и офлайн-импорту.
4. **`package.json` + история:**
   - Версия `1.11.0` → `1.12.0`.
   - Обновлены `CHANGELOG.md`, `AI_HANDOFF_PROMPT.md` и `AI_PROGRESS_LOG.md`.
   - Существующий офлайн TTS Silero v5 RU не затрагивался.

### Проверенные тесты и API в этой среде
- `compile_applet` (Vite build): **PASS**
- `lint_applet` (`tsc --noEmit`): **PASS**
- `npm run test:ocr`: **PASS**
- `npm run test:ai-dataset`: **PASS (7/7)**
- `npm run test:ai-agent`: **PASS (35/35)**
- `python3 -m py_compile` (`train_shared_model.py`, `export_onnx_and_check_parity.py`, `import_human_annotations.py`, `test_manga_ai_onnx_export_contract.py`, `test_manga_ai_importer.py`): **PASS (`PY_COMPILE_OK`)**
- Живые HTTP-проверки после `restart_dev_server`:
  - `GET /api/manga-ai/training/status`: **HTTP 200** (полный `dataset`, `readyForTraining: false`)
  - `POST /api/manga-ai/training/import-pack` (невалидный JSON): **HTTP 400**
  - `POST /api/manga-ai/training/import-pack` (пустые массивы): **HTTP 400**
  - `POST /api/manga-ai/training/import-pack` (валидная структура в контейнере без Pillow): **HTTP 500** с понятным русским сообщением `pip install pillow`
  - `POST /api/manga-ai/training/export-onnx` (чекпоинт отсутствует): **HTTP 400**
  - `GET /api/visual-model/status` и `GET /api/models/status`: **HTTP 200**

### Честные ограничения и точный следующий шаг (C51)
- **Обученных весов `.onnx` и подтверждённого датасета с `split_group >= 3` пока нет** (в репозитории только 4 неразмеченные страницы «Некромант» одной главы).
- В лёгком Web-контейнере отсутствуют Python-пакеты `Pillow`, `torch`, `onnx`, `onnxruntime`, поэтому реальный импорт изображений с проверкой Pillow и обучение/экспорт `.pt → .onnx` проверяются на ПК пользователя, в Google Colab или в GitHub Actions CI.
- **Следующий шаг (C51):**
  1. Прогнать CI (GitHub Actions) после выгрузки `v1.12.0`.
  2. Разметить вручную страницы минимум из **3 разных манг/серий** (`split_group >= 3`) в «Обучение → Облачка», экспортировать `.json` и импортировать через новую кнопку в «Обучение → Обучение ИИ».
  3. Обучить `MangaSegNet-v1 --mode segmentation --augment` (локально или в Google Colab), экспортировать `.onnx` (с parity-отчётом) и импортировать в читалку для проверки реального качества распознавания и фильтрации `ignore_region`.
  4. Для полностью автономного Windows-установщика при релизе включить 3 файла Silero v5 RU и обученный `visual-model.onnx` в `public/models/` / `extraResources`.

---

## АКТУАЛЬНАЯ ПЕРЕДАЧА — C49 / офлайн ONNX-сегментация и аугментации реализованы / v1.11.0

Репозиторий `annot90-ship-it/Manga`, ветка `main`, версия `1.11.0`.

### Что сделано в C49 (все 4 пункта плана C48 реализованы)
1. **`training/train_shared_model.py`, `training/export_onnx_and_check_parity.py`, `tests/test_manga_ai_onnx_export_contract.py`:**
   - Добавлена компактная U-Net модель `MangaSegNet-v1` (10 классов: `background` + 9 `KINDS`), тайловый датасет `PageTileSegDataset` (перекрытие 25%, без искажения пропорций) и режим `--mode segmentation` (сохраняя `--mode shared` по умолчанию).
   - Добавлены аугментации (только на `train`): зеркало H/V, повороты 90°/180°/270° и ±15°, масштаб и умеренное растяжение/сжатие по осям, яркость/контраст/резкость/лёгкий шум (`--augment`).
   - Экспортёр поддерживает `MangaSegNet-v1` → ONNX opset 17 с динамическим batch, `onnx.checker` и CPU parity `.parity.json`.
   - Добавлены contract-тесты `ExportSegOutputs` и аугментаций.
2. **`server.ts`, `package.json`:**
   - Добавлены эндпоинты `/api/visual-model/status`, `/api/visual-model/file`, `POST /api/visual-model/import` (проверка `.onnx`, ≤80 МБ, protobuf header `0x08`, SHA-256, атомарная запись) и `DELETE /api/visual-model`.
   - `/api/models/status` теперь показывает `ort.wasm.min.mjs` и `visual-model.onnx` (imported/bundled/missing).
   - `/api/manga-ai/training/start` поддерживает `mode` (`segmentation` | `shared`) и `augment`.
   - `package.json`: версия `1.10.44` → `1.11.0`; `public/models/**/*` добавлен в `build.files`.
3. **`src/utils/visualModelInference.ts`, `src/types/manga.ts`, `src/utils/appSettings.ts`:**
   - Создан 100% офлайн инференс на встроенном `onnxruntime-web` (`/ort/`, без CDN): тайлы без искажения пропорций, softmax-порог, connected components, слияние пересекающихся областей и фильтр `filterTextRegionsByIgnoreMask`.
   - В `AppSettings` добавлены `detectionEngine` (`'classic_ocr' | 'onnx_segmentation'`, по умолчанию `'classic_ocr'`) и `showVisualModelOverlay` (`true`).
4. **`src/components/ReaderWorkspace.tsx`, `src/components/BubbleTrainingWorkspace.tsx`:**
   - В читалке при `detectionEngine === 'onnx_segmentation'` сначала запускается локальная ONNX-модель, затем в Tesseract передаются только текстовые области (исключая `ignore_region`), рисуется опциональный SVG-оверлей классов. Если `.onnx` не загружен — показывается честное предупреждение и срабатывает запасной классический OCR. Silero v5 RU TTS не тронут.
   - Во вкладке «Обучение → Модель ИИ» добавлены «Офлайн-готовность программы», «Визуальная ONNX-модель» (импорт с диска, удаление, переключатель движка, оверлей, кнопка «Проверить на текущей странице») и выбор режима обучения с аугментациями.

### Проверенные тесты в этой среде
- `compile_applet` (Vite build): **PASS**
- `lint_applet` (`tsc --noEmit`): **PASS**
- `npm run test:ocr`: **PASS**
- `npm run test:ai-dataset`: **PASS (7/7)**
- `npm run test:ai-agent`: **PASS (35/35)**
- `python3 -m py_compile` (`train_shared_model.py`, `export_onnx_and_check_parity.py`, `test_manga_ai_onnx_export_contract.py`): **PASS**
- **NEEDS CI (ML-зависимости отсутствуют в Web-контейнере):** запуск `tests/test_manga_ai_onnx_export_contract.py` с `torch`/`onnx`/`onnxruntime`.

### Что НЕ сделано и точный следующий шаг
- **Обученных весов `.onnx` пока нет** и подтверждённого корпуса с `split_group >= 3` **пока нет**.
- Следующий шаг: (1) прогнать GitHub Actions AI Tests на `v1.11.0` для проверки Python ML-тестов; (2) собрать подтверждённый датасет минимум из 3 независимых глав/групп (удобно добавить импорт/экспорт готового annotation pack JSON прямо из UI «Обучение»); (3) обучить `MangaSegNet-v1 --augment` на GPU (например, Google Colab), экспортировать `.onnx`, проверить parity и импортировать файл с диска в «Обучение → Модель ИИ»; (4) для полной офлайн-сборки Windows упаковать 3 файла Silero + готовый `visual-model.onnx` в `extraResources` / `public/models/`.

---

## АКТУАЛЬНАЯ ПЕРЕДАЧА — C48 / план 100% офлайн визуальной сегментации и аугментаций / v1.10.44

Репозиторий `annot90-ship-it/Manga`, ветка `main`, версия `1.10.44` (код UI/обучения в этом шаге ещё не менялся; обновлены только документация/промт/история после согласования требований + мелкие фиксы запуска в Web-среде).

### Что уже сделано в этом шаге
1. Выполнена миграция/проверка запуска в AI Studio (Node.js v22, npm, порт 3000, host `0.0.0.0`):
   - `server.ts`: добавлено расширение `.ts` к импорту `./src/utils/mangaAiAgentTools.ts` (для корректного разрешения в Node 22).
   - `server.ts`: fallback-маршрут продакшна заменён с синтаксиса Express 5 `'/{*splat}'` на Express 4 `'*'` (установлен Express `4.22.3`, ранее `'/{*splat}'` не матчился).
   - `.env.example`: добавлены переменные `PORT`, `MANGAREADER_MANGA_AI_MODEL_PATH`, `MANGAREADER_PYTHON_PATH`.
   - Проверки: `compile_applet` (Vite build), `lint_applet` (`tsc --noEmit`), `node --check server.ts` и HTTP 200 на `/`, `/api/models/status`, `/api/manga-ai/status`, `/api/corrections` — **УСПЕШНО**.
2. Проведён полный фактический аудит состояния проекта (подтверждено на диске):
   - Локально встроены: `public/tessdata/rus.traineddata.gz` (2.6 МБ), `public/tesseract-core/`, `public/ort/` (ONNX Runtime Web WASM), `.silero-models/ngrams.json` (2.3 МБ), `.silero-models/exceptions.json` (623 КБ).
   - Отсутствуют на диске (докачиваются по запросу при первом обращении/кнопке): `.silero-models/acoustic_v5_ru.onnx`, `vocoder_v5_ru.onnx`, `ngram_core.onnx` (~93 МБ суммарно, GitHub), и `.manga-ai-model/qwen2.5-0.5b-instruct-q4_0.gguf` (~429 МБ, Hugging Face).
   - Обученного `.onnx`/`.pt` визуальной нейросети нет; в `public/training-sources/necromant/` лежат 4 неразмеченные страницы одной главы.
   - У текстового помощника Qwen уже подключено 19 программных инструментов в `src/utils/mangaAiAgentTools.ts` (11 read-only + 8 `propose_*` с подтверждением).
3. Уточнены и зафиксированы требования пользователя в `MANGA_AI_MASTER_PROMPT.md` (новый раздел `## 15`):
   - Пользователю НЕ нужен «сверхразум» или облачный сервис.
   - Нужна **одна компактная 100% офлайн визуальная модель сегментации (`.onnx`)**, которая понимает форму облачка по смыслу (растянуто, сжато, уменьшено, отзеркалено по горизонтали/вертикали, перевёрнуто, слегка изменено), отделяет реальный текст (в облачках и текст рассказчика на картинках) от фона/декора/эффектов (`ignore_region`), размечает лица (`face`) и работает без конфликтующих фильтров.
   - Во время обычной работы **никаких обращений в интернет**.

### Точный план реализации для следующего шага (и для нового ИИ при переносе чата)
1. **Модернизировать `training/train_shared_model.py` (и тесты/экспорт):**
   - Добавить полноценную **геометрическую и фотометрическую аугментацию** только для `train`-сплита: случайное отражение по горизонтали/вертикали (зеркало), повороты (в т.ч. 90°/180° и малые углы), масштабирование и умеренное растяжение/сжатие (с синхронным преобразованием полигонов/масок), яркость/контраст/лёгкий шум.
   - Реализовать полностраничный / тайловый (с перекрытием, без искажения пропорций) режим **сегментации** на все 9 классов `KINDS` (`speech_bubble`, `spiky_bubble`, `narrator_panel`, `system_panel`, `free_text`, `text_glyphs`, `face`, `ignore_region`, `unknown`).
   - Обновить `training/export_onnx_and_check_parity.py` и unit-тесты под новый выход сегментации и проверку parity на CPU/ONNX Runtime.
   - Сохранить строгий контракт `split_group >= 3` (не обучать/не объявлять готовой на 4 страницах одной главы).
2. **Офлайн-загрузка, хранение и импорт `.onnx` модели внутри приложения (`server.ts` + UI):**
   - Добавить маршруты для статуса, безопасного импорта/сохранения локального файла `.onnx` с диска (в `MODEL_DATA_DIR/manga-ai/visual-model.onnx` с проверкой размера/формата) и раздачи встроенной модели по умолчанию из `public/models/` / `extraResources/`.
   - В `vite.config.ts` / `package.json` (`build.files` / `extraResources`) предусмотреть упаковку офлайн-моделей.
   - Добавить в `BubbleTrainingWorkspace.tsx` блок «Офлайн-модель и готовность» (импорт `.onnx` с диска, статус наличия всех локальных файлов: Tesseract, ORT WASM, 5 файлов Silero, визуальная `.onnx`).
3. **Офлайн-инференс через `onnxruntime-web` и единый поток без конфликтов:**
   - Создать модуль (например, `src/utils/visualModelInference.ts`), запускающий `.onnx` полностью локально через WASM из `/ort/` (без CDN и интернета).
   - Подключить его в `ReaderWorkspace.tsx` и `BubbleTrainingWorkspace.tsx` с явным переключателем режима: *«Классический OCR (Tesseract)»* vs *«Офлайн ONNX-сегментация»* (плюс визуальный оверлей найденных масок/боксов по классам и отброшенных `ignore_region`).
   - При активной ONNX-модели передавать в локальный Tesseract **только** регионы, распознанные моделью как текст (`speech_bubble`, `spiky_bubble`, `narrator_panel`, `system_panel`, `free_text`, `text_glyphs`), полностью исключая `ignore_region` и фон. Существующую озвучку Silero v5 RU не менять.
4. **Проверка и документация:**
   - Обновить `package.json` version (когда пойдёт код), `CHANGELOG.md`, `AI_PROGRESS_LOG.md`, `AI_HANDOFF_PROMPT.md`.
   - Прогнать `compile_applet`, `lint_applet`, Node-тесты и Python-тесты.

### Что НЕ сделано и НЕ заявлять готовым
- Код аугментаций, полностраничной сегментации и runtime `.onnx`-инференса в браузере **ещё не написан** — это следующий шаг сразу после этой фиксации.
- Обученных весов визуальной модели `.onnx` **пока нет**; подтверждённого корпуса с `split_group >= 3` **пока нет**.
- 3 бинарных файла Silero v5 RU и Qwen GGUF **не лежат на диске** в этом контейнере (подкачка в dev-режиме по запросу; для полного офлайна их нужно упаковать в релизную сборку через `prefetch-models`).

---

## АКТУАЛЬНАЯ ПЕРЕДАЧА — C47 / v1.10.44

Repo annot90-ship-it/Manga, branch main. C47 adds local training controls inside existing BubbleTrainingWorkspace and API routes in server.ts. It runs existing training/train_shared_model.py only after explicit user action, using MANGA_AI_DIR/training/dataset/manifest.jsonl and output under MANGA_AI_DIR/training/output. UI exposes epochs 1..100, batch 1/2/4, image size 128/192/256; defaults are low-resource. Python/PyTorch are not bundled; errors appear in the log. C47 does NOT implement in-app annotation pack import, full-page detection/inference, or production checkpoint integration. Existing OCR/TTS/reader behavior is unchanged. Next: run CI; implement safe in-app dataset pack import; then implement full-page detector/inference and checkpoint quality gates. Do not claim production-ready without confirmed multi-group dataset, ONNX parity, held-out metrics and app-level page tests.

## АКТУАЛЬНАЯ ПЕРЕДАЧА — C46 / v1.10.43

Repo `annot90-ship-it/Manga`, branch `main`, version `1.10.43`. C45 AI Tests run `51138680760` failed only in `tests/test_manga_ai_onnx_export_contract.py`: imported `KINDS as EXPORT_KINDS` but referenced undefined `KINDS`. C46 changes that assertion to `len(EXPORT_KINDS)`. TypeScript, OCR, 35 agent/archive tests and 12 dataset tests passed in C45. No production model, trainer, OCR/TTS or reader logic changed. Next: verify C46 AI Tests and Windows Installer; then continue adding the actual local training invocation and validated visual inference integration in the existing «Обучение» workspace. No trained checkpoint or full-page inference exists yet.

## АКТУАЛЬНАЯ ПЕРЕДАЧА — C45 / v1.10.42

Repo `annot90-ship-it/Manga`, branch `main`, version `1.10.42`. C45 aligns ONNX contract tests with shared trainer `KINDS` (now 9 visual region labels), adds `.mangaai` archive tests for `text_glyphs` and `ignore_region`, and verifies confirmed empty-transcript ignore-region samples count as trainable. C43 added the UI labels and trainer/schema/importer/validator support; C44 exposed active-page annotations to Manga AI chat and updated archive validation. CI status must be freshly checked; C43 Windows run was cancelled by a subsequent push and C43 AI tests were still running at last inspection. No production visual inference/checkpoint, OCR or TTS change. Next: verify C45 AI Tests and Windows build; then continue real visual inference integration and model training UI.

## АКТУАЛЬНАЯ ПЕРЕДАЧА — C44 / v1.10.41

Repo `annot90-ship-it/Manga`, branch `main`, version `1.10.41`. `.mangaai` archive validator accepts C43 annotation classes `text_glyphs` and `ignore_region`. MangaAIWorkspace sends up to 100 sanitized manual annotation records into chat context; new read-only tool `get_visual_training_annotations` returns annotations scoped to the active page, including region kind, text, speaker and person ID. Tool is registered in the local planner/schema and has a unit test for page filtering. It does not train weights or perform visual inference. No production OCR/TTS behavior changed. Next: verify C43 AI Tests and Windows Installer statuses; then run C44 CI and fix only confirmed failures. Continue visual model training/inference pipeline with real confirmed data; do not claim trained face recognition or full-page detection.

## АКТУАЛЬНАЯ ПЕРЕДАЧА — C43 / v1.10.40

Repo `annot90-ship-it/Manga`, branch `main`, version `1.10.40`. Existing «Обучение» workspace now exposes `text_glyphs` and `ignore_region` annotation kinds alongside existing bubble, narrator/system, free-text and face labels. Face/ignore samples can be confirmed without transcript; face can retain person ID. Schema, human importer, dataset validator and shared trainer accept the new labels. This is annotation tooling only: no trained visual checkpoint, ONNX runtime inference or full-page detector was added; no OCR/TTS/reader behavior changed. Next: verify AI Tests and Windows Installer for this exact HEAD, inspect artifacts only after success. Continue implementing unified visual inference/agent tools in the existing app; do not claim face recognition or model training is complete.

## АКТУАЛЬНАЯ ПЕРЕДАЧА — C42 / v1.10.39

Repo `annot90-ship-it/Manga`, branch `main`, version `1.10.39`. C41 failed because the Qwen smoke test retained an inner `try` without `catch/finally` after removal of nested disposal calls. C42 removes only that redundant inner try and its closing brace; outer try/finally still calls `llama.dispose()` once. C41's Windows Pillow installation remains. Next: verify C42 AI Tests and Windows Installer; inspect and provide installer only after successful completion and artifact verification. No visual model checkpoint exists; no approved 3+ independent split_group dataset.

## АКТУАЛЬНАЯ ПЕРЕДАЧА — C41 / исправления Windows CI

Repo `annot90-ship-it/Manga`, branch `main`, version `1.10.38`. C40 Windows workflow failed in dataset tooling because Pillow was not installed (`ModuleNotFoundError: No module named 'PIL'`) after C40 importer began verifying actual image data. Added explicit Pillow install step in `.github/workflows/build.yml`, before dataset tooling. C40 Qwen runtime smoke test reached success output; cleanup was simplified to dispose only the root `llama` object (which cascades to model/context) instead of explicitly disposing context, model and llama. No app logic, model architecture, OCR/TTS or annotation semantics changed.

Next: verify C41 AI Tests and Windows Installer; inspect artifacts only after successful completion. Continue dataset/inference contract audit. No visual model checkpoint; no human-confirmed 3+ independent split_group dataset. Do not claim trained or production-ready visual AI.

## АКТУАЛЬНАЯ ПЕРЕДАЧА — C40 / проверка целостности изображений разметки

Repo `annot90-ship-it/Manga`, branch `main`, version `1.10.37`. C40 adds importer validation: Pillow must decode/verify each page image, and actual image width/height must equal dimensions declared by annotation pack before normalized polygons are written. Prevents silent geometry scaling errors and corrupt/truncated files passing import. Tests now use valid PNG fixtures and cover dimension mismatch/corrupt images. No model, annotation semantics, training split, production OCR/TTS or app inference changed.

Next: verify C39 AI Tests and Windows Installer statuses; then run C40 AI and Windows workflows. No visual training until human-confirmed annotations span at least 3 independent split_group values; no trained visual checkpoint exists. No interim installer to user.

## АКТУАЛЬНАЯ ПЕРЕДАЧА — C39 / полный ONNX package import contract

Repo `annot90-ship-it/Manga`, branch `main`, version `1.10.36`. C38 AI Tests run `51125872564` completed `success`; TypeScript, OCR, AI dataset/agent and Python training/export tests passed. C38 Windows Installer run `51125872869` was still in progress at last check; do not assume installer success. C39 fixes a remaining exporter import gap: `CHARS` and `KINDS` are now imported in the same direct-script/package fallback as `MangaNet`, and checkpoint kind-label validation uses the shared `KINDS`. Added package-import regression test. Updated `training/README.md` to document sigmoid-probability thresholding for mask IoU. Version 1.10.35 → 1.10.36; CHANGELOG and AI_PROGRESS_LOG updated. Production OCR/TTS, architecture, annotation data and runtime inference unchanged.

Next: verify AI Tests and Windows Installer workflows on v1.10.36, then inspect actual installer/ZIP/release artifacts. Continue audit of visual inference preprocessing/postprocessing contract. No approved confirmed dataset with 3+ independent split_group and no trained visual checkpoint; do not fabricate labels, run training on source-only pages, claim visual model trained, or integrate untrained baseline into production OCR. No intermediate installer for user.

# ОБЯЗАТЕЛЬНОЕ ПРАВИЛО ВЫПУСКА — ТОЛЬКО ПОЛНОСТЬЮ ИНТЕГРИРОВАННЫЙ MANGA AI

Это правило имеет приоритет над более старыми разделами документов и историческими записями.

Пользователь разрешил полноценную реализацию и интеграцию Manga AI. Не выдавать пользователю промежуточные или экспериментальные сборки для тестирования. Не просить устанавливать отдельные версии для проверки каждого этапа. Единственная пользовательская тестовая сборка — итоговая, после завершения интеграции и обязательных проверок.

Внутренние CI, автоматические тесты и диагностические проверки обязательны. Запрет касается передачи пользователю незавершённого продукта как очередной версии для тестирования.

## Критерии готовности
1. Один интегрированный агент, а не чат-оболочка вокруг языковой модели.
2. Реальное выполнение разрешённых действий внутри Manga через проверяемый набор инструментов: чтение состояния активной манги и страницы, анализ OCR и областей, поиск реплик и персонажей, адресные исправления, сохранение подтверждённых знаний, журнал и отмена там, где поддержано приложением.
3. Единый контекст и долговременная структурированная память: диалог, книги, главы, страницы, персонажи и устойчивые ID, реплики, пользовательские исправления, подтверждённые обучающие примеры, версии моделей.
4. Реальный визуальный тракт для облачков, рамок, текста, лиц и говорящих. Словари, эвристики, Qwen и старые OCR-предсказания не являются обученной визуальной нейросетью.
5. Реальное обучение только на подтверждённых аннотациях; независимые train/validation/test группы, метрики, held-out оценка, checkpoint и проверенная интеграция инференса. При нехватке данных/ресурсов не заявлять эту часть готовой и не подменять заглушкой.
6. Полноценные настройки с русскими пояснениями, допустимыми диапазонами и описанием влияния параметров.
7. Версионированный архив .mangaai переносит все заявленные категории пользовательской памяти и подтверждённые данные, с проверкой целостности, безопасным импортом и понятным merge/restore. Не заявлять перенос весов, если они не включены.
8. Существующая офлайн TTS, голоса и поведение чтения сохраняются без самовольной замены.
9. Работа на слабом CPU/RAM, ленивый запуск тяжёлых компонентов, отсутствие фоновых загрузок при обычной работе. Не запускать одновременно несколько тяжёлых моделей без необходимости.
10. Итоговая сборка создаётся только после полного CI, проверки установщика и артефактов, интеграционных тестов и документирования ограничений. Не называть систему полностью автономной при незавершённых обязательных функциях.

## Обязательный рабочий порядок
- Аудировать текущий HEAD, вызовы, модели, зависимости и интерфейсы до изменений.
- Реализовывать сквозные сценарии агента, а не косметические экраны и отдельные демо.
- Сохранять точные коммиты, изменённые файлы, diff, тесты и ограничения в AI_PROGRESS_LOG.md и AI_HANDOFF_PROMPT.md после каждого этапа.
- При изменении кода повышать package.json version и обновлять CHANGELOG.md.
- Не выпускать Release или installer пользователю до выполнения критериев готовности.
- В финале показать одну итоговую сборку и точный список файлов/diff. Объективные ограничения называть прямо.

Текущий технический факт на 2026-12-22: Qwen2.5-0.5B-Instruct Q4_0 — локальная языковая модель. Нынешний MangaAIWorkspace хранит чат и заметки в localStorage и отправляет историю/память в /api/manga-ai/chat; это ещё не полноценный tool-using агент. Собственная visual multitask network в training/train_shared_model.py — архитектурный baseline; checkpoint/ONNX, подтверждённый датасет и production visual inference пока не подтверждены. Не описывать эти компоненты как завершённые.

---
## АКТУАЛЬНЫЙ СТАТУС — Manga AI этап B2 (2026-12-22)

HEAD до этой записи: `7ad63a700dce43879709c8428f052eab0872c48a`; ветка `main`; версия приложения `1.8.0`.

Этап B2 добавил:
- training/import_human_annotations.py — импорт ручной разметки и pixel-to-normalized polygons.
- training/ANNOTATION_FORMAT.md — инструкция по формату источника разметки.
- scripts/validate-manga-ai-dataset.mjs — проверка структуры и защиты от page split leakage.
- tests/manga-ai-dataset.test.mjs и tests/test_manga_ai_importer.py — тесты.
- package.json и .github/workflows/build.yml — Node/Python проверки в CI.
- training/README.md, CHANGELOG.md, AI_PROGRESS_LOG.md — документация.

Последний GitHub Actions run для HEAD 7ad63a700dce43879709c8428f052eab0872c48a создан и имеет статус queued: https://github.com/annot90-ship-it/Manga/actions/runs/51049757101. Это ещё не успешный тест.

Данных для обучения всё ещё нет: архивные скриншоты не содержат подтверждённых полигонов/транскрипций, public/ocr-corrections.json содержит только одну seed text rule. Не создавать псевдо-разметку. Модель не обучалась, checkpoint/ONNX отсутствуют. Production OCR и TTS не менялись.

Следующий шаг: дождаться CI, исправить выявленные ошибки точечно; затем собрать подтверждённую вручную разметку минимум по трём независимым главам/группам и провести dataset audit. Только после этого запускать обучение и held-out evaluation.
---
## СВЕЖЕЕ ОБНОВЛЕНИЕ — этап B2 контроль (2026-12-22)

Последний HEAD после исправления тестового fixture: `e5ef38b3ee6787296b68dfec2891b9c573231b79`. Ветка `main`, версия приложения `1.8.0`.

Этап B2 добавил импортёр ручных аннотаций, формат JSON, проверки page split leakage, Node/Python unit tests и шаги проверки в Windows CI. Дублирующий CI test step удалён; JSONL fixture test исправлен. Подробности — в AI_PROGRESS_LOG.md.

CI run для commit пока не подтверждён. Не утверждать, что тесты прошли. Датасет всё ещё не содержит подтверждённых структурированных аннотаций, обучение/checkpoint/ONNX отсутствуют. Production OCR и TTS не изменялись.

Следующий шаг: дождаться фактического GitHub Actions результата; при ошибке исправить её точечно. После CI требуется ручная разметка реальных страниц по training/ANNOTATION_FORMAT.md. Минимум три независимые главы/группы для безопасного train/validation/test. Не использовать непроверенные OCR predictions как ground truth.

---
## СВЕЖЕЕ ОБНОВЛЕНИЕ — этап B2: импорт ручной разметки и контроль датасета (2026-12-22)

Последний зафиксированный HEAD: `70c6ed8b4a556cdfe7a13aa24b1827671cd12b38`. Ветка `main`, версия приложения `1.8.0`.

Добавлены:
- `training/import_human_annotations.py` — импорт ручных аннотаций, pixel-to-normalized polygons, подтверждённые/неподтверждённые статусы.
- `training/ANNOTATION_FORMAT.md` — формат ручной разметки.
- `tests/manga-ai-dataset.test.mjs`, `tests/test_manga_ai_importer.py` — тесты.
- `scripts/validate-manga-ai-dataset.mjs` дополнен защитой от split leakage одной страницы.
- `package.json` и `.github/workflows/build.yml` — тесты датасета и Python syntax/unit checks в Windows CI.
- `training/README.md`, `AI_PROGRESS_LOG.md`, `CHANGELOG.md` обновлены.

Аудит данных: OCR corrections содержит только одно seed text rule; missedBubbles/frameTemplates/pageSnapshots пусты. Скриншоты архива не имеют структурированных подтверждённых разметок. Поэтому dataset всё ещё отсутствует, training/checkpoint/ONNX не выполнялись. Запрос workflow runs для последнего commit SHA вернул пустой список; CI пока НЕ подтверждён. Production OCR и TTS не менялись.

Следующий шаг: получить фактический результат CI через GitHub Actions; затем начать ручную разметку реальных исходных страниц по ANNOTATION_FORMAT.md. Не обучать на OCR predictions или неподтверждённых teacher outputs. Требуется не менее трёх независимых chapter/book split_group до train/validation/test.
---
## СТАТУС ПОСЛЕДНЕЙ ПРОВЕРКИ — 2026-12-22

Последний HEAD: `f9410fdf589f16d0545209b043841c15e65483e4`. В журнале `AI_PROGRESS_LOG.md` отражено, что поиск готовых annotations/manifest в Manga не дал результатов; связанные push workflow runs для предыдущего HEAD отсутствуют, поэтому CI не подтверждён. Локальные проверки синтаксиса и обучение не выполнялись. Baseline пока не обучен; checkpoint/ONNX нет. Не повышать версию приложения и не переключать production OCR до фактического обучения и оценки.

## СВЕЖЕЕ ОБНОВЛЕНИЕ — этап B1: единая схема данных и shared model baseline (2026-12-22)

Последний HEAD после добавления файлов этапа: `70e6f4d5e963221d62fef9b5203cac81154db9c9`. Прочитать свежую запись в `AI_PROGRESS_LOG.md`.

Добавлены: `schemas/manga-ai-sample.schema.json`, `scripts/validate-manga-ai-dataset.mjs`, `training/train_shared_model.py`, `training/README.md`. Один общий visual encoder с головами region mask, region kind, Russian CTC text, speaker и person. Supervised OCR принимает только подтверждённые пользователем непустые транскрипции. Split делается по `split_group`, нужно минимум три независимые группы.

Это обучаемый baseline, не готовая модель. Датасет в репозитории пока не найден, checkpoint/метрики/ONNX отсутствуют. Текущий production OCR и TTS не тронуты; приложение остаётся v1.8.0. Следующий шаг — синтаксические/CI проверки, импорт реальных подтверждённых annotations, аудит датасета, затем GPU training и held-out test. Не подключать baseline к ReaderWorkspace до прохождения тестов и регрессионного сравнения.

---

## СВЕЖИЙ АУДИТ ПЕРЕД РЕАЛИЗАЦИЕЙ ЕДИНОЙ MANGA AI — 2026-12-22

Обязательно прочитать `AI_PROGRESS_LOG.md`: там зафиксирован фактический аудит HEAD `c46246e`, состав текущих OCR/AI модулей, найденные и отсутствующие веса, данные, тесты, состояние сборки и точный следующий шаг.

**Ключевой результат аудита:** production OCR пока работает через Tesseract в `src/utils/ocrEngine.ts` и запускается из `ReaderWorkspace.tsx`. В репозитории нет checkpoint новой Manga AI, нет размеченного multi-task dataset и training pipeline. Есть ONNX Runtime WASM, Tesseract rus, Silero TTS, словари и эвристические правила. Коррекционная база содержит только один seed correction, а списки missed bubbles/frame templates/page snapshots пусты. Нельзя выдавать обёртку или набор эвристик за единую обученную модель. TTS не менять. Runtime пока не изменён; следующий шаг — единая схема датасета и валидируемый сбор подтверждённых labels, затем GPU training и реальный checkpoint.

# ОБЯЗАТЕЛЬНОЕ ЧТЕНИЕ ПЕРЕД ПРОДОЛЖЕНИЕМ

Полное согласованное техническое задание на единую Manga AI и правила передачи незавершённой работы находятся в **[`MANGA_AI_MASTER_PROMPT.md`](MANGA_AI_MASTER_PROMPT.md)**. Новый ИИ обязан прочитать этот файл целиком до любых изменений. Он включает требования к единой обучаемой модели, распознаванию текста и облачков, памяти лиц/персонажей, определению говорящих, чату, указателю для исправлений, реальному обучению, экспорту/импорту памяти и резервным копиям между компьютерами, офлайн-работе на слабом ПК, настройкам, тестированию и обязательной передаче контекста.

Текущий handoff ниже — журнал состояния и точка продолжения; master prompt — источник полных требований. Если сведения расходятся, сначала проверь фактический HEAD и код, затем следуй требованиям master prompt. Не считай описанные там целевые функции уже реализованными.

---

## СВЕЖЕЕ ОБНОВЛЕНИЕ — v1.8.0 (2026-12-22)

- Репозиторий `annot90-ship-it/Manga`, ветка `main`, версия `1.8.0`.
- В `src/components/SettingsView.tsx` добавлен отдельный блок «Настройки ИИ и справочник»: подключённые параметры контраста OCR и группировки строк плюс русские объяснения симптомов/диагностики.
- Настройки типов окон, геометрических отступов, maxExpand и соседнего gap не дублируются как неработающие controls; справочник направляет в «Обучение распознаванию», где они связаны с сохранёнными шаблонами.
- Это только первый пользовательский этап настроек, не полная замена OCR/детектора единым обученным AI-агентом. Текущие Tesseract и существующие правила ещё используются. Не заявлять, что новый агент готов.
- Не интегрировать Ruslan/Dmitry voice models на этом этапе; текущую TTS оставить.
- Следующий шаг: спроектировать единый offline agent pipeline, безопасно подключить параметры его детекции/ROI/OCR/сегментации в settings storage и затем заменить конкурирующие старые проходы только после изучения всех call sites и регрессионных тестов.
- CI/Windows build и реальный перескан страниц для v1.8.0 ещё не подтверждены. Статус `IMPLEMENTED-NEEDS-CI-AND-USER-TEST`.

---

## СВЕЖЕЕ ОБНОВЛЕНИЕ — v1.7.1 (2026-12-21)

- Репозиторий `annot90-ship-it/Manga`, ветка `main`; версия `1.7.1`.
- Панель `BubbleTrainingWorkspace.tsx`: числовые отступы −80…+160 px, maxExpand по ширине/высоте 0…160 px, gap 0…160 px, тип окна, переключатели синей внешней и пунктирной внутренней рамки.
- Значения по умолчанию: отступы по 12 px, maxExpand 40×40 px, gap 16 px. Области поиска и чтения показаны отдельно; при включённой настройке отображаются четыре px-отступа.
- Параметры хранятся в FrameTemplate и синхронизируются POST `/api/corrections`; старые шаблоны совместимы.
- Hard cap и neighbor barriers применяются к рамке, adaptive contour, ручному OCR и Pass 2. Pass 2 использует bbox подтверждённых строк как anchor для ограниченного ROI.
- Одиночные буквы без подтверждённого speech/spiky, HH:MM и цифровые/буквенные двойники у верхнего/нижнего края фильтруются в Pass 1/1.5/2 и финальной группировке.
- После commit проверить CI lint, `npm run test:ocr`, Windows NSIS/ZIP/Release и реальные страницы. Не отмечать OCR исправленным окончательно без пользовательского пересканирования.

---

## СВЕЖЕЕ ОБНОВЛЕНИЕ — v1.7.0 (2026-12-21)

- Репозиторий `annot90-ship-it/Manga`, ветка `main`; новая версия `1.7.0`.
- OCR corrections, пользовательский словарь и gender rules теперь хранятся в `MANGAREADER_DATA_DIR` (Windows userData); при отсутствии пользовательской копии сервер отдаёт встроенный файл из `public`. Запись больше не зависит от прав на каталог установки.
- Добавление/удаление ложной OCR-зоны синхронизируется с `/api/corrections`.
- Pass 2 повторно сканирует цветные многострочные панели и учитывает горизонтальное обрезание строк в цветных/нейтральных и тёмных областях.
- Во время фонового OCR для live-чтения статус и процент отображаются под кнопкой озвучки; там же виден прогресс подготовки голосов и кэширования реплик.
- Следующая WAV-дорожка декодируется в AudioBuffer параллельно с текущим воспроизведением. Дополнительный кэш ограничен соседними дорожками.
- Добавлен тест, проверяющий отправку пустого списка игнорируемых зон после удаления записи.
- Требует CI: `npm run lint`, `npm run test:ocr`, Windows NSIS, ZIP и Release v1.7.0. Слияние соприкасающихся шипастых облачков и полностью пропущенные OCR-области требуют проверки на реальных страницах.

---

## СВЕЖЕЕ ОБНОВЛЕНИЕ — v1.6.0 (2026-12-21)

- Репозиторий `annot90-ship-it/Manga`, ветка `main`; версия `1.6.0`.
- Обучение распознаванию перестроено в единое большое рабочее окно: большое превью + настройки рядом, найденные окна в нижнем списке.
- В превью синяя рамка ограничивает выбранное облачко/панель; голубая пунктирная рамка показывает фактическую область OCR. Ручной OCR ограничивает внутреннюю рамку внешней границей окна.
- Сохранённые геометрические правила в Pass 2 теперь матчятся также на подтверждённые прямоугольные нейтральные/цветные панели.
- Прогресс сканера обучения показывает страницы, найденные окна и ETA.
- Обычные OCR пороги/фильтры не менялись. Полностью пропущенные детектором окна не будут восстановлены одним UI.
- Открытые дефекты: паузы TTS; повторное появление удалённых ложных областей; прогресс предварительного OCR во время подготовки озвучки; пропущенные/объединённые облачка; цветные системные окна. Не закрывать эти пункты без отдельных изменений и тестов.
- CI текущего HEAD обязателен: lint, OCR tests, Windows NSIS EXE, ZIP и Release. До установки/проверки пользователем статус — IMPLEMENTED-NEEDS-USER-TEST.

---

## СВЕЖЕЕ ОБНОВЛЕНИЕ — v1.5.0 (2026-12-21)

- Репозиторий: `annot90-ship-it/Manga`, ветка `main`; версия в `package.json`: `1.5.0`.
- Старая кнопка «Обучение» оставлена без изменений. Рядом добавлен отдельный экран «Обучение распознаванию» (`src/components/BubbleTrainingWorkspace.tsx`) с разделами: «Облачка», «Рамки», «OCR», «Словари», «Озвучка», «Горячие клавиши», «Дополнения».
- Вкладка «Облачка» показывает шесть демонстрационных типов и сканирует страницы выбранной манги последовательно через `renderPageToTiles` + `runComicOcr` (режим `combined`). Найденные OCR-блоки выдаются двумя карточками в ряд; справа отдельная панель для повторного OCR одной области, четырёх отступов, коррекции текста и сохранения шаблона.
- Важно: сканер перечисляет окна, которые вернул существующий `runComicOcr`. Облака, полностью пропущенные текущим детектором, не появятся в списке; не обещать полное обнаружение невидимых для OCR областей. Следующий шаг — пользовательский тест на настоящих страницах.
- В `ocrCorrectionsStore.ts` добавлен `FrameTemplate.geometryMarginsPx` и функции `normalizeFrameGeometryMargins` / `applyFrameGeometryMargins`. Отступы: −80…+160 px по четырём сторонам. Они сохраняются через `recordFrameTemplate`.
- `matchStrictBehaviorTemplate` сохраняет строгий запрет на несовместимое семейство формы и цветовые различия, но снижает вес точного aspect ratio: аналогичное облако может быть шире/выше. В `ocrEngine.ts` side margins включены в Pass 2; geometry-only шаблон теперь тоже попадает в этот проход.
- В `ReaderWorkspace.tsx`: live loop больше не вызывает `setSelectedBlockId(nextBlock.id)`; overlay страницы отображается при включённой опции подсветки или при ручном выборе вне live playback. Очередь прокручивает только свой контейнер синхронным `scrollTop`; плавный `scrollIntoView` удалён.
- Регрессионные тесты добавлены в `tests/adaptive-contour-and-dedupe.test.ts`: четыре стороны, clamp, stretched bubble match.
- Завершённая доводка экрана: демонстрационные облака показывают реальные пять строк; при выборе похожего окна загружается ранее сохранённый шаблон и его отступы; четыре нуля сохраняются как намеренное правило. Геометрия переводится из исходных пикселей в OCR-canvas с учётом масштаба `prepareUpscaledSliceForOcr`; прогресс сканирования правильно обрабатывает дробный диапазон 0…1 и проценты 0…100.
- История CI: первый Actions run #163 (`50853097743`) выполнялся на промежуточном commit `ff5ee7b...` и остановился на TypeScript из-за потери `isDarkBox` при возврате геометрического ROI и неполного тестового объекта. Исправлено generic-функцией, сохраняющей тип `T`/все поля и тестом с четырьмя сторонами. Повторный CI должен запускаться на более позднем HEAD; не использовать run #163 как подтверждение.
- До подтверждения GitHub Actions: не считать Windows-сборку готовой; проверить TypeScript, `npm run test:ocr`, NSIS EXE, ZIP и GitHub Release v1.5.0. ERR-003 / ERR-004 — `FIXED-UNVERIFIED`; ERR-001 / ERR-002 тоже остаются неподтверждёнными на реальных страницах.
- Никакие голоса, Silero-модели, словарные данные и базовая логика воспроизведения не переписывались. Исправлены только выбранное состояние/визуализация и прокрутка списка очереди.

---

## СВЕЖЕЕ ОБНОВЛЕНИЕ — v1.4.9 (2026-12-21)

- Цифровой заголовок `ОБЗОР НА 5700 ЗНАКОВ` теперь защищён не только в Pass 1: строки, прошедшие `isConfidentNumericDisplayTitle()`, исключаются из art-noise фильтра Pass 1 и из широких illustration/artwork/faded фильтров ROI Pass 2.
- Pass 2 сначала вычисляет пересечения ROI со строками Pass 1, затем решает, можно ли применить фильтры. Для обычных ROI порядок и условия отсечения прежние.
- Изменена только `src/utils/ocrEngine.ts` и документация/номер версии; предыдущие проверки визуальных сигналов и тестовый helper сохранены.
- **CI уже успешно завершён:** Actions run #147 (`50808846766`) для commit `4e396f33135974d94fe4f36cbde998dcb19856b7`: TypeScript, `npm run test:ocr`, Windows NSIS installer, готовый ZIP и публикация GitHub Release v1.4.9 — все шаги `success`. Release assets: `Manga-Ozvuchka-Setup-v1.4.9.exe` (268,185,322 bytes) и `Manga-Ozvuchka-v1.4.9-Windows-x64.zip` (282,827,362 bytes).
- **Следующий обязательный этап — пользовательский OCR-перескан** реальных исходных страниц; до подтверждения оставить `FIXED-UNVERIFIED`.

---

## КОНТРОЛЬНАЯ ПОПРАВКА — v1.4.8 (2026-12-21)

- Исправлена ошибка экранирования в регулярном выражении `isConfidentNumericDisplayTitle()`: использовался литерал `/\\d/`, вместо проверки цифры `/\d/`. Теперь `5700` корректно учитывается как цифры в заголовке.
- Версия повышена `1.4.7 → 1.4.8`.
- Обязательная проверка теста: `ОБЗОР НА 5700 ЗНАКОВ` при confidence 68 → true; при 67 → false; аналогичный текст без цифр → false.
- Предыдущие workflow v1.4.6/v1.4.7 не являются подтверждением v1.4.8. Только Actions по текущему HEAD может подтвердить сборку.

---

## СВЕЖЕЕ ОБНОВЛЕНИЕ — v1.4.7 (2026-12-21)

- Новая версия: `1.4.7` (предыдущая промежуточная версия: `1.4.6`).
- Устранены два замечания контрольной проверки v1.4.6: поиск белого ореола теперь проверяет радиус до 4 px (ранее 2 px, недостаточно для тестового 3 px halo); проверка числового заголовка вынесена в `isConfidentNumericDisplayTitle()`, чтобы её можно было тестировать отдельно и исключить ошибку с шаблоном цифр.
- Визуальная защита от арт-фильтра по-прежнему требует распределённой горизонтальной текстовой структуры; отрицательный тест вертикального меча остаётся обязательным.
- В фильтрах коротких междометий на чистой бумаге сниженный порог confidence не отменяет проверку чистого фона — это предотвращает восстановление ложного OCR на одежде/иллюстрациях.
- Обязательные тесты в `tests/adaptive-contour-and-dedupe.test.ts`: «ОБЗОР НА 5700 ЗНАКОВ» с confidence 68 проходит; confidence 67 и строка без цифр не проходят; halo positive; sword negative; contour leak negative.
- CI для commit v1.4.7: проверить отдельно; release готов только после успешных TypeScript, OCR tests и Windows installer workflow. Статус пользовательского пересканирования: `FIXED-UNVERIFIED`.

---

## СВЕЖЕЕ ОБНОВЛЕНИЕ — v1.4.6 (2026-12-21)

- Ветка: `main`; предыдущая версия: `1.4.5`; новая версия в `package.json`: `1.4.6`.
- Кейс `ERR-001` из v1.4.5: короткое круглое облако «АХ…» отсутствовало в очереди; contour «НАКОНЕЦ-ТО…» вылез вправо/вниз; шипастое облако «СРАБОТАЛО. ЭТО ДЕЙСТВИТЕЛЬНО СРАБОТАЛО!» на границе иллюстрации и чёрного фона пропускалось, тогда как похожее облако на светлом фоне распознавалось.
- Кейс `ERR-002`: «ОБЗОР НА 5700 ЗНАКОВ» ошибочно считался короткой строкой, потому что gate учитывал только кириллицу (13 букв, 4 цифры). Исключения для чёрного текста с белым ореолом/цветного заголовка на светлом фоне были слишком чувствительны к bbox ROI.
- Новый `src/utils/ocrArtworkGuards.ts`: `countCyrillicAndDigits`, `hasDarkTextOnLightBackground`, `hasUniformChromaticTextOnLightBackground`, `isContourPolygonNearTextBounds`. Синтетические positive/negative tests расположены в `tests/adaptive-contour-and-dedupe.test.ts`.
- В `ocrEngine.ts` новый визуальный сигнал запускается до обоих фильтров иллюстраций; numeric title guard учитывает цифры; добавлен осторожный fallback для компактного короткого междометия без подтверждённого кольца; низкий confidence разрешён только для известных междометий на чистой бумаге; кэшированный полигон ограничен bbox текста по четырём сторонам.
- Статус кода: изменения v1.4.6 внесены; CI нужно проверить для этого коммита. Пользовательский перескан ещё не выполнен, поэтому OCR-функции имеют статус `FIXED-UNVERIFIED`, не `VERIFIED`.
- После CI пользователь проверяет: «АХ…», «НАКОНЕЦ-ТО…», оба шипастых облака, «ОБЗОР НА 5700 ЗНАКОВ» и чёрные буквы с белым ореолом на цветном фоне. Убедиться, что песочный/чёрный/цветной фон и фильтрация мечей по-прежнему не дают ложных срабатываний.
- Озвучивание, роли персонажей, словари, Silero и настройки не менялись.

---


## СВЕЖЕЕ ОБНОВЛЕНИЕ — v1.4.5 (2026-12-21, актуально)

- **Актуальная версия в `package.json`: `1.4.5`**.
- **Подтверждённые первопричины по 13 скриншотам v1.4.4 (без угадываний)**:
  1. **`ДОТОШНО И ТЩАТЕЛЬНО.`, `ОН ЗАПОМИНАЛ ИСТОРИЮ,`, `КОНЕЧНО…` и `ОБЗОР НА 5700 ЗНАКОВ`**: математически доказано тестом — в `isArtworkNoiseRegion()` плотные вертикальные ножки однострочных букв давали `vertToHorizRatio = 5.19` (`rowContinuity = 0.99`), и фильтр «линий скорости» удалял их даже после прохождения проверки фона! Исправлено: `isUniformColoredTitleOnWhite` сразу возвращает `false`, а в `Pass 3a` / `Pass 3b` после успешного `hasNeutralDarkCaptionBackground()` передаётся `{ skipSpeedlineCheck: true }`; лимит `Pass 3a` синхронизирован `24 → 28`.
  2. **Ложный `#17 ФО` на мече**: в `public/custom-dictionary.txt` на строке `260092` реально записано `фо` (и `ве` на `18200`). Добавлен `COMMON_2LETTER_RUSSIAN_WORDS` (для `<= 2` букв без пунктуации в `Pass 1.5`, `Pass 2` и `clusterAndSortBoxes()`), и ужесточён `hasCrispBlackOutlinedText` (`darkInkFrac: 0.045..0.36, whiteFrac >= 0.20`).
  3. **Убегающие контуры (`#2`, `#15`) и обрезанная 2-я строка (`#14`)**: добавлены `isHollowEdgeArc` и цикл `while (prunedOuter)` в `adaptiveTextContour.ts`, а в `clusterAndSortBoxes()` — откат на ровную рамку, если `contourPolygon` покрывает `< 72%` многострочного блока или превышает `2.2× + 48 px`.
  4. **Шипастое курсивное `СРАБОТАЛО.`**: резервный проход `deslantCanvasForOcr(-11°)` в `Pass 2` при пустом результате на светлых облачках.
  5. **Комментарии `#19`–`#32`**: уже полностью на **Рассказчике** (`Расск.`) в v1.4.4.

## СВЕЖЕЕ ОБНОВЛЕНИЕ — v1.4.4 (2026-12-21)

- **Статус версий v1.4.0 → v1.4.4** (актуальная версия в `package.json`: **`1.4.4`**):
  - **Что уже подтверждено на 15 скриншотах v1.4.3**: `#1` (идеально), `#2` «НАКОНЕЦ-ТО…» (читается, но был хвост контура вниз-вправо), `#6`–`#9` (все 4 многострочные белые надписи на чёрном фоне идеально с оранжевым `Расск.`), `#16` «ПОСТРОЕНИЕ МИРА…» (читается, но был хвост контура и `M`), `#19`, `#36`.
  - **Что исправлено в v1.4.4**:
    1. **Хвосты контура вниз-вправо (`#2`, `#16`)**: в `adaptiveTextContour.ts` (`validLineGroups`) удаляются крайние фантомные узкие вертикальные выбросы и edge-фрагменты даже при малом зазоре.
    2. **«ОБЗОР НА 5700 ЗНАКОВ» и «И ДАЖЕ МЕСТОПОЛОЖЕНИЕ…»**: в `isLikelyIllustrationRegion()` добавлены исключения для одноцветного крупного заголовка на белом фоне и чёткого чёрного текста с белым ореолом на светящемся фоне (раньше `isLikelyIllustrationRegion` отсекал их в Pass 2 раньше `isArtworkNoiseRegion`).
    3. **Однострочные тёмные плашки** («ДОТОШНО И ТЩАТЕЛЬНО.», «ОН ЗАПОМИНАЛ ИСТОРИЮ,», «КОНЕЧНО…»): смягчён `hasNeutralDarkCaptionBackground()`, подняты лимиты `darkRois` (`16/12/16 → 28/20/28`), в Pass 3a добавлен `PSM.SINGLE_LINE` fallback на `dContourCrop` и снят гейт `isSingleLineBanner` на `dPrep` fallback.
    4. **Вторая строка `#15`**: `bridgeY` для `lightRois` увеличен `4 → 5`.
    5. **Ложный мусор `#17 ФО` / `#18 ЫХ` на мечах**: жёсткий фильтр `<= 3` букв без словаря/междометий/пунктуации добавлен в `collectIsoLines` (Pass 1.5) и финальный `clusterAndSortBoxes()`.
    6. **Голос `Расск.` для ленты комментариев**: в `clusterAndSortBoxes()` добавлен `COMMENT_UI_RE` и определение вертикальной ленты (`commentBands`), переводящее плоские строки комментариев (`#21`–`#34`) в `floating_caption` (`Расск.`).
- **Что проверить пользователю после пересканирования тестовой страницы:**
  1. Проверить «АХ…» (в v1.4.3 «НАКОНЕЦ-ТО…» уже поймалось, «АХ…» ещё пропускалось — если снова пропустит, снять диагностический лог именно на верхнем круге «АХ…»).
  2. Проверить 3 однострочные тёмные плашки («ДОТОШНО И ТЩАТЕЛЬНО.», «ОН ЗАПОМИНАЛ ИСТОРИЮ,», «КОНЕЧНО…»), «ОБЗОР НА 5700 ЗНАКОВ», «И ДАЖЕ МЕСТОПОЛОЖЕНИЕ…», исчезновение `#17 ФО` / `#18 ЫХ`, контуры `#2`/`#16` без нижнего хвоста и 2-ю строку `#15`.
  3. Проверить комментарии: все ли строки получили `Расск.`, и открытые мелкие дефекты `#20` (склейка заголовка и 1-го комментария), `#21` (обрезка правого края «ОФИГЕ…»), `#25` (мелкий обрывок), `#35` (опечатка «АЯЙКНИ…») и бледный комментарий ниже `#35`.
- **Тесты и сборка v1.4.4**: `npm run test:ocr` (21 тест), `compile_applet`, `lint_applet`.

## СВЕЖЕЕ ОБНОВЛЕНИЕ — v1.4.3 (2026-12-21)

- **Статус версий v1.4.0 → v1.4.3** (актуальная версия в `package.json`: **`1.4.3`**):
  - **v1.4.0**: единый адаптивный плавный контур `src/utils/adaptiveTextContour.ts` (белые, серые, цветные и тёмные облачка), удалено старое 4-режимное меню под «Сканировать страницу (ИИ)», убраны зацикливания слов (`ocrCorrectionsStore.ts` однопроходный + защита многословных замен, `voiceAi.ts` `collapseOcrRepetitionLoops`, нечёткая дедупликация в `ocrEngine.ts`).
  - **v1.4.1**: отсечение шипов/краёв кадра, зажим `contourPolygon` внутри облачка, `deslantCanvasForOcr(-11°)` для курсива в шипастых облачках (`#4`).
  - **v1.4.2**: увеличены лимиты высоты букв (`maxGlyphH` 190 px, `medianLineH` 140 px), добавлено **уменьшение масштаба** (`downscale` до `0.38`) для крупных заголовков (`#1` «СКОЛЬКО ЖЕ ОН ЖДАЛ / ЭТОГО МОМЕНТА?» теперь выделяется идеально!), проверка внешней границы в `estimateRegionBackground` (против инверсии фона на плотных кропах) и узкие высокие буквы в `isOuterRing`, замена `boxIoU` (IoMin) на `computeMergedVerticalCoverage` в `Pass 3a`, обход `hasImplausibleRussianGlyphSpacing` для `АХ…`/`НАКОНЕЦ-ТО…`, ослаблен порог бледно-серого текста (`#10`).
  - **v1.4.3 (по 14 скриншотам тестовой страницы)**:
    1. **Тёмные плашки (`#5`–`#8`, «ОН ЗАПОМИНАЛ ИСТОРИЮ,», «ДОТОШНО И ТЩАТЕЛЬНО.», «КОНЕЧНО…»)**: найдена главная причина — `isArtworkNoiseRegion()` вызывалась на **сыром чёрном фоне** и принимала чёрные промежутки между белыми буквами за вертикальные линии скорости! Исправлено: сначала `hasNeutralDarkCaptionBackground()`, затем `isArtworkNoiseRegion()` на `invertedDarkBoxCanvas`; лимит `darkRois` `16 → 24`, `Pass 3b` запускается и при `hadMissedDarkRoi`.
    2. **Крупный фиолетовый заголовок «ОБЗОР НА 5700 ЗНАКОВ»**: `isArtworkNoiseRegion()` раньше отсекала любые цветные буквы на белой бумаге (`chromaInkFrac >= 0.42`). Добавлено исключение для одноцветного заголовка на чисто-белом фоне.
    3. **Чёрный текст с белой обводкой на светящемся арте** («И ДАЖЕ МЕСТОПОЛОЖЕНИЕ…», «ПОСТРОЕНИЕ МИРА…»): яркий фон (`lum >= 175`) больше не считается цветными чернилами, добавлено исключение для чёткого чёрного текста с белым ореолом.
    4. **Ложный мусор на мечах (`#15 ФО`, `#16 ЫХ`)**: в `Pass 1` и `Pass 2` бесрамочные строки `<= 3` кириллических букв без словаря и пунктуации отбрасываются всегда.
    5. **«АХ…» / «НАКОНЕЦ-ТО…»**: добавлена безопасная нормализация латинских двойников в кириллицу в `cleanLine()` (`AX...` → `АХ...`, смешанные слова вроде `HАКОНЕЦ-ТО`, без поломки рангов `S+`/`SS`), расширен лимит ширины `prepareThinDotFilteredBubbleCrop` (`0.48 → 0.62`).
    6. **Голос по умолчанию**: неклассифицированный текст вне облачка переведён с `'speech'` на `'floating_caption'` (→ Рассказчик `Расск.`); добавлен фильтр комментариев/UI (`комментари`, `автор только`, `часов назад`, `обзор на N`, IP-метки `125.134`) → `Расск.`; `dark_box` / `rect_box` / `title_banner` выигрывают тай-брейк у `speech`.
- **Что проверить пользователю в новом чате после пересканирования тестовой страницы:**
  1. Проверить «АХ…» и «НАКОНЕЦ-ТО…» — если оба снова будут пропущены, снять точные координаты/логи `Pass 1`/`Pass 2` на кропе именно этих двух кругов (подозреваемый резерв: радиус `detectEnclosingBubbleRing` или `lightRois`).
  2. Проверить `#5`–`#8`, «ОН ЗАПОМИНАЛ ИСТОРИЮ,», «ДОТОШНО И ТЩАТЕЛЬНО.», «КОНЕЧНО…» — все ли строки теперь выделены целиком и идут ли от **Расск.** (оранжевый пунктирный контур).
  3. Проверить «ОБЗОР НА 5700 ЗНАКОВ», «И ДАЖЕ МЕСТОПОЛОЖЕНИЕ…», «ПОСТРОЕНИЕ МИРА…», исчезли ли `#15 ФО` / `#16 ЫХ`, и проверить все оставшиеся плашки комментов (`#18`–`#30` с IP `(125.134)`, `(180.71)`, `(222.108)`, `(39.120)` — если часть круглых чат-плашек без слова «комментарий» всё ещё получит `M` вместо `Расск.`, отсекать их по наличию IP-метки слева от плашки или светло-серой прямоугольной/пилюльной обводки).
  4. Проверить `#14` (2-я строка) и `#19` / `#21`–`#23` (правый край строки комментария и обрезка `ВЕ…`).
- **Тесты и сборка v1.4.3**: `npm run test:ocr`, `compile_applet`, `lint_applet` — см. результат последнего запуска перед переходом в новый чат.

## СВЕЖЕЕ ОБНОВЛЕНИЕ — v1.4.0 (2026-12-21)

- Внедрён единый модуль `src/utils/adaptiveTextContour.ts` (поддержка белых, серых, цветных и тёмных облачков, отсев длинных границ рамки, плавный полигон вокруг всех строк с отступом «как пробел» по бокам).
- Один и тот же полигон `contourPolygon` используется в Pass 2 автоскана, в ручном выделении `runOcrOnSingleCropWithMeta` и в плавной синей подсветке `ReaderWorkspace.tsx`.
- Удалено старое меню выбора режимов OCR под кнопкой «Сканировать страницу (ИИ)».
- Устранены повторы/дубли слов: однопроходный `applyCorrectionsToText()`, защита от самодублирующихся правил в `recordTextCorrection()`, усиленный `collapseOcrRepetitionLoops()` и нечёткая дедупликация строк в `mergeDualPassBoxes()` / `joinClusterLines()`.
- Добавлены тесты `tests/adaptive-contour-and-dedupe.test.ts`.

## СВЕЖЕЕ ИСПРАВЛЕНИЕ СБОРКИ — v1.3.3 (2026-12-20)

- Windows Actions №120 завершился ошибкой на `npm run lint` / `tsc --noEmit`: в `src/utils/ocrEngine.ts` расширенный ROI для `all_rectangles` создавался без обязательного поля `isDarkBox`, из-за чего TypeScript выдавал TS2741 в пяти местах последующего использования.
- Исправление: в объекте расширенного ROI добавлен spread `...baseInnerRoi`; все исходные поля кандидата сохраняются, меняются только координаты. OCR-логика не менялась.
- Версия поднята до 1.3.3; CHANGELOG обновлён. Коммиты: код `b14a86cd95060a6a6640dd19b7b06e8ddca688ef`, версия `7242d9af26111c71cedb5a5cd2ec346254beff59`, CHANGELOG `e3e368bb4af95cfebca7db1e17dd6c4714b9d49d`.
- Следующий шаг: дождаться Windows Actions для актуального HEAD; проверить TypeScript, OCR-тесты, EXE/ZIP и Release. Не выдавать сборку как готовую до success и проверки assets.

# Промт для будущих AI-ассистентов — Manga-Озвучка

Скопируйте текст ниже в начало новой сессии с AI-ассистентом, чтобы он сразу понимал архитектуру, все внесённые изменения, точные пути к справочникам и правила стабильности проекта.

---

## СВЕЖИЙ СТАТУС — v1.3.2 (2026-12-20)

Пользователь попросил восстановить надёжное полное OCR-выделение прямоугольником для всех типов окон как резервный режим, пока пиксельная обводка облачков не доведена.

- Добавлен `OcrSelectionMode` `all_rectangles`; `includeOcrFrame()` включает все типы рамок в этом режиме.
- В `ReaderWorkspace.tsx` добавлена 4-я опция «Все окна — только прямоугольное выделение (резервный режим)». В ней contour path для speech/spiky отключён, overlay использует прямоугольник.
- В `ocrEngine.ts` для `all_rectangles` отключён затратный Pass 1.5 flood-fill, а Pass 2 принудительно отправляет каждую обнаруженную замкнутую speech/spiky/rect/color/neutral ROI на полный повторный OCR, даже если Pass 1 уже дал частичные строки. ROI расширяется на 28 px за границы внутреннего контура, чтобы захватить текст, выходящий из окна. Это должно восстановить пропущенные строки и собрать их в один ROI group, когда полный Pass 2 даёт больше текста.
- Существующие режимы bubbles, rectangles и combined сохранены.
- Тест all_rectangles добавлен; package.json 1.3.2. Последний кодовый commit: 7c0d4277285cb40bac0fc4b1e1e21fadb022d284; UI commit 5a5ed55bfcdb4b95cea374c2ad61de5fd13522cd; версия commit 65fbe5e5b7f041354797c4fb44a698bbe19004e1.
- Проверить `npm run lint`, `npm run test:ocr`, Windows NSIS build и Release. Пользователь должен тестировать новый пункт «Все окна — только прямоугольное выделение» на многорядном шипастом/круглом окне, текст за пределами внутренней рамки, кристалл/иллюстрации и обычные прямоугольные панели.
- Последние технические коммиты: `050921f8313b6de7264fa05da17dc1109ceebefb` (ROI расширен на 28 px); `6b576a889b5175e2bdbf8f5ca30c19acadde581a` (обновление зависимости useMemo); `7c0d4277285cb40bac0fc4b1e1e21fadb022d284` (Pass 1.5 skip + обязательный Pass 2); `5a5ed55bfcdb4b95cea374c2ad61de5fd13522cd` (кнопка/прямоугольный overlay); `3eac005c6b203bbb5424e2662290524dd9debebf` (включение всех типов); `5edbd29e24fbdd770ec48eb0f0fc61a9d3919def` (тип); `997f29e1a6506d0e30d736ceb8cc5e597f114677` (тест); `65fbe5e5b7f041354797c4fb44a698bbe19004e1` (version 1.3.2).
- Не заявлять, что сборка готова, пока Actions не завершится success и не появится EXE/ZIP.

## СВЕЖИЙ СТАТУС — v1.3.1 (2026-12-20, актуальнее исторических записей ниже)

Репозиторий: annot90-ship-it/Manga, ветка main. Пользователь разрешил исправить режимы OCR, плотную обводку текста и зависшую подсветку. Текущая версия package.json — 1.3.1.

- В src/utils/ocrEngine.ts выбранный режим фильтрует неподходящие рамки сразу после классификации sparse-группы (до запасного OCR downscale), при подготовке ROI Pass 2 и перед Pass 3 dark_box. Pass 1.5 получает только seed-кандидаты выбранного типа. В bubbles короткие фрагменты до 4 кириллических букв без пунктуации пропускаются только если это не словарное слово и не известное междометие. Финальная фильтрация в clusterAndSortBoxes сохранена.
- В src/components/ReaderWorkspace.tsx контур облачка ограничен прямоугольниками отдельных OCR-строк с отступом 3 px; непрерывные горизонтальные/вертикальные границы объединяются в компактные SVG-сегменты. Выход из обучения/переключение режима сбрасывает selectedBlockId и speakingBlockId.
- В tests/ocr-selection.test.ts добавлены проверки исключения dark_box, floating_caption и undefined для bubble-only.
- Коммиты: e04161b2bc5355dc5be39c705b5933be834640a6 (отсечение короткого неизвестного мусора в bubble-only); 2402574fa36419e4fc474ac2dc4cef2264096662 (ранний пропуск неподходящих sparse-групп до повторного OCR); 9a9973449a5c391ba6d6844a3ffd9bae8801c2d2 (фильтрация повторных OCR-проходов); f4d86e5a8a1e03694aff3413d28407ffa4b3228a (очистка выбора и компактный контур); ee1b6aea45a36c84063ab206639331df58cee62a (контур только внутри OCR-строк); 3d87950ae4cb2a4126833600c1cfc50f1d3d6d3f (версия); 22e52ffb08637e9f0e6bfb631a1efe3beb87a77a (тесты); 01b8efa50ae359584966aea5a0d71c169e5daa3b (CHANGELOG).
- Не заявлять, что пользовательская проблема полностью решена, пока не пройдены type-check, OCR-тесты, Windows workflow и пользовательская проверка исходной страницы. Проверить длительность сканирования, ложный текст на кристалле, шипастое и круглое облачка, сброс подсветки при выходе из обучения.
- **Главное правило:** прямые указания пользователя имеют абсолютный приоритет. Любые файлы, модули (`ocrEngine.ts`, `voiceAi.ts`, словари, Silero, настройки, ключи хранения, UI, архитектура) можно изменять и рефакторить по задаче пользователя без искусственных запретов.

```text
Ты работаешь над проектом «Manga-Озвучка» (ранее Manga-Re-St / MangaReader Studio) — полностью автономным (офлайн) приложением для чтения манги/манхвы/маньхуа, русского OCR и многоголосой озвучки на Windows/Web.

**Текущая версия проекта:** `v1.4.5` (единый источник — поле `"version"` в `package.json`).

### 1. Стек и ключевые факты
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
   - `src/utils/voiceAi.ts` — склейка переносов (`joinHyphenatedWraps`, `joinBrokenLinePair`), раскрытие криков/смеха через дефис (`expandVocalScreamDashes`: `А-А-А` -> `а  а  а`, сохраняя `НАКОНЕЦ-ТО`, `кто-то`, `всё-таки`, `по-моему`, `из-за`) и анализ роли М/Ж/Рассказчик строго по двум справочникам (`genderRulesStore.ts`) с мужским голосом по умолчанию.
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
- Примечание: логика OCR и постобработки для **полного сканирования страницы**, **«Обучения текста»**, **«Редактирование #N → Распознать рамку»** и **«Добавить → Распознать рамку»** старается использовать общие функции (внутренний кроп без чёрной обводки, fallback при тонком/сером шрифте, нормализации, `userWords` и словарь).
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

### 3.10. Дополнение к v1.1.9 — повторный OCR горизонтально обрезанных строк
- Коммит `fe5074993e9e1c639ce2f01f191babda9d762609` в `src/utils/ocrEngine.ts`: добавлена проверка `hasHorizontallyClippedLine`; для ROI с подтверждённым замкнутым контуром (`ring !== null`) горизонтально обрезанная строка снова делает ROI кандидатом на Pass 2.
- Точный diff, ход расследования, ограничения и непроверенные тесты находятся в `AI_HANDOFF_OCR_BUBBLES.md`. Перед любым следующим изменением OCR обязательно прочитать этот журнал.
- Это изменение исторически оказалось в опубликованном артефакте `v1.1.9` без увеличения номера. Это зафиксированное исключение, не правило. Следующий bugfix должен быть `v1.1.10` после сверки источников версии.

### 3.9. Актуальное изменение — v1.1.9 (2026-12-20 — сохранение пропорций обученной рамки)
- В `src/utils/ocrEngine.ts`, `matchBehaviorTemplateForCanvasRoi`, образец для извлечения fingerprint теперь уменьшается единым коэффициентом `Math.min(1, 96 / rw, 96 / rh)`. Раньше ширина и высота независимо ограничивались 96 px, из-за чего рамка с одной стороной больше 96 px непропорционально сжималась по одной оси.
- Исправление устраняет искажение пропорций при сравнении пользовательских поведенческих шаблонов. Оно не доказывает само по себе, что устранены все причины пропуска строк OCR; многострочные пропуски требуют отдельной проверки на тестовых страницах.
- Изменены: `src/utils/ocrEngine.ts`, `package.json` (v1.1.9), `CHANGELOG.md`, `AI_HANDOFF_PROMPT.md`.
- Откат: вернуть независимые `Math.min(96, rw)` / `Math.min(96, rh)` и версию `1.1.8`.
- Не менялись: TTS, `voiceAi.ts`, словари, ключи хранения, настройки, воспроизведение и обучение пользователя.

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



### 4. Принципы работы
1. Общаться с пользователем на русском языке.
2. **Приоритет указаний пользователя:** старые запреты («не трогать», «не менять `voiceAi.ts` / словари / Silero / ключи `mangareader_*` / ручной старт / архитектуру», «не рефакторить», «ждать отдельного разрешения») полностью сняты по прямой просьбе пользователя (2026-12-21). Выполняй именно то, что просит пользователь, в любых нужных файлах.
3. При изменении кода повышать `"version"` в `package.json`, записывать изменения в `CHANGELOG.md` и проверять `compile_applet` и `lint_applet` (`tsc --noEmit`).
```


## Актуальный статус передачи — три режима OCR (2026-12-20)

- Текущая версия: `v1.2.0`.
- В `ReaderWorkspace.tsx` под кнопкой «Сканировать страницу (ИИ)» находится группа из трёх radio-режимов: `bubbles`, `rectangles`, `combined`; выбран только один, по умолчанию `combined`.
- Настройка `ocrSelectionMode` хранится в `AppSettings` и localStorage. При смене режима очищается OCR-кэш активной страницы и очередь чтения; следующий запуск выполняет новое сканирование.
- `runComicOcr()` принимает `selectionMode`; `clusterAndSortBoxes()` фильтрует OCR-кандидаты: `speech`/`spiky` — облачка; все остальные (`rect_box`, `dark_box`, `title_banner`, `floating_caption`, undefined) — текст вне облачков.
- Проверки: `npm run test:ocr` (переносы + три режима); Windows workflow `.github/workflows/build.yml` запускает эту команду до сборки установщика. Новый helper: `src/utils/ocrSelection.ts`; тест: `tests/ocr-selection.test.ts`.
- Важно: режимы используют существующую классификацию рамок; отдельный визуальный SVG-контур вокруг букв/пиксельная маска не добавлены в v1.2.0. Это описание фактического состояния версии, а не запрет на дальнейшую реализацию: действует прямое разрешение пользователя, указанное в начале этого промпта.

## Актуальный статус передачи — OCR многострочных облачков (2026-12-20)

- Рабочий репозиторий: annot90-ship-it/Manga, ветка main.
- Текущая версия в package.json: 1.1.10.
- Перед новой работой обязательно прочитать последние разделы AI_HANDOFF_OCR_BUBBLES.md; там описаны согласованная геометрия общего crop, восстановление крайних символов и защита переноса КО- + ЛИЧЕСТВО → КОЛИЧЕСТВО.
- Регрессионные тесты переноса и склейки слов (`joinBrokenLinePair()` / `joinHyphenatedWraps()`) находятся в `tests/ocr-wrap.test.ts`.
- Перед выдачей программы обязательно проверить завершение Windows workflow и наличие установщика/ZIP в Release v1.1.10. Если CI не завершился успешно, не давать ссылку как на готовую программу.


## ОБЯЗАТЕЛЬНО: архив скриншотов повторяющихся OCR-ошибок (добавлено 2026-12-21)

- Архив: [`AI_Скриншоты_Ошибок/`](AI_Скриншоты_Ошибок/README.md). Для каждой версии приложения есть отдельная папка, например [`v1.4.5/`](AI_Скриншоты_Ошибок/v1.4.5/INDEX.md).
- Перед диагностикой новой ошибки обязательно искать совпадения в архиве: по тексту, виду облачка, цвету/фону, пропущенным строкам, лишним OCR-фрагментам и форме контура. Ошибка может повторяться в более поздней версии даже после нескольких исправлений.
- Скриншоты, присланные пользователем и доступные как файлы, сохранять в каталог текущей версии без изменения оригинала. Имя: `ERR-NNN_краткое-описание.png`. Записывать случай в `INDEX.md`: ID, исходная версия, текст/тип области, симптом, причина, исправление, статус проверки и ссылки на связанные версии/ID.
- Если случай повторяется, использовать прежний ID и отмечать `RECURRED`, добавить ссылку на версию повторения; не терять историю и не просить повторно присылать тот же кадр без необходимости.
- Статусы: `OPEN`, `FIXED-UNVERIFIED`, `VERIFIED`, `RECURRED`. Исправление считается подтверждённым только после реального пересканирования/теста.
- Оригиналы не перезаписывать; увеличенные/обрезанные варианты хранить отдельно с суффиксами `_zoom` / `_crop`.
- Не заявлять о загрузке изображения в GitHub, если бинарный файл фактически не был сохранён. Если инструмент не поддерживает загрузку картинки, указать это прямо и оставить запись/подготовить точное имя для ручной загрузки.



## ДОПОЛНЕНИЕ — B3, увеличение длинной демо-страницы без растяжения (2026-12-22)

Требование пользователя: узкую длинную страницу нельзя растягивать по ширине или высоте. Её нужно просматривать как ленту последовательными увеличенными фрагментами, чтобы читать весь текст и видеть персонажей/лица. Исходные пропорции и координаты страницы сохраняются.

B3: BubbleTrainingWorkspace preview увеличивает локальные crop до 4× без изменения пропорций; trainer вписывает crop и polygon mask в квадрат с одинаковым масштабом и полями; README описывает zoom workflow и split_group.

Ограничения: это подготовка геометрии, а не ручная разметка и не обученная модель. `public/test-manhwa-720x22000.jpg` — синтетический атлас, не подтверждённая реальная манга. Не считать его ground truth. Версия 1.8.0; production OCR/TTS без изменений.


## ДОПОЛНЕНИЕ — B4: последовательный zoom просмотр (2026-12-22)

В разделе обучения «Облачка» добавлен отдельный увеличительный просмотр первого изображения выбранной манги. Просмотр показывает исходный длинный лист фрагментами, уровни 1×/2×/3× и перекрытие соседних фрагментов 25%. Не растягивает страницу и не меняет координаты исходника. Использует существующий tiled renderer.

Ограничение: это инструмент инспекции, а не ручной polygon annotation editor. Нельзя считать просмотренные участки размеченными или запускать обучение на неподтверждённых OCR-предсказаниях. Production OCR/TTS не менялись; app version 1.8.0.


## СВЕЖЕЕ ОБНОВЛЕНИЕ — Manga AI C0: локальный диалог и память (2026-12-22)

Актуальная реализация добавлена в `main`; смотри последние коммиты и `MANGA_AI_MODEL_CARD.md`.

- `src/components/MangaAIWorkspace.tsx`: отдельный чат, локальная история, список памяти, ручное сохранение ответов, экспорт/импорт `.mangaai` v1.
- `server.ts`: локальные endpoints установки/статуса/чата/выгрузки; потоковая загрузка модели с SHA-256; inference через `node-llama-cpp`.
- `package.json`: `node-llama-cpp` 3.22.4, external для esbuild, разрешён install script; Electron packaging сохраняет production dependencies, `asar=false`.
- Модель: Qwen2.5-0.5B-Instruct Q4_0, около 429 МБ. Файл не закоммичен и не скачивается автоматически. Устанавливается только после кнопки в приложении, остаётся в локальной папке данных.
- CPU-only, 2 потока, контекст 2048. Модель грузится по первому запросу и может быть выгружена из RAM.
- Память в `.mangaai` — это пользовательские заметки/история, а не изменение весов или обучающий датасет.
- Ограничение принципиально: это языковая модель для диалога, не визуальная OCR/face/speaker сеть. Собственная визуальная Manga AI ещё не имеет обученных checkpoint/ONNX. Production OCR/TTS не менялись.
- Версия приложения 1.8.0; не повышать до успешной полной сборки и выпуска.
- CI ещё требуется проверить по последнему HEAD. Не заявлять успешную сборку/работу без результата Actions и runtime-теста.

Следующий точный шаг: проверить текущий Windows Actions run и TypeScript/build. При ошибках исправить её минимально; после green собрать и проверить .exe, затем провести локальную проверку скачивания модели, русского диалога и освобождения RAM на реальном компьютере пользователя.


### Уточнение C0.1 — модель теперь в составе Windows installer

Последующие коммиты после первичной записи C0 включили Qwen2.5-0.5B-Instruct Q4_0 в Windows installer:
- `scripts/prefetch-models.mjs` скачивает файл на этапе сборки и проверяет SHA-256.
- `package.json` добавляет `.manga-ai-model` в `extraResources`.
- `electron/main.cjs` перед запуском сервера находит bundled model в `process.resourcesPath` и передаёт точный путь серверу.
- В dev/recovery сборке кнопка ручной установки остаётся доступна.
- Модель не коммитится в Git и не копируется повторно в userData.
- Не считать эту модель визуальной OCR сетью; это локальный текстовый помощник.


## Версия и текущая проверка

- `package.json` теперь содержит версию **1.8.1** (следующий выпуск после уже опубликованной v1.8.0).
- Windows CI для полного HEAD должен подтвердить загрузку Qwen model, проверку SHA-256, TypeScript, native node-llama-cpp и сборку NSIS.
- До успешного Actions run не выдавать установщик 1.8.1 за готовый и не говорить, что модель проверена на машине пользователя.


## ПЕРЕДАЧА — Manga AI C0.2 / v1.8.2 (2026-12-22)

- Репозиторий: `annot90-ship-it/Manga`, ветка `main`.
- Причина предыдущей ошибки: Windows Actions run `51053763192`, HEAD `d99f1aa550a50933c19996ad05c0dca680646659`, упал на `server.ts(105,88) TS2769`: строковый `'error'` не соответствует enum `LlamaLogLevel` из `node-llama-cpp` 3.22.4.
- Исправлено в `server.ts`: импортирован `LlamaLogLevel`, передаётся `LlamaLogLevel.error`. Остальные параметры inference не изменены.
- Версия приложения повышена до `1.8.2`.
- Изменения описаны в `CHANGELOG.md` и `AI_PROGRESS_LOG.md`.
- Следующий шаг: проверить Actions run на новом HEAD. Если `lint` пройдёт, дождаться OCR/AI tests и Windows NSIS + ZIP packaging. Если появится новая ошибка — брать её из job logs и исправлять только точную причину.
- Не заявлять готовность сборки, пока workflow не завершён `success` и не проверены Release assets. Даже успешная упаковка ещё не подтверждает runtime-тест чата на реальном ПК.


# АКТУАЛЬНАЯ ПЕРЕДАЧА — C1, внутренняя версия 1.8.6 (2026-12-22)

HEAD после последнего исправления типов: 51e7e5722a7afcc72fa9783f5918636f01236462, ветка main.

Реализовано: реальный контекст Manga/страницы/настроек в AI; OCR snapshot из ReaderWorkspace; серверный agent loop с белым списком tools; поиск по OCR и страницам; подтверждаемые действия записи памяти и OCR correction; отдельный test file для registry; CI включает test:ai-agent. См. конец AI_PROGRESS_LOG.md для полного списка коммитов C1.

Не считать готовым: агент пока не управляет всем приложением; нет полноценной базы персонажей/лиц, полного toolset OCR/editor, AI settings catalog, полного .mangaai backup/restore, обученной visual network, checkpoint/ONNX и production visual inference. Qwen остаётся только LLM. Реальный запуск модели и tool calls ещё не проверены на Windows.

Release gate: workflow публикует релиз/ссылки/artifact только на явном теге v*. Не создавать такой тег, пока все требования MASTER PROMPT не выполнены. Не передавать пользователю промежуточные сборки.

Следующий шаг: дождаться CI на HEAD 51e7e5722a7afcc72fa9783f5918636f01236462; при ошибке исправить только подтверждённую причину. Затем начать C2 — долговременная структурированная память персонажей/реплик и полная версионированная .mangaai backup/restore, с integrity/hash и безопасным merge. Дальше — инструменты агента для подтверждённых действий приложения, настройки, dataset annotation/training and visual inference. Не просить пользователя тестировать до единой итоговой сборки.


# АКТУАЛЬНАЯ ПЕРЕДАЧА — C2 / внутренняя версия 1.8.9 (2026-12-22)

Текущий HEAD: 530e6832e0d6fe27c97d418f33968fa118089a36, main.

C1: agent loop, context выбранной манги/страницы/settings, live OCR snapshot, tools для обзора/поиска, подтверждаемые memory note и OCR correction. C2: структурированная память персонажей и диалогов, tools get_character_memory/propose_character/propose_dialogue, подтверждение записей в UI, архив .mangaai v2 с SHA-256 integrity, OCR corrections и merge; импорт v1 сохранён. Подробный commit list и ограничения — в конце AI_PROGRESS_LOG.md.

Следующий шаг C3:
1. Проверить текущие GitHub Actions runs/логи на HEAD 530e6832e0d6fe27c97d418f33968fa118089a36. Не заявлять успешные тесты, пока нет реального результата.
2. Связать confirmedExamples с реальными annotation JSONL samples: только подтверждённые пользователем polygon/transcript/speaker/person метки; predictions и OCR outputs остаются needs_review.
3. Создать в обучающем интерфейсе рабочую разметку polygon + transcript + speaker/person IDs с сохранением в подтверждённый dataset и export. Не объявлять просмотренный crop аннотацией.
4. Покрыть архив v2 checksum/tamper/merge/legacy v1 tests.
5. Расширить агент на чтение OCR correction DB и подтверждаемые адресные изменения.
6. После получения достаточного датасета — запускать training, held-out evaluation, checkpoint/ONNX и проверять production inference. Не переключать production OCR на невалидированную модель.

Критически важно: текущий Qwen остаётся текстовым LLM, а не визуальной нейросетью. Полноценный автономный Manga AI ещё не готов. Не создавать version tag и не передавать пользователю промежуточные сборки. Workflow должен публиковать релиз только по явному version tag после завершения требований MASTER PROMPT.


# АКТУАЛЬНАЯ ПЕРЕДАЧА — C4 / внутренняя версия 1.9.3 (2026-12-22)

Текущий кодовый HEAD: a007869b3cca52bb0f7c5969111c1ba0db8955d1, main. После него добавлены только журнальные записи; смотри актуальный HEAD в GitHub.

C1/C2: agent loop и tool registry, контекст манги/страницы/OCR, подтверждаемые memory/correction/character/dialogue actions, structured character/dialogue memory, .mangaai v2 SHA-256 и merge.
C3: ручной polygon annotation editor в BubbleTrainingWorkspace, экспорт image-embedded annotation JSON, Python importer, face-only annotations и training support.
C4: search_character_dialogues и реально применяемые agent settings (temperature/maxTokens/maxToolCalls/memoryItems); CPU 2 threads/context 2048 фиксированы.

Следующий шаг C5: получить реальный успешный CI с логами на актуальном HEAD. Последний доступный run 51058545062 — failure без steps/logs, причина не установлена; не выдумывать ошибку. После CI — archive integrity/merge tests, единый локальный annotation→manifest→validator workflow, robust tool-call parsing, адресные OCR actions, затем visual face model/inference and training on confirmed data.

Внимание: v1.8.3 старого C0.2 commit был автоматически опубликован старым workflow до release gate; это не готовый агент и не выдавать как результат. Теперь релиз публикуется только по явному tag v*. Не создавать version tag до полной готовности. Не передавать пользователю промежуточные сборки.


# АКТУАЛЬНАЯ ПЕРЕДАЧА — C5 / внутренняя версия 1.9.4 (2026-12-22)

Текущий кодовый HEAD: b15eda7f06f91113caaa90d3ee1f94f477322ee7, main. После HEAD обновлены только AI_PROGRESS_LOG.md, AI_HANDOFF_PROMPT.md, CHANGELOG.md; смотри latest main.

Реализовано: контекст Manga/страницы/OCR, server tool loop и allowlist; поиск по страницам/OCR/репликам; подтверждаемые действия memory note, OCR correction, character, dialogue; structured local memory; .mangaai v2 SHA-256, merge, OCR corrections, manual annotation metadata, agent settings; polygon annotation editor и export с embedded images; importer validates image MIME/signature/path; face-only samples включены в trainer; agent settings sliders; unconfirmed memory исключена из trusted facts; ограничен prompt/context под 2k tokens CPU.

Следующий шаг C6:
- Добиться запуска CI на актуальном HEAD. Последний run 51059049001 и повторный attempt завершились failure без steps/logs; причина неизвестна. Не угадывать. Возможно, нужно проверить Actions permissions/runner capacity в GitHub UI.
- Провести TypeScript + Node/Python tests и Windows build.
- Отдельно протестировать .mangaai v2 checksum/tamper/merge/v1, сделать import atomic.
- Связать annotation pack с manifest/validator end-to-end.
- Расширить tools на OCR block/frame templates/confirmed examples с user confirmation.
- Реально обучить visual network, получить held-out metrics, checkpoint/ONNX и проверить inference.
- Только после выполнения MASTER PROMPT создать version tag и выдать один итоговый installer.

Текущий ИИ ещё НЕ полноценный автономный продукт: Qwen — текстовый LLM; визуальная модель не обучена, нет checkpoint/ONNX/production visual inference и полного toolset. Не выдавать промежуточную сборку и не называть систему готовой.


# АКТУАЛЬНАЯ ПЕРЕДАЧА — C6 / внутренняя версия 1.9.5 (2026-12-22)

Кодовый HEAD после C6: 612c52013e39824b23171d6d6e4f9d8a282bccbf, main. После него обновляются только документы/логи.

Сделано: C1-C5 agent tools/context/confirmed writes/structured memory/polygon training annotation/importer/agent settings; C6 вынес SHA-256 .mangaai v2 в mangaAiArchive.ts и добавил checksum/tamper/legacy v1 tests. package version 1.9.5.

Следующий шаг C7: строгая schema validation и атомарный import .mangaai; annotation pack end-to-end до JSONL manifest + dataset validator; реальные CI и runtime checks; затем визуальная модель, обучение, held-out evaluation, checkpoint/ONNX, production inference.

Последний доступный workflow ранее завершался failure без steps/logs; для HEAD 612c52013e39824b23171d6d6e4f9d8a282bccbf необходимо получить реальный CI. Не заявлять успешную сборку без результатов. Qwen остаётся текстовым LLM; визуальная сеть не обучена. Не выпускать промежуточные сборки и не создавать version tag до полной готовности.


# АКТУАЛЬНАЯ ПЕРЕДАЧА — C7 / внутренняя версия 1.9.6 (2026-12-22)

Текущий кодовый HEAD: ec8f8a03efc94c38556302ebad933b0a20332a04, main.

C6: SHA-256 helper и tests.
C7: строгая схема .mangaai v2 — структура памяти, OCR corrections, polygons [0,1], settings, import validation до применения. Legacy v1 сохранён.

Следующий шаг C8: end-to-end annotation pack → importer → manifest JSONL → dataset validator tests; atomic restore/rollback .mangaai; tools для OCR regions/frame templates/training examples с подтверждением; затем actual visual training/held-out/ONNX/inference.

CI: для HEAD ec8f8a03efc94c38556302ebad933b0a20332a04 workflow run не вернулся; последний известный 51059049001 failed without logs/steps. Не утверждать успешную проверку. Не выпускать intermediate build, не создавать tag. Qwen — только LLM; visual model не trained.


# АКТУАЛЬНАЯ ПЕРЕДАЧА — C8 / внутренняя версия 1.9.8 (2026-12-22)

Текущий кодовый HEAD: 99cb3d031d7fb4af86d127eab6ca745a60a08eab; после него добавлена запись training/README.md d4302934d1db73fa69cd77e99f8f1b7431876c1e.

C8: annotation pack → importer → manifest validator integration test; image caps; tools get_ocr_corrections/get_training_examples; atomic-ish .mangaai import with checksum/schema validation before state updates and best-effort rollback for corrections/annotations. Подробный commit list — конец AI_PROGRESS_LOG.md.

Следующий шаг C9: получить реальный CI с логами; выполнить lint + все node/python tests + Windows build; исправить точные ошибки; полностью атомарный archive restore с rollback тестами; расширить tools; проверить Qwen tool loop на Windows; затем визуальное обучение на подтверждённых независимых главных данных, held-out, checkpoint/ONNX/inference. Никаких user intermediate builds.

Состояние: Manga AI всё ещё не готова как полностью автономная система. Qwen — текстовый LLM; visual model не обучена, checkpoint/ONNX/production inference отсутствуют. Не создавать version tag и не передавать промежуточные сборки.


# АКТУАЛЬНАЯ ПЕРЕДАЧА — C9 / внутренняя версия 1.9.9 (2026-12-22)

Кодовый HEAD: d0b633db4620179549d0c46aea2f8169945d9c09, main.

C9 добавляет агенту read-only доступ к textRules, frameTemplates, missedBubbles и ignoredRegions через get_ocr_corrections; подтверждённые training metadata доступны через get_training_examples. Добавлены тесты этих данных. Полный ход C1-C9 описан в конце AI_PROGRESS_LOG.md.

Следующий шаг C10:
- добиться реального CI с steps/logs на текущем HEAD; последнее доступное run 51060703914 — failure без logs/steps, rerun не подтвердил результат;
- выполнить lint + все Node/Python tests + Windows installer build;
- довести atomic .mangaai import/export;
- добавить review missed bubble samples и безопасные tools для подтверждённых действий;
- проверить Qwen agent loop на Windows; затем обучить visual model на нескольких независимых подтверждённых главах, held-out metrics, checkpoint/ONNX и production inference.

Manga AI ещё не готова. Qwen — только языковой LLM; visual network не обучена и production inference отсутствует. Не создавать release tag и не передавать пользователю промежуточные сборки.


# АКТУАЛЬНАЯ ПЕРЕДАЧА — C10 / внутренняя версия 1.10.1 (2026-12-22)

Кодовый HEAD: 42a135183a825407eb20bba7cbbd319d0371903a, main.

C10: агент может предложить добавить пропущенную реплику через propose_missed_bubble; пользователь подтверждает, UI вызывает recordMissedBubble; агент затем читает sample через get_ocr_corrections. Добавлен отдельный Ubuntu AI Tests workflow, отделённый от Windows installer.

Проблема: run 51061347558 (Windows) и run 51061347390 (Ubuntu) оба failure без steps/logs, доступные инструменты не раскрывают причину. Требуется открыть GitHub Actions UI или получить job logs с GitHub. Не делать выводов о причине без логов.

Следующий шаг C11: восстановить реальный CI; lint/test:ocr/test:ai-dataset/test:ai-agent/Python importer integration; исправить точные ошибки; потом OCR block tools, archive atomicity, Qwen runtime test, visual training/evaluation/ONNX. Не выдавать промежуточные сборки и не создавать version tag.


# АКТУАЛЬНАЯ ПЕРЕДАЧА — C11 / внутренняя версия 1.10.2 (2026-12-22)

Кодовый HEAD: bc2abf1a2b29fd39f7d3a4b53b81545f6cbd8390, main.

C11: user-confirmed missed bubble proposals (recordMissedBubble), agent reads OCR rules/frame templates/missed samples/ignored regions and confirmed training metadata; context payload reduced for 2048-token CPU model. .mangaai v2 includes memory, dialogue/character data, corrections, polygons metadata and agent settings; checksum + schema validation + best-effort rollback.

CI:
- Windows 51061548599 failure without logs/steps.
- Ubuntu AI Tests 51061548583 queued at last check. Inspect it before any more guesses.
- No compile/test/installer success claimed.
- Visual model still untrained; Qwen remains LLM only.

Next: obtain successful Ubuntu CI and exact failures; run Windows build; add missed bubble review UI and training sample lifecycle; validate archive rollback; run Qwen tool loop on Windows; then train visual model with independent confirmed chapters and held-out test, export checkpoint/ONNX and production inference. No intermediate user builds, no version tag until full completion.


# АКТУАЛЬНАЯ ПЕРЕДАЧА — C12 / внутренняя версия 1.10.5 (2026-12-22)

Кодовый HEAD: 26c61b71fc8131f51b34a07fb75770bc847d54e3, main.

C12 добавляет реальные действия агента с подтверждением:
- propose_run_ocr → UI запускает существующий renderPageToTiles/runComicOcr (русский, текущие pipeline settings, learned words/frame templates), преобразует OCR blocks в BubbleOverlay, сохраняет на страницу и обновляет OCR context.
- propose_navigate_page → подтверждённый переход в Reader на найденную страницу.
- propose_agent_settings → подтверждённое изменение параметров агента.
Другие actions: memory note, OCR correction, character/dialogue, missed bubble.

CI: run 51062547027 Ubuntu и 51062546944 Windows завершились failure без steps/logs; job logs недоступны (BlobNotFound). Неизвестная причина. Не заявлять успешную сборку или тесты.

Следующий шаг C13: получить реальные логи/runner; выполнить lint/tests/Windows build; ручной OCR smoke test и проверка bubble persistence; добавить undo/restore для OCR overwrite и tool audit; затем обучить visual model на подтверждённых главах, held-out, checkpoint/ONNX, inference. Не выдавать intermediate builds, не создавать version tag.


# АКТУАЛЬНАЯ ПЕРЕДАЧА — C13 / внутренняя версия 1.10.6 (2026-12-22)

Кодовый HEAD: dab98e4a6fe64533b587d1109770ebb14272ecc2, main.

C12: confirmed OCR execution on active page, navigation to page found by agent, agent settings changes with confirmation. C13: Undo/Redo stack (up to 10 OCR replacements) stores previous BubbleOverlay and restores/reapplies through App state.

CI: last known Ubuntu 51062805039 and Windows 51062805012 both failure without steps/logs. No verified compile/tests/runtime. Need resolve Actions job log/runner issue.

Next: CI + lint/test/Windows build; manual OCR smoke test and undo/redo; agent audit log; then dataset/training/held-out/ONNX/inference. Visual network not trained. No intermediate build.


# АКТУАЛЬНАЯ ПЕРЕДАЧА — C14a / пользовательский набор «Некромант»

Исходный HEAD: d19427d91ce2aee0dd8ed0823820bcb7585d4834, main, package version 1.10.8. После коммита C14a обновить SHA/версию по факту.

Пользователь добавил четыре изображения в `Некромант/`: `некро  1.jpg`, `некро  2.jpg`, `некро  3.jpg`, `некро  4.jpg`. Они подключаются в offline app через `public/training-sources/necromant/necromant-1.jpg` ... `necromant-4.jpg` и отдельную серию «Некромант» в `src/data/demoSeries.ts`. Исходные файлы не удалять и не изменять.

В `BubbleTrainingWorkspace.tsx` уже реализован нужный базовый просмотр: 1×/2×/3×, crop полосы по вертикали, шаг 1350 на высоте окна 1800 (25% overlap), canvas сохраняет пропорции. Аннотации привязываются к полной исходной странице. Сначала проверить, что новая серия корректно открывается, затем использовать существующий viewer; не добавлять второй конкурирующий viewer.

В `training/sources/necromant-pages.json` фиксируется source-only manifest. Все четыре страницы — одна source group; нет независимых групп для train/validation/test. Никаких автоматических ground-truth labels из OCR. Ручные polygons/text/speaker/person получают confirmed только после явного подтверждения пользователя.

CI исходного HEAD: Ubuntu AI Tests run 51063824039 failed: один test fixture для propose_dialogue использует персонажа c1 без confirmed:true; production code требует подтверждённую карточку. В тестовой фикстуре поставить confirmed:true, не менять проверку tool. Type-check, OCR tests, dataset tests passed; 20/21 agent tests passed. Windows run 51063824041 был в сборке NSIS после успешных type-check/OCR/dataset tests; проверить конечный статус по Actions.

Следующий технический шаг после C14a: анализировать актуальные GitHub Actions runs, затем продолжить реализацию полноценного агента (tool loop, аудит действий, review/undo для правок, долговременная структурированная память и полный архив). Visual network остаётся не обученной: checkpoint/ONNX и production inference отсутствуют. Не выдавать user build до полного завершения всех критериев master prompt.


# АКТУАЛЬНАЯ ПЕРЕДАЧА — C14b / native tool calling

Текущий кодовый HEAD: fc4df1a46d6b72071a598b7aff61a89f365ec169, ветка main, package version 1.10.9.

C14a: четыре исходных изображения пользователя «Некромант» подключены к приложению через `public/training-sources/necromant/`, отдельная серия добавлена в `src/data/demoSeries.ts`, source manifest `training/sources/necromant-pages.json`. В разделе обучения уже есть увеличительный просмотр 1×/2×/3× с 25% overlap и сохранением исходных пропорций. Четыре страницы не размечены, все остаются в одной source group.

C14b: `server.ts` переведён с текстового JSON tool-call протокола на штатный `node-llama-cpp` native function calling через `defineChatSessionFunction`. Все инструменты имеют schemas; handlers вызывают существующий allowlisted executor; инструменты пишутся в toolsUsed; write actions остаются pending до подтверждения; сохраняются maxToolCalls и максимум одна write action за ответ.

CI:
- Run 51064953268 на commit 6372e056: SUCCESS, TypeScript, OCR 28/28, dataset 2/2, agent+memory 21/21.
- Windows run 51064952937 на commit 6372e056: на момент обновления ещё проверяется.
- На HEAD fc4df1a46d6b72071a598b7aff61a89f365ec169 запущены Ubuntu 51065215045 и Windows 51065215166; проверить итоговый статус и job logs.

Обязательный runtime test: Qwen2.5-0.5B-Instruct Q4_0 должен реально вызвать функции через node-llama-cpp. Документация API подтверждает интерфейс, но совместимость/качество tool choice этой конкретной модели ещё не подтверждены в приложении. Проверить read tools, search OCR, proposal write и confirmation gate. Не ослаблять guard.

Следующий шаг: CI runs 51065215045/51065215166, затем Qwen runtime smoke test. После — полный цикл разметки страниц «Некромант», инструментальный audit log и review/undo, расширение долговременной памяти и .mangaai restore. Собственная visual model всё ещё не обучена; checkpoint/ONNX и production inference отсутствуют. Никакой пользовательской промежуточной сборки.


# АКТУАЛЬНАЯ ПЕРЕДАЧА — C14c / выбор источника обучения

Текущий HEAD до этого handoff update: ac4fbba5d50b047c30d0613aefde3a8102ffdfbc, main, version 1.10.9.

В `BubbleTrainingWorkspace` добавлен селектор серии. `App.tsx` передаёт onSelectSeries и сбрасывает Reader pageIndex. Теперь «Некромант» можно выбрать непосредственно в разделе обучения.

Точные оригинальные пути в GitHub содержат два пробела после слова «некро»: `Некромант/некро  1.jpg`, `...  2.jpg`, `...  3.jpg`, `...  4.jpg`. Manifest и captions синхронизированы. Статические пути для приложения: `/training-sources/necromant/necromant-1.jpg` ... `-4.jpg`.

Просмотр уже реализован: 1×/2×/3×, вертикальный crop, шаг 1350/1800 (25% overlap), aspect ratio preserved. Координаты аннотаций нормализуются относительно полной страницы. Не переписывать без дефекта.

Следующий шаг: проверить CI runs для текущего HEAD, проверить селектор и загрузку четырёх страниц в Windows runtime; затем протестировать Qwen native function calling. CI run 51064953268 на более раннем C14a commit passed: type-check, OCR 28/28, dataset 2/2, agent/memory 21/21. Новый native function calling runtime не проверен. Визуальная модель не обучена; checkpoint/ONNX/production inference отсутствуют. Пользовательские сборки до полной готовности не выдавать.


# АКТУАЛЬНАЯ ПЕРЕДАЧА — C14d / grammar-based tool planner

Исходный HEAD: a82c1e48e162c3b6657764be2ad2a5806ebab068, package version 1.10.9. Следующий commit включает C14d и version 1.10.10.

C14a–C14c: четыре пользовательские страницы «Некромант» подключены как offline assets и отдельная серия; в разделе обучения добавлен селектор. Существующий viewer: 1×/2×/3×, 25% overlap, без искажения пропорций, аннотации в координатах полной страницы. Источники не размечены; все четыре страницы — одна split group.

C14d: native function calling у Qwen2.5-0.5B runtime smoke test не прошёл (модель ответила обычным текстом/выдуманным числом вместо вызова функции). Production переведён на grammar-constrained JSON planner: enum tool selection → JSON schema args → allowlisted executor → фактический tool result → final response. Предыдущая история теперь передаётся planner. Write tools остаются под confirmation gate.

Проверки на HEAD a82c1e48: Ubuntu run 51067169397 success; Windows run 51067169643 — Qwen tool selection/result handoff smoke test passed, type-check/OCR/dataset tests passed, NSIS build ещё выполнялся на момент обновления. Новая версия 1.10.10 расширяет smoke test проверкой аргумента query; проверить её новый CI.

Следующий шаг: CI version 1.10.10; если smoke test проходит, добавить/проверить сценарии с реальными Manga AI tools и параметрами. Затем аудит action log/undo, импорт/экспорт .mangaai, annotation flow и визуальная модель. Не заявлять полную автономность, пока не завершены визуальный тракт, обучение и интеграция. Не отдавать промежуточную сборку.


# АКТУАЛЬНАЯ ПЕРЕДАЧА — C15 / журнал действий и persistent OCR undo

Исходный HEAD: 113a38f0754e7069d4c9e331aca19f186e93c134, main, v1.10.10. Windows CI run 51068041639 SUCCESS: Qwen grammar planner smoke test, type-check, OCR tests, dataset tests, Windows NSIS .exe и ZIP созданы; Release не опубликован (нет release tag). Пользовательскую сборку не выдавать.

C15 / v1.10.11: добавлен `src/utils/mangaAiActionLog.ts`, журнал до 500 событий с append/dedupe/merge; MangaAIWorkspace записывает подтверждения/отклонения и OCR/undo/redo, показывает последние 50; OCR undo/redo сохраняются в localStorage; .mangaai v2 включает actionLog и оба стека snapshots, import merge/restore; archive validator проверяет структуру/лимиты; добавлены unit tests.

Проверить CI v1.10.11. Ограничение C15: undo реально работает только для OCR; для других подтверждённых записей есть журнал без обратного действия. Следующий этап: безопасные точечные обратные действия для заметок, персонажей, реплик и OCR rules; tests на rollback и archive round-trip. Затем расширить сквозные tool scenarios. Визуальный checkpoint/ONNX и production visual inference отсутствуют; четыре страницы «Некроманта» ещё без ручной разметки. Не выпускать промежуточные сборки.


C15 CI update: Ubuntu run 51109410824 на HEAD c3b39b1 SUCCESS (TypeScript, OCR, dataset, agent/memory/archive/action-log tests). Windows run 51109410849 пока in_progress на шаге Install Electron & Electron Builder; дождаться итогового Windows результата. Не публиковать v1.10.11 как пользовательский релиз.


# АКТУАЛЬНАЯ ПЕРЕДАЧА — C16 / безопасная отмена действий памяти

Репозиторий: annot90-ship-it/Manga, ветка main. Предыдущий HEAD C15: c415cd7a058c261e4c61e685bcea55435de7fade, version 1.10.11. C15 Windows run 51109905482 SUCCESS; installer собран, release пропущен (push не по тегу).

C16 — v1.10.12: добавлены allowlisted undoData для добавления memory note, character, dialogue и изменения agent settings; UI undo/redo применяет обратные операции по стабильным ID, redo не создаёт дубликаты. Журнал action log и .mangaai v2 сохраняют снимки. Добавлены unit tests и archive validation.

Ограничения: undo удаления записей, OCR corrections, missed bubbles, импорта и изменения страницы не реализован. OCR undo остаётся отдельно. Production OCR/TTS не менялись. Не выдавать промежуточную сборку.

Следующий шаг: проверить CI C16. При ошибках исправлять только по логам. После CI провести аудит archive round-trip с undoData и затем перейти к ручной разметке четырёх страниц «Некромант» и overlap tile viewer; не объявлять visual model обученной без подтверждённого датасета, training run, held-out metrics и ONNX inference.


## АКТУАЛЬНАЯ ПЕРЕДАЧА — C17 / редактор разметки

Репозиторий annot90-ship-it/Manga, main. Version 1.10.13. Предыдущий C16: 1.10.12. C16 CI обнаружил два технических дефекта при внесении: лишний literal \\n в package.json (исправлен) и literal \\n в MangaAIWorkspace.tsx (исправлен, commit 08ef2dbe84ad33ba3527e13f07d07bb5aa16a972). Проверки для 08ef2dbe выполняются.

C17: BubbleTrainingWorkspace позволяет открыть сохранённую область для редактирования, автоматически центрировать viewport по исходным координатам, менять polygon/type/text/speaker/person, обновлять ту же запись по ID, отменять правку и удалять запись. Tile viewer уже имел 1/2/3×, 25% overlap, исходные normalized coords и annotation pack export.

Следующий шаг: CI C17. Затем проверить реальные страницы «Некромант» в app viewer (не делать вывод о содержимом по названиям файлов), проверить export → importer → validator на тестовом наборе с ручной разметкой, но не создавать фиктивные annotations. Все четыре страницы должны оставаться одной split_group. Для обучения нужны минимум три независимые split_group; не начинать training на четырёх страницах одной главы. Production OCR/TTS не менять.

C17 refinement committed: annotation edits preserve the original createdAt and do not duplicate confirmedExamples; only new annotations append a confirmation example. Latest code commit: 3e5a389cfbb44d98da6f3219f97b634020fa7975. Run CI for latest main before further changes.


## АКТУАЛЬНАЯ ПЕРЕДАЧА — C18 / строгая проверка готовности датасета

Репозиторий `annot90-ship-it/Manga`, ветка `main`, версия `1.10.14`. Последние коммиты: validator `3fe22088b6f1b11e57fac8623529379fc919ece0`; tests `75c7fbec2705ec01514dadd6c384c445432e5024`; version bump `e8fef997808d3f989ca90c55737734ac1579da15`.

C17 AI tests run `51113231218` SUCCESS. Windows run `51113231302` на последней проверке был в NSIS build; итоговый статус проверить отдельно.

C18 устраняет ложное `trainable: true`: валидатор теперь требует минимум три независимых split_group с подтверждёнными обучающими примерами. Face-only annotations считаются визуальными samples; неподтверждённые predictions не засчитываются. Exit code 3 и `NOT TRAINING READY`, если данных/групп недостаточно. Добавлены тесты для одной группы, трёх групп, face-only и split leakage.

Не считать visual model готовой: dataset отсутствует/недостаточен, checkpoint/ONNX/held-out evaluation отсутствуют. Четыре страницы «Некроманта» — одна split_group. Production OCR/TTS не менялись.

Следующий шаг: дождаться CI C18; затем реализовать end-to-end тест synthetic annotation pack → `training/import_human_annotations.py` → `scripts/validate-manga-ai-dataset.mjs`, проверив сохранение split_group и то, что teacher proposals остаются `prediction`. Тестовые fixture допустимы, но не записывать их как реальные обучающие данные. После этого аудитировать экспорт/импорт `.mangaai` на структурированную память и безопасное восстановление. Не выпускать промежуточную сборку пользователю.


## АКТУАЛЬНАЯ ПЕРЕДАЧА — C19 / регрессионные тесты .mangaai

Репозиторий `annot90-ship-it/Manga`, ветка `main`, версия `1.10.15`. C18 validator gate committed (`3fe22088b6f1b11e57fac8623529379fc919ece0`), C18 tests (`75c7fbec2705ec01514dadd6c384c445432e5024`), C19 archive tests (`56f01dc90092fd4f56d07a3d3b5406fe012ade31`), package/version commit (`8f9f9c5ffbe12237e21660237299308ade6af1b2`).

Добавлен `tests/manga-ai-archive.test.ts`: checksum v2, изменение payload, bounds для manual annotation polygon, allowlist undoData, legacy v1 compatibility. `test:ai-agent` включает archive test. Уже существующий `tests/test_manga_ai_importer.py` содержит end-to-end synthetic annotation pack → importer → validator с тремя split_group.

C18 Windows run `51113231302` отменён при NSIS build из-за последующих push; не считать сборку завершённой. C18 AI test run `51113231218` SUCCESS, но новый HEAD требует собственного CI. Проверить latest push runs для HEAD `8f9f9c5ffbe12237e21660237299308ade6af1b2`.

Не заявлять visual AI готовой: нет реальных размеченных страниц в достаточном количестве, checkpoint/ONNX/held-out evaluation нет. Четыре страницы «Некроманта» остаются одной split_group. Production OCR/TTS не менялись. Следующий шаг: дождаться CI C19; при успехе продолжить сквозной аудит архива и agent workflows, затем разработать и проверить held-out evaluation/export path для общей visual model. Не выдавать промежуточные сборки пользователю.


## АКТУАЛЬНАЯ ПЕРЕДАЧА — C20 / импорт истории .mangaai

Репозиторий annot90-ship-it/Manga, ветка main, версия 1.10.16. C20 исправляет повторное дублирование истории при многократном импорте одного .mangaai: исходные message IDs и timestamps сохраняются; сообщения объединяются идемпотентно; legacy entries без ID получают стабильный fallback key. Добавлены regression tests в tests/manga-ai-archive.test.ts.

Текущая версия C20 ещё не прошла CI/Windows build на момент создания этой записи. Последний AI test run для предыдущего HEAD завершился SUCCESS; последний Windows workflow был отменён до checkout, артефактов нет.

Следующий шаг: проверить свежие AI и Windows workflows для C20. Затем продолжить end-to-end audit agent tool planner, confirm/execute, conversation/memory persistence, archive restore и training/export/inference path. Не объявлять visual AI обученной: подтверждённого multi-group dataset, checkpoint/ONNX и held-out metrics нет. Не выдавать промежуточную сборку.


## АКТУАЛЬНАЯ ПЕРЕДАЧА — C21 / запрет teacher proposals в обучающем наборе

Репозиторий annot90-ship-it/Manga, main, версия 1.10.17. C21 закрывает обход dataset readiness gate: validator и trainer теперь запрещают source.kind=teacher_proposal при любых флагах подтверждения. Validator выдаёт ошибку для forged confirmed/confirmed_by_user teacher rows; trainer дополнительно пропускает такие rows. Добавлен regression test.

C20 conversation import fix включён в этот HEAD: archive import сохраняет message IDs/timestamps и идемпотентно объединяет историю. AI CI C20 run 51116933336 SUCCESS. Windows run 51116933379 был pending; новый push supersedes it, поэтому сборку проверять на C21.

Следующий шаг: проверить AI tests и Windows NSIS build для C21. Затем продолжить audit/export/evaluation pipeline. Не запускать обучение без подтверждённых annotations минимум из трёх независимых split_group. Не считать visual AI готовой без checkpoint, held-out evaluation и ONNX inference. Не выдавать промежуточную сборку.


## АКТУАЛЬНАЯ ПЕРЕДАЧА — C22 / held-out test loss pass

Репозиторий annot90-ship-it/Manga, main, версия 1.10.18. Trainer после выбора лучшего checkpoint по validation loss теперь загружает его и отдельно оценивает test split под torch.no_grad(). Отчёт и checkpoint metadata содержат held_out_test_loss, held_out_test_samples; test_status=EVALUATED_LOSS_ONLY. Test не влияет на optimizer или checkpoint selection. Обновлён training/README.md.

AI CI C21 run 51117384798 SUCCESS. Windows workflow 51117384735 всё ещё in_progress на последней проверке; C22 push создаст свежие workflows, старые не считать финальным результатом.

Следующий этап: улучшить evaluation до CER/character accuracy, region mask/kind metrics, speaker/person accuracy с корректным учётом неизвестных ID; добавить тесты расчёта метрик и report schema. Затем ONNX export и проверка parity с PyTorch; после достаточной confirmed annotation базы — реальное обучение и production gating. Не объявлять visual AI готовой и не выдавать промежуточную сборку.


## АКТУАЛЬНАЯ ПЕРЕДАЧА — C23 / held-out OCR и multi-task metrics

Репозиторий `annot90-ship-it/Manga`, ветка `main`, версия 1.10.19. C22 v1.10.18 добавил held-out test loss. C23 добавил `training/evaluation_metrics.py` (Unicode CER/edit distance, greedy CTC decode, mask IoU, accuracy helper) и расчёт на test split после выбора лучшего checkpoint по validation loss. Trainer записывает `held_out_metrics`: character_error_rate/text_samples, region_mask_iou, region_kind_accuracy/region_kind_samples, speaker_accuracy/speaker_samples, person_accuracy/person_samples. Speaker/person accuracy считаются только на confirmed IDs; если тестовых labels нет — null, а sample count 0. Report status: `EVALUATED_WITH_TASK_METRICS`. Добавлены `tests/test_manga_ai_evaluation_metrics.py`; обновлены training README, CHANGELOG, progress log. Production OCR/TTS не менялись.

C23 commit chain: `59bf66e` metrics module; `5e7f00d` tests; `9e1b56f` trainer integration; `1a8b72b` CER test expected value; `f0585dd` version bump; `e4fb4b7` training docs; `2d70bd4` changelog; `745a435` unused import cleanup. Latest HEAD должен быть сверён через GitHub search commits перед продолжением.

Проверить свежие AI test и Windows installer workflows на последнем C23 HEAD. До подтверждения не заявлять CI pass и не выдавать сборку. Следующий этап: аудит ONNX export/parity path и добавить экспорт модели с фиксированными output shapes + тест сравнения PyTorch vs ONNX на одинаковых входах. ONNX Runtime dependency уже присутствует, но не считать экспорт/инференс готовым. Не интегрировать visual model в production OCR без реальных confirmed annotations минимум из 3 независимых split_group, training run, held-out metrics и acceptance gate. Не генерировать ground-truth из непроверенных OCR/teacher predictions. Не менять production OCR/TTS.


## АКТУАЛЬНАЯ ПЕРЕДАЧА — C24 / ONNX export and parity harness

Repo `annot90-ship-it/Manga`, branch main, version 1.10.20. C23 added held-out CER/mask IoU/region kind/speaker/person metrics. C24 adds `training/export_onnx_and_check_parity.py`: loads MangaNet checkpoint, exports opset 17 with five tensor outputs (mask, kind, text logits, speaker, person), runs ONNX checker and CPU ONNX Runtime parity vs PyTorch on batch 1 zero and batch 2 seeded random input. Checks shapes and numerical tolerance, writes `.parity.json`. Added `tests/test_manga_ai_onnx_export_contract.py`; updated `training/README.md`, `CHANGELOG.md`, package version.

C24 commit chain: `314a293` exporter/parity; `e238c03` contract test; `e1a8b14` fixed expected CTC shape test; `c56f1b4` docs; `c1e5bad` version bump; `648440f` changelog. Progress log/handoff are next commits and final HEAD should be verified.

C23 AI CI run 51119211956 SUCCESS. C23 Windows installer run 51119212029 in_progress at last check. Need check fresh C24 AI and Windows runs after latest doc commits; don't claim success until completed and don't issue installer until artifact verified.

No human-confirmed multi-group dataset or trained checkpoint exists. Export/parity not executed on a real checkpoint. Do not claim visual OCR quality or integrate it into production. Next: CI checks, then inspect alphabet/CTC text decoder compatibility, checkpoint metadata robustness, ONNX dynamic axes/runtime behavior. Keep production OCR/TTS unchanged. No fabricated annotations from source images/teacher predictions. Do not provide intermediate build; continue toward a complete offline installer only after the actual AI model pipeline and tests are ready.


## АКТУАЛЬНАЯ ПЕРЕДАЧА — C24.1 / import fix

Repo `annot90-ship-it/Manga`, main, version 1.10.21. C24 added ONNX exporter/parity harness and output contract test. Follow-up C24.1 fixed import mode: `training/train_shared_model.py` now tries local `evaluation_metrics` for direct script execution and falls back to `training.evaluation_metrics` for package imports. Removed unused imports from ONNX contract test. Training logic/model unchanged.

Commits: C24 exporter `314a293`; contract test `e238c03`; output-shape assertion `e1a8b14`; README `c56f1b4`; v1.10.20 `c1e5bad`; changelog `648440f`; progress `a5f44cb`; handoff `17b7b45`; import fix `025f752`; test cleanup `e0f6d66`; v1.10.21 `453c340`; changelog `ee0eeb5`. Verify latest HEAD after progress/handoff updates.

C24 workflow runs 51119834027 AI and 51119834136 Windows were pending at last check. Need current CI results; no claim success until finished and installer artifact verified. Next technical step: inspect CTC alphabet/decoder compatibility and ONNX dynamic axes/checkpoint metadata, then add reliable tests. No approved confirmed annotations from 3+ independent split_group and no trained checkpoint exist; do not run training on screenshots or teacher output, do not claim visual OCR quality, do not integrate into production OCR. Keep production OCR/TTS unchanged. No interim build for user testing.


## АКТУАЛЬНАЯ ПЕРЕДАЧА — C25 / strict CTC alphabet validation

Repo `annot90-ship-it/Manga`, main, version 1.10.22. C24 ONNX exporter/parity harness (`training/export_onnx_and_check_parity.py`) added, but not executed on a trained checkpoint. C24.1 fixed trainer import so direct script and package tests both resolve evaluation_metrics. C25 added `encode_transcript(text, sample_id)` to `training/train_shared_model.py`; unsupported symbols are rejected with sample ID instead of silently dropped from confirmed transcript. Added regression test in `tests/test_manga_ai_evaluation_metrics.py`; README/CHANGELOG/package version updated.

C25 commits: trainer `c0ff368`; test `af00406`; version `0d704ed`; changelog `a1e9bb4`; README `43b05f1`; progress/handoff to be checked after updates. Latest HEAD expected progress/handoff.

C24.1 Windows run 51119963250 cancelled by newer push before build; AI run superseded/cancelled. Check fresh C25 CI results, do not describe cancellation as failure or success. Continue audit CER aggregation, checkpoint metadata and ONNX alphabet consistency. No confirmed annotations from 3+ independent split_group or trained checkpoint. No fake labels, no production visual OCR integration, keep existing OCR/TTS unchanged, no intermediate build for user testing.


## АКТУАЛЬНАЯ ПЕРЕДАЧА — C26 / corpus-weighted CER

Repo `annot90-ship-it/Manga`, main, version 1.10.23. C25 rejects unsupported transcript characters rather than silently dropping them (`encode_transcript`), with sample_id error and test. C26 fixes CER aggregation: helper `character_error_counts` returns edits/reference chars; trainer reports corpus-weighted CER = total edits / total normalized reference chars, plus raw `character_errors`, `reference_characters`. Added regression test, README and changelog; version bumped.

C26 commit chain: metrics helper `a33ba09`; trainer `c3d3660`; tests `61fc6ba` then denominator correction `d500ed2`; version `3ddc37b`; changelog `9b7f58a`; README `9ca0f30`; progress/handoff commits to verify.

Check fresh AI and Windows workflows on latest C26 HEAD; previous runs frequently cancelled/superseded by immediate docs pushes. Don't claim pass until run completed; don't issue installer until artifact verified. Next: inspect evaluation report schema/empty transcript edge behavior, checkpoint alphabet and ONNX export parity metadata. No human-confirmed 3+ split_group dataset or trained checkpoint yet. No fake training labels, no production visual OCR integration, keep production OCR/TTS unchanged, no partial build for user testing.


## АКТУАЛЬНАЯ ПЕРЕДАЧА — C27 / AI evaluation tests in CI

Repo `annot90-ship-it/Manga`, main, version 1.10.24. C26 fixed corpus-weighted CER. C27 updates `.github/workflows/ai-tests.yml`: py_compile now includes evaluation_metrics.py and ONNX exporter; Python unittest discovery runs `test_manga_ai_evaluation_metrics.py` and `test_manga_ai_onnx_export_contract.py` alongside importer tests. This ensures the new metrics/import compatibility/CTC alphabet checks and ONNX output shape contract are actually exercised by CI. Version bumped and changelog updated; production OCR/TTS unchanged.

C27 workflow commit `2d76caa`; version `cfc405f`; changelog `41207c4`; progress/handoff commits should be verified. Check fresh AI CI and Windows installer workflow after C27. Previous rapid push runs were cancelled as superseded; no confirmed C26/C25 CI pass claimed. Next: fix CI failures if any; inspect report edge cases, ONNX parity/checkpoint metadata and dataset split constraints. No verified annotations across 3+ independent split_group or trained visual checkpoint. Do not fake labels, integrate visual AI into production OCR, or issue intermediate installer.


## АКТУАЛЬНАЯ ПЕРЕДАЧА — C28 / CTC target length guard

Repo `annot90-ship-it/Manga`, main, version 1.10.25. C27 wired new Python evaluation metrics and ONNX output contract unit tests into `.github/workflows/ai-tests.yml`, added py_compile coverage for metrics/exporter. C28 fixes impossible CTC target labels: model output width is image_size/16 after four stride-2 conv layers; trainer calls `validate_ctc_lengths()` before CTC loss on train/validation and held-out test, rejecting labels longer than available steps instead of silent zero loss under `zero_infinity=True`. Added tests; README/CHANGELOG/version bumped.

C28 commits: trainer `dc14724`; test `fbdeb44`; version `1046da3`; changelog `1e190b2`; README `5381305`; progress/handoff commits should be checked. CI runs are frequently cancelled because rapid subsequent pushes trigger concurrency cancel-in-progress. Check latest AI/Windows workflows; distinguish cancelled from failure/success.

Next: verify CTC output time length and ONNX parity contract; check whether errors should report sample IDs rather than per-batch indices, then checkpoint/report schema and ONNX metadata. No human-confirmed dataset across 3+ independent split_group or trained checkpoint. No fabricated labels; no visual AI production integration; production OCR/TTS unchanged; do not give interim build.


## АКТУАЛЬНАЯ ПЕРЕДАЧА — C30 / trainer import syntax fix

Repo `annot90-ship-it/Manga`, branch `main`, version `1.10.27`. На C29 HEAD AI CI run `51121193435` failed на `py_compile`: в `training/train_shared_model.py` C29 import fallback был записан с буквальными `\\n`, вызвав SyntaxError. Исправлен только блок импорта на корректные multiline `try/except`; training logic, architecture, production OCR/TTS не менялись. Version bump и changelog/progress log сделаны. Новый AI CI и Windows installer workflow на v1.10.27 пока нужно проверить. Следующий шаг после зелёного CI: аудит checkpoint/report schema, CTC alphabet vs ONNX exporter metadata и parity inputs/outputs. Никаких approved confirmed annotations из 3+ independent split_group и trained visual checkpoint пока нет; не объявлять OCR quality, не fake-label, не интегрировать untrained model и не выдавать промежуточный installer.

C30 follow-up: fixed same literal escaped newline/quote artifacts in `tests/test_manga_ai_evaluation_metrics.py`, restoring valid Python source. AI run 177 and Windows run 581 were cancelled by later commits; no fresh pass/build success yet. Current latest commit needs CI check. Production OCR/TTS untouched.


## АКТУАЛЬНАЯ ПЕРЕДАЧА — C31 / test syntax fix

Repo `annot90-ship-it/Manga`, main, version `1.10.28`. AI Tests run 184 on v1.10.27: app lint, OCR tests and AI dataset/agent tests passed; Python unittest discovery failed due raw newline inside quoted string at line 18 of `tests/test_manga_ai_evaluation_metrics.py`. Fixed to intended escaped `\\n`; version and changelog/progress updated. Need check fresh AI CI and Windows workflow on v1.10.28. Then continue checkpoint metadata, CTC alphabet, ONNX export/parity contract audit. No approved multi-group human annotation corpus or trained visual checkpoint; no production visual integration or interim installer. Production OCR/TTS unchanged.


## АКТУАЛЬНАЯ ПЕРЕДАЧА — C32 / ONNX checkpoint metadata validation

Repo `annot90-ship-it/Manga`, main, version `1.10.29`. C31 fixed Python metric test string syntax; latest AI/Windows CI runs still cancelled due successive pushes, so no fresh green CI/build. C32 audited trainer checkpoint ↔ ONNX exporter contract: exporter now validates required metadata, exact KINDS ordering, CHARS alphabet, architecture `MangaNet-shared-v1`, image_size divisible by 16 and strict state_dict load. Added unit tests for metadata and head output dimensions; CHANGELOG/progress updated. Production OCR/TTS unchanged. Next: verify CI on latest HEAD; inspect actual run result, fix only grounded failures. Actual ONNX parity requires approved trained checkpoint; no human-confirmed 3+ independent split_group annotations yet. No interim installer.


## АКТУАЛЬНАЯ ПЕРЕДАЧА — C33 / Python ML test dependencies in CI

Repo `annot90-ship-it/Manga`, main, version `1.10.30`. Latest C32 AI Tests run 195 (run 51122634170, job 157872020982) failed at Python unittest import: `training.train_shared_model` imports numpy, and ONNX exporter test imports numpy/torch/onnx/onnxruntime; CI had no ML test dependencies. Earlier app typecheck, OCR, dataset and agent test suites passed. C33 adds pip install `numpy pillow torch onnx onnxruntime` before Python tests in `.github/workflows/ai-tests.yml`; package version bumped, changelog/progress updated. Model/trainer logic and production OCR/TTS unchanged.

Check fresh AI run and Windows installer workflow for v1.10.30. Do not claim pass until completed. Then continue trainer/report schema, CTC decoder and ONNX contract audit. Confirmed human annotations across 3+ independent split_group and trained visual checkpoint still absent; no fabricated labels, no production visual integration, no intermediate installer. Final Windows build only after all requirements and checks are satisfied.


## АКТУАЛЬНАЯ ПЕРЕДАЧА — C34 / CTC repeated-label alignment guard

Repo `annot90-ship-it/Manga`, branch `main`, version `1.10.31`. C33 AI Tests run 200 (`51123117372`) and Windows Installer run 603 (`51123117760`) both concluded `cancelled`; no green CI or completed installer is confirmed. C34 fixes an additional CTC feasibility gap: target length alone is insufficient because adjacent repeated labels require intervening blank time steps. `validate_ctc_lengths(lengths, sequence_length, sample_ids, targets)` now counts those required blanks. Both train/validation and held-out test pass flattened target IDs; invalid samples raise with sample IDs before `CTCLoss(zero_infinity=True)`. Regression test covers feasible/infeasible repeated-label cases. Version 1.10.30 → 1.10.31. Only trainer, its unit test, package version and project logs changed; production OCR/TTS/UI/model architecture untouched. Next: check AI and Windows workflows on latest HEAD, fix only confirmed issues; continue audit report and ONNX decoder contract. No confirmed 3+ independent split_group annotation corpus or trained visual checkpoint; do not fabricate labels, claim model trained, integrate untrained visual model or issue an intermediate installer.


## АКТУАЛЬНОЕ ОБНОВЛЕНИЕ — C35 / evaluation metrics CI corrections

Repo `annot90-ship-it/Manga`, branch `main`, version `1.10.32`. C34 AI workflow run 51123913199 failed in Python evaluation tests after dependency setup succeeded. 33 Node agent tests passed. Three test/metric issues corrected: `binary_mask_iou` now accepts nested lists via `numpy.asarray`; CER expectation now reflects retained punctuation (1/6); whitespace fixture now uses a real newline. Production OCR/TTS and architecture untouched. Next: verify fresh AI CI and Windows installer; then continue CTC/ONNX inference contract audit. No trained visual checkpoint or approved three-group dataset is established.


## АКТУАЛЬНОЕ ОБНОВЛЕНИЕ — C36 / strict CTC decoder contract

Repo `annot90-ship-it/Manga`, branch `main`, version `1.10.33`. C36: greedy CTC decoder no longer silently discards out-of-range class indices; it raises with the invalid index and allowed blank+alphabet range. Class 0 remains blank; normal repeat collapse remains unchanged. Added regression test. Version 1.10.32 → 1.10.33. Previous AI run 51124627913 was still in progress at last inspection; Node typecheck/OCR tests passed, Python dependency installation had not yet completed. Windows Installer run 51124625571 was pending. Fresh workflows should validate latest HEAD. Production OCR/TTS and model architecture untouched. Next: confirm CI, then inspect dataset manifest readiness and training report gates. Do not claim a trained visual checkpoint or production readiness without approved multi-group labels and held-out evaluation.


## АКТУАЛЬНАЯ ПЕРЕДАЧА — C37 / train-only identity dictionaries

Repo `annot90-ship-it/Manga`, branch `main`, version `1.10.34`. C37 found and fixed metadata leakage: speaker/person class IDs were built from all confirmed rows before split use, including validation/test. They are now built only from `parts["train"]` via `build_label_maps`; identities only in held-out splits resolve to existing unknown index (-1) and are excluded from speaker/person accuracy counts. Added `tests/test_manga_ai_training_splits.py` and CI unittest invocation. Package version and CHANGELOG/AI_PROGRESS_LOG updated. No architecture, OCR/TTS, or production UI change. Next: verify fresh AI CI and Windows workflow on latest HEAD; then audit mask/region postprocessing contract. No approved confirmed dataset across 3+ independent split_group and no trained visual checkpoint; do not claim training/quality, fabricate labels, or issue interim installer.


## АКТУАЛЬНАЯ ПЕРЕДАЧА — C38 / ONNX import + mask IoU correction

Repo `annot90-ship-it/Manga`, branch `main`, version `1.10.35`. C37 (v1.10.34) added train-only speaker/person label dictionaries via `build_label_maps(parts["train"])`, preventing validation/test identities from influencing head dimensions or class indices; added `tests/test_manga_ai_training_splits.py` and CI invocation. C36 AI run 51124970472 failed after all earlier checks passed because ONNX contract test imported exporter as a package but exporter only imported top-level `train_shared_model`. C38 adds package import fallback. Also corrected held-out mask IoU: trainer now applies sigmoid to BCEWithLogits outputs before probability threshold 0.5; added regression test. Version 1.10.34 → 1.10.35. No model architecture or production OCR/TTS changes.

Next: check AI workflow on v1.10.35; verify C37 split tests and C38 mask/import tests pass; check Windows workflow and only claim a build if a valid installer artifact exists. Continue auditing inference postprocessing. No confirmed dataset with 3+ independent groups or trained visual checkpoint; do not fake labels, claim model quality, or issue an intermediate installer.


## Текущая точка v1.16.0 — единый пакет

Репозиторий `annot90-ship-it/Manga`, ветка `main`. Подтверждённая ручная область синхронизируется в общий training manifest; текст/говорящий попадают в структурированную память. Единый JSON-пакет содержит изображения, аннотации, agentMemory, OCR corrections и ручные записи. Следующий шаг: проверить TypeScript, тесты, CI и Windows NSIS artifact. Не заявлять готовый установщик без успешного artifact.
