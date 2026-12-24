## 2026-12-24 — v1.17.0: ВЫПОЛНЕНО — доработка обучения MangaSegNet-v1 + смысловая проверка фраз перед озвучкой

**Реализовано (архитектура `MangaSegNet-v1`, 10 классов, формат датасета и `.onnx` НЕ менялись):**
1. **Конвейер обучения `MangaSegNet-v1` (Python / Colab):**
   - `training/train_shared_model.py`: добавлен `_load_init_checkpoint` и опциональный флаг `--init-checkpoint` в `train_segmentation` (проверка `architecture == "MangaSegNet-v1"`, `class_labels` и формы тензоров; без флага обучение как раньше идёт с нуля).
   - `training/adapt_bubble_weights_to_mangasegnet.py`: переведён на нарезку длинных вертикальных полос перекрывающимися тайлами (`overlap_ratio=0.25`, как в `PageTileSegDataset` и `visualModelInference.ts`), добавлен `train/validation` split с сохранением лучшей эпохи по `val_loss` и расчётом `speech_bubble` IoU, `BatchNorm2d` eval-guard при `batch_size == 1`, кэширование teacher-весов с SHA-256 и флаг `--teacher-weights`.
   - `обучающий материал для нового ИИ/АДАПТАЦИЯ_ВЕСОВ_MangaSegNet.md`: удалено упоминание неиспользуемого `safetensors`, добавлена инструкция по тайлингу и дообучению через `--init-checkpoint`.
2. **Смысловая проверка фраз перед озвучкой (Читалка / встроенный ИИ):**
   - `src/utils/semanticPhraseCheck.ts`: новый модуль смысловой проверки (опечатки OCR, оборванные фразы, звуки/SFX/шум, водяные знаки, подсказка роли `персонаж`/`рассказчик`/`система`). Автоматически работает в быстром офлайн-режиме, а при установленной локальной LLM дополнительно запрашивает контекстный разбор.
   - `server.ts`: добавлен облегчённый endpoint `POST /api/manga-ai/semantic-check`, переиспользующий уже загружаемую локальную модель `Qwen2.5-0.5B-Instruct-Q4_0` (без отдельного скачивания и без agent tool-loop).
   - `src/components/ReaderWorkspace.tsx`: в шапке очереди «Озвучивание» добавлена кнопка «Смысл», компактная сводка и встроенные подсказки под проблемными репликами («Применить правку», «Роль», «Пропустить»). При удалении блока старые подсказки сбрасываются, чтобы не привязаться к сместившимся ID.
3. **Проверки:** `python3 -m py_compile` (OK); сборка и проверка типов запускаются в финальном шаге (`compile_applet` + `lint_applet`). Примечание: в контейнере нет PyTorch/Pillow, поэтому полный прогон обучения делается в Colab с GPU.

---

## 2026-12-23 — v1.16.9: Colab использует публичный GitHub без токена

- `training/MangaSegNet_Colab.ipynb`: шаг 2 теперь клонирует публичный `annot90-ship-it/Manga` напрямую по HTTPS; при повторном запуске обновляет существующую копию через `git pull --ff-only`.
- Удалены запрос GitHub Token, `getpass`, временный `GIT_ASKPASS` и передача токена в окружение процесса.
- Обновлены инструкции и регрессионный тест Colab-блокнота. Требование: репозиторий должен оставаться публичным.
- Версия приложения остаётся 1.16.9: изменён только обучающий блокнот и его тест, код приложения/механика/модели не менялись. Следующая Windows-сборка не нужна для применения этого изменения в Colab.

## 2026-12-23 — v1.16.9: миграция словаря не удаляет источник при ошибке чтения

- russianMangaDict.ts: readCustomDictFromIdb теперь возвращает null при ошибке открытия/чтения, а пустую строку — только при успешно прочитанном пустом store. Миграция прекращается при null, поэтому старый словарь не удаляется и флаг migrated не ставится при недоступном источнике.
- Добавлена обработка onblocked для открытия legacy IndexedDB.
- Версия 1.16.8 → 1.16.9.

CI после commit v1.16.9 f6e2b1c5aeac60700d9bbc0e9df5b298fefe6acd:
- Manga AI Tests run #341, run ID 51342180853, attempt 2, job 158616331446.
- Windows Installer run #744, run ID 51342180809, attempt 2, job 158616344515.
- Оба job завершились до первого шага: runner_id=0, runner_name пустой, steps=[], logs_url отсутствует; artifacts=[].
- Повторный запуск failed jobs не назначил runner. GitHub Status на 23.12.2026 не сообщает об активном инциденте Actions. Нужна проверка GitHub Actions billing/budget и repository Actions policy либо обращение в GitHub Support. Код workflow не менялся, потому что YAML и steps не исполнялись.

## 2026-12-23 — v1.16.8: единое IndexedDB-хранилище и словарь

- mangaAiUnifiedStore.ts: добавлена инициализация единого IndexedDB root-документа до монтирования React; предыдущий localStorage root и десять legacy-ключей мигрируют в IndexedDB и удаляются только после успешной записи. Синхронные потребители работают с in-memory cache, изменения ставятся в последовательную очередь durable-записи; добавлен flushMangaAiUnifiedStore() для критических операций.
- russianMangaDict.ts: пользовательский словарь сохраняется в общий slot manga-ai-custom-dictionary-v1, включая до 350 000 слов. Старая IndexedDB и legacy server GET читаются только для первой миграции; legacy IDB запись очищается после успешного flush. Запись в отдельный серверный endpoint прекращена.
- mangaAiAnnotationPack.ts: общий импорт/экспорт включает словарь; импорт ожидает подтверждения записи IndexedDB и откатывает общий store при неудаче training projection. Добавлен экспорт общего пакета без training images.
- DictionaryAndWindowsModal.tsx: отдельные TXT/JSON экспорты заменены на общий Manga-AI-annotations.json; этот же пакет теперь можно импортировать непосредственно из вкладки словаря. Старые TXT/JSON файлы принимаются только как входной формат совместимости.
- server.ts: POST /api/dictionary отключён (HTTP 410), GET оставлен только для legacy migration.
- Добавлен round-trip тест с 350 000 словами.
- Версия 1.16.7 → 1.16.8.

CI status before these changes: run #339 (AI tests) and #742 (Windows installer) failed before any job steps were created; steps=null, no logs and no artifacts. Это не результат выполнения тестов исходников. Новый commit должен запустить workflows заново; сборка не считается успешной до появления фактических test/build steps и release assets.

## 2026-12-23 — v1.16.7: аудит выявил отдельное хранилище словаря

После унификации AI annotation/agent/OCR data дополнительно проверен `src/utils/russianMangaDict.ts`. Пользовательский русский словарь остаётся в IndexedDB `mangareader_dictionary_db_v1` и legacy server `custom-dictionary.txt`, а в общий пакет `sharedData` пока не входит. Лимит словаря — до 350 000, поэтому переносить его в текущий localStorage JSON без проверки квоты нельзя.

Вывод: основная AI-разметка, OCR corrections, memory/chat/agent state и обучение переведены на canonical store/package, но требование «все пользовательские данные Manga в одном хранилище» ещё не завершено. Следующий этап — единый IndexedDB/file-backed backend для всех данных, миграция custom dictionary и удаление его отдельной активной записи после подтверждения успешного переноса. Сохранить IDB и server copy до успешной миграции.

Версия 1.16.6 → 1.16.7. CI и Windows сборка всё ещё не подтверждены: jobs не выполняют steps и не предоставляют runner logs.

## 2026-12-23 — v1.16.6: OCR больше не пишет в отдельный серверный store

- `persistCorrectionsToServer` теперь сохраняет только через `mangaAiUnifiedStore`; POST `/api/corrections` возвращает HTTP 410 и больше не создаёт пользовательскую копию OCR базы на сервере.
- GET `/api/corrections` сохранён только как read-only источник миграции старых профилей; `public/ocr-corrections.json` — seed. Данные с legacy endpoint объединяются в canonical store.
- `DictionaryAndWindowsModal.tsx`: экспорт окон теперь подписан как общий пакет; импорт общего пакета проходит через тот же `importMangaAiAnnotationPack`, включая training projection. Старый window-catalog JSON остаётся только для совместимости.
- Версия 1.16.5 → 1.16.6.

## 2026-12-23 — v1.16.5: Colab и документация используют единый пакет

- `training/import_human_annotations.py` и `training/MangaSegNet_Colab.ipynb` обновлены на точное имя `Manga-AI-annotations.json`.
- Colab инструкции говорят загрузить один общий пакет, а не набор датированных отдельных файлов.
- `README.md` описывает canonical store и единый пакет; встроенный `public/ocr-corrections.json` обозначен seed-данными.
- Версия 1.16.4 → 1.16.5.

## 2026-12-23 — v1.16.4: транзакционный импорт датасета

- `server.ts`: обучающие изображения и manifest теперь собираются в staging directory под `MANGA_AI_TRAINING_ROOT`. В режиме merge старый датасет копируется в staging; в replace создаётся новый набор. Python importer и валидатор работают только со staging. Активная папка заменяется только после успешной проверки; при ошибке commit/summary прежняя папка восстанавливается из backup.
- `mangaAiUnifiedStore.ts`: повторный импорт OCR textRules объединяется по исходному слову, заметки агента — по нормализованному тексту; undo snapshots — по series/page при отсутствии ID.
- `tests/manga-ai-unified-store.test.ts`: проверяется дедупликация заметок с разными ID, но одинаковым текстом.
- Версия 1.16.3 → 1.16.4.

CI после этих изменений ещё не подтвердил выполнение шагов: последние GitHub jobs снова завершались/ожидали с пустым списком steps и без runner logs. Нужен новый успешный запуск, затем проверка npm run lint, AI/OCR tests, Python importer tests и Windows installer.

## 2026-12-23 — v1.16.3: единый источник данных Manga AI

Репозиторий: `annot90-ship-it/Manga`, ветка `main`.

Реализован первый полный проход унификации внутренних данных:
- Новый `src/utils/mangaAiUnifiedStore.ts`: единый localStorage-документ `manga-ai-unified-data-v1`; чтение/запись слотов, batch-обновление и миграция десяти прежних ключей. Удаление legacy ключей происходит только после успешного сохранения общего документа.
- `mangaAiMemoryStore.ts`, `mangaAiActionLog.ts`, `ocrCorrectionsStore.ts`: все эти подсистемы используют единый store, а не собственные ключи.
- `BubbleTrainingWorkspace.tsx` и `MangaAIWorkspace.tsx`: сохранение аннотаций, памяти, чата, настроек и истории OCR перенаправлено в общий store.
- Новый `mangaAiAnnotationPack.ts`: единый экспортёр/импортёр `Manga-AI-annotations.json`. Пакет содержит `images[]`, `annotations[]` и один `sharedData` со всеми слотами общего хранилища; внутренние данные не дублируются отдельными полями.
- Обе основные точки экспорта и импорта используют общий обработчик. Импорт данных сохраняется одной batch-записью; если серверная обучающая проекция не импортировалась, прежнее локальное хранилище восстанавливается.
- OCR и каталог окон направлены на общий пакет; экспорт агента доступен и когда обучающих аннотаций пока нет.
- Добавлены `tests/manga-ai-unified-store.test.ts` с проверками миграции, единого физического ключа, batch-записи, общего пакета, повторного импорта без дублей и отката.

Ограничения, требующие проверки:
- Тесты и TypeScript ещё не выполнены на CI после последнего commit. Не заявлять отсутствие ошибок до успешного workflow.
- `manifest.jsonl` и изображения в training/dataset остаются генерируемой проекцией для Python обучения. Их нужно дополнительно сверить с canonical store после импорта и повторной генерации; не редактировать как независимые данные.
- Проверить Electron и обычный браузер: миграция, квота localStorage, импорт/экспорт полного пакета, сохранение всех десяти legacy ключей.

Версия: 1.16.3. Предыдущие данные не удалять вручную. Если общий документ не помещается в localStorage, миграция оставляет старые ключи на месте и возвращает ошибку сохранения; следующий этап должен проверить реальные объёмы данных и при необходимости перевести тот же единый API на устойчивое файловое/IndexedDB-хранилище, не вводя параллельные источники.

## 2026-12-23 — v1.16.2: исправление экспорта и аудит единого хранилища

Репозиторий: `annot90-ship-it/Manga`, ветка `main`. Исправления внесены после проверки HEAD v1.16.1.

Изменения:
- `src/components/MangaAIWorkspace.tsx`: сохранены `imageWidth` и `imageHeight` до `bitmap.close()`; canvas и exported image metadata используют сохранённые размеры. Это устраняет чтение размеров закрытого ImageBitmap и риск нулевых размеров/координат.
- `src/components/MangaAIWorkspace.tsx` и `src/components/BubbleTrainingWorkspace.tsx`: оба экспорта сохраняют файл под единым точным именем `Manga-AI-annotations.json`.
- `package.json`: версия 1.16.1 → 1.16.2.

Важное ограничение аудита: live persistence ещё распределено по существующим ключам localStorage (ручные аннотации, OCR corrections, structured memory, чат/память агента и action log), а training importer материализует обучающую проекцию в серверные `manifest.jsonl` и файлы изображений. Общий пакет объединяет эти данные при экспорте, но это не доказывает, что все подсистемы уже используют одно физическое хранилище. Поэтому три обязательных правила пользователя пока нельзя отмечать как полностью выполненные. Следующий этап — сделать единый canonical store/API и перевести все read/write/import/export пути программы, существующего агента и Manga AI на него с миграцией прежних данных без потерь; manifest/images должны стать производной training projection, а не вторым независимым источником.

Сборка и тесты для v1.16.2 ещё не подтверждены. Не выдавать версию как готовую к пользовательскому тестированию до успешных AI tests, TypeScript и Windows installer workflow, а также проверки EXE/ZIP.

## 2026-12-23 — исправления общего пакета Manga AI / v1.16.1

Репозиторий: `annot90-ship-it/Manga`, ветка `main`. Базовый HEAD: `2a9b3470892b12063596f91da824db3067d71565`.

Исправлены два подтверждённых дефекта обмена данными:
- `src/components/BubbleTrainingWorkspace.tsx`: импорт сначала разбирает JSON и проверяет наличие массивов. Обучающий endpoint вызывается только если присутствуют и исходные изображения, и аннотации. Agent-only пакет с пустыми массивами теперь продолжает локальное восстановление памяти/чата/настроек; пакет с одним непустым массивом отклоняется как неполный. Локальные данные не блокируются серверным валидатором, когда обучающих данных в пакете нет.
- `src/components/MangaAIWorkspace.tsx`: неизвестный MIME исходной страницы больше не маркируется как PNG без перекодирования. Изображение реально перерисовывается в PNG перед data URL; лимит 60 МБ проверяется по подготовленному размеру.

Обновлены `package.json` (1.16.0 → 1.16.1), `CHANGELOG.md`, `AI_PROGRESS_LOG.md`, `AI_HANDOFF_PROMPT.md`.

Проверка CI до этого изменения: run #674 (Windows) и AI Tests run #271 завершились с failure до выполнения шагов; GitHub вернул jobs без runner и без steps. Это инфраструктурный симптом, не доказанная ошибка TypeScript. Новый commit должен автоматически создать свежие прогоны. Не считать сборку готовой, пока AI Tests и Windows Installer не завершатся успешно, а Release не будет содержать EXE и ZIP.

## 2026-12-22 — Исправлена публикация Windows installer v1.13.0

Пользователь не мог скачать v1.13.0: workflow run #639 собрал Windows NSIS installer и ZIP, но шаги публикации были пропущены из-за условия, допускавшего только Git tag `v*`. Run #643 для документального HEAD был ещё queued/pending и не имел artifacts.

Изменён только `.github/workflows/build.yml`: убраны tag-only условия у трёх последующих шагов — GitHub Release upload, Actions Summary download links и Actions ZIP artifact upload. Так как workflow уже запускается только на main/master, tags v* или вручную, все эти события теперь завершают публикацию. Для push в main workflow создаёт релиз/tag из версии package.json (v1.13.0).

Workflow commit: `3b8b0635ee0a7f2506453c99184d09445f15337c`. Версия приложения осталась 1.13.0; package.json, production source, UI, OCR, TTS, AI logic и тесты не менялись. Следующий обязательный шаг: дождаться нового Windows run на финальном HEAD, проверить success всех build/test steps и наличие EXE + ZIP в Release. До этого не давать ссылку как подтверждённую сборку.


## 2026-12-22 — Документационное дополнение к C51 / план полного жизненного цикла Manga AI

Пользователь проверил план следующего этапа и поручил заранее закрепить его в двух основных промптах и информационной истории репозитория. Разрешение ограничено документацией: **программный код и сама программа в этом шаге не менялись**.

Обновлены:
- MANGA_AI_MASTER_PROMPT.md — добавлено обязательное целевое техническое задание для следующего обновления: snapshots и версии датасетов, происхождение и подтверждение примеров, резервные копии/восстановление, безопасное повторное обучение без catastrophic forgetting, champion/candidate, held-out и регрессионная оценка, откат, отдельный model registry/repository, SHA-256 и метаданные публикации, совместимость и безопасное ручное обновление модели в Manga.
- AI_HANDOFF_PROMPT.md — добавлен актуальный handoff с тем же планом, порядком реализации после пользовательской проверки v1.13.0, текущими ограничениями и жёстким списком разрешённых к изменению документов.
- AI_PROGRESS_LOG.md — зафиксирован данный документационный этап и границы работ.
- CHANGELOG.md — добавлена запись о документационном дополнении без изменения версии приложения.

Основные проектные правила, закреплённые в документах:
- Локальные пользовательские данные и подтверждённая разметка остаются первоисточником; автоматическая публикация пользовательских данных запрещена.
- Версии приложения, датасета, запуска обучения и модели ведутся раздельно.
- Новая модель сначала обучается как candidate; текущая champion остаётся рабочей до прохождения сравнительных проверок.
- Обучение только на новых примерах без replay/контроля забывания не считать безопасным дообучением.
- Не активировать и не публиковать модель только по факту успешного завершения обучения; требуются метрики, регрессионные проверки, parity и проверка совместимости.
- Загрузка модели в Manga — по явной команде, с проверкой SHA-256/контракта, атомарной установкой и сохранением предыдущей версии; чтение и озвучка не должны прерываться фоновыми загрузками.
- Слабый CPU и офлайн-режим остаются обязательными требованиями.

Порядок будущей реализации:
1. Пользователь проверяет v1.13.0 и накапливает подтверждённые данные из независимых серий.
2. Проверяется первый фактический цикл обучения в Colab, held-out evaluation, ONNX parity, импорт и тест на новых страницах.
3. Реализуются snapshots и резервное копирование.
4. Реализуются champion/candidate, безопасное повторное обучение, сравнение и rollback.
5. Создаётся отдельный репозиторий опубликованных проверенных моделей.
6. Реализуется безопасное получение/обновление моделей и проверяется полный офлайн-сценарий.

Ограничения на момент записи не изменились: в v1.13.0 нет подтверждённых обученных весов .onnx и размеченного датасета с минимум тремя независимыми split_group. Четыре исходные страницы «Некромант» — исходные изображения, не ground truth.

Граница этого шага:
- Изменены только два промпта и два информационных документа.
- package.json не изменялся; версия приложения остаётся 1.13.0.
- Не менялись исходники, UI, архитектура, OCR, TTS, тесты, CI/workflows, Colab notebook, веса и сборки.
- Это фиксация требований и плана, а не заявление о реализации перечисленных функций.

---

## 2026-12-22 — C51 / Google Colab блокнот, объединение пакетов разметки и метрики IoU / v1.13.0

Реализован следующий практический этап для обучения офлайн-модели без требований к мощному ПК:
- `training/MangaSegNet_Colab.ipynb`: создан готовый русский блокнот `nbformat v4.5` для бесплатного GPU-обучения `MangaSegNet-v1` (установка зависимостей, клонирование репозитория, загрузка и объединение нескольких `.json` пакетов разметки, проверка `split_group >= 3` на Python + через `node` при наличии, обучение `--mode segmentation --augment`, вывод held-out IoU, экспорт ONNX с parity и скачивание `manga-ai-seg-model.onnx`).
- `server.ts`: добавлен `GET /api/manga-ai/training/colab-notebook`; в `POST /api/manga-ai/training/import-pack` добавлен режим `X-Import-Mode: merge | replace` (по умолчанию `merge` — слияние строк по `sample_id` в `manifest.jsonl` атомарно через `.tmp` + `rename`, чтобы поочерёдная загрузка разных манг не затирала предыдущие группы).
- `src/components/BubbleTrainingWorkspace.tsx`: добавлены кнопка скачивания блокнота Colab, 4-шаговая шкала готовности (разметка `≥ 3` групп → чекпоинт → экспорт/parity → офлайн `.onnx`), переключатель «Объединить с текущим» / «Заменить датасет», чипы распределения классов (`dataset.classCounts`) и блок held-out IoU метрик из `segmentation-report.json`.
- `scripts/prefetch-models.mjs`: добавлена информационная проверка необязательного `public/models/visual-model.onnx` (размер + SHA-256).
- `.github/workflows/build.yml`: добавлен `training/export_onnx_and_check_parity.py` в `py_compile`.
- `tests/manga-ai-colab-notebook.test.mjs`: добавлены 3 теста (nbformat v4 + ссылки + отсутствие секретов, синтаксис Python-ячеек с пропуском `\`-переносов shell-команд, проверка `prefetch-models.mjs`); подключены в `npm run test:ai-dataset`.
- `package.json`: версия `1.12.0` → `1.13.0`. Silero v5 RU TTS не затрагивался.

Верификация:
- `compile_applet` PASS, `lint_applet` (`tsc --noEmit`) PASS.
- `npm run test:ocr` PASS, `npm run test:ai-dataset` 10/10 PASS (в т.ч. 3 новых теста), `npm run test:ai-agent` 35/35 PASS.
- `python3 -m py_compile` (`train_shared_model.py`, `export_onnx_and_check_parity.py`, `import_human_annotations.py`, `test_manga_ai_onnx_export_contract.py`, `test_manga_ai_importer.py`): `PY_COMPILE_OK`.
- Живые HTTP-проверки после `restart_dev_server`: `GET /api/manga-ai/training/colab-notebook` HTTP 200, `GET /api/manga-ai/training/status` HTTP 200, `POST /api/manga-ai/training/import-pack` (`X-Import-Mode: merge`, пустые массивы) HTTP 400.

Ограничения: обученных весов `.onnx` и размеченного корпуса `split_group >= 3` пока нет. Прогон теста notebook syntax первоначально упал из-за многострочной shell-команды `!python3 ... \` — парсер в тесте исправлен, повторный прогон 10/10 PASS. Следующий шаг (C52): ручная разметка ≥ 3 разных манг, обучение в `MangaSegNet_Colab.ipynb`, проверка held-out IoU и офлайн-импорт готового `.onnx`.

---

## 2026-12-22 — C50 / импорт пакета разметки, контроль split_group и экспорт ONNX из UI / v1.12.0

Перед началом шага пользователь сообщил, что выгрузил C49 / `v1.11.0` на GitHub и обе сборки прошли успешно (SHA коммита и ID прогонов не передавались, в журнале не выдумываются).

Выполнен сквозной конвейер без ручных команд в терминале (`пакет разметки → manifest.jsonl → обучение → экспорт .onnx → читалка`):
- `server.ts`:
  - Добавлены `runProcessCapture()`, `readJsonIfExists()`, `inspectDatasetSummary()`.
  - `GET /api/manga-ai/training/status` расширен сводкой `dataset` (`rowCount`, `confirmedCount`, `pagesCount`, `splitGroupCount`, `splitGroups`, `minimumSplitGroups: 3`, `classCounts`, `readyForTraining`) и чтением `segmentation-report.json`, `training-report.json`, `visual-model.parity.json`.
  - Добавлен `POST /api/manga-ai/training/import-pack` (`express.raw` до 150 МБ через `application/octet-stream` + поддержка JSON-объекта): строгий запуск `training/import_human_annotations.py` (Pillow + точные размеры) и `scripts/validate-manga-ai-dataset.mjs` (код `3` для `< 3` групп трактуется как предупреждение), очистка temp-каталога в `finally`. При отсутствии `Pillow` возвращает понятную ошибку про `pip install pillow`.
  - Добавлен `POST /api/manga-ai/training/export-onnx`: запускает `training/export_onnx_and_check_parity.py`, читает `.parity.json`, для `segmentation` атомарно устанавливает `visual-model.onnx`, `visual-model.meta.json` (SHA-256, `inputSize`, `source: 'exported'`) и `visual-model.parity.json` в `VISUAL_MODELS_DIR`.
- `src/components/BubbleTrainingWorkspace.tsx`:
  - В `exportManualAnnotations` добавлен clamp пиксельных координат в `[0, width] × [0, height]` и предупреждение, если экспортировано `< 3` независимых `split_group`.
  - В разделе «Обучение → Обучение ИИ» добавлены кнопки «Импортировать пакет разметки (.json)» и «Экспортировать чекпоинт в .onnx», живой индикатор готовности датасета (`N/3` групп + список групп), блокировка старта обучения при `readyForTraining === false`, показ `ONNX parity` и сброс сессии ONNX после экспорта.
- `training/README.md`: добавлена краткая русская инструкция C50 (UI-импорт, обучение `MangaSegNet-v1 --mode segmentation --augment` локально или в Google Colab, экспорт и офлайн-импорт `.onnx`).
- `package.json`: версия `1.11.0` → `1.12.0`. Silero v5 RU TTS не затрагивался.

Верификация:
- `compile_applet` PASS, `lint_applet` (`tsc --noEmit`) PASS.
- `npm run test:ocr` PASS, `npm run test:ai-dataset` 7/7 PASS, `npm run test:ai-agent` 35/35 PASS.
- `python3 -m py_compile` (включая `import_human_annotations.py` и `test_manga_ai_importer.py`): `PY_COMPILE_OK`.
- Живые проверки API после `restart_dev_server`: `GET /api/manga-ai/training/status` 200, `POST /api/manga-ai/training/import-pack` (невалидный JSON → 400, пустые массивы → 400, валидная структура без Pillow → 500 с сообщением `pip install pillow`), `POST /api/manga-ai/training/export-onnx` (нет чекпоинта → 400), `GET /api/visual-model/status` 200, `GET /api/models/status` 200.

Ограничения: обученных весов `.onnx` и подтверждённого корпуса с `split_group >= 3` пока нет; `Pillow`, `torch`, `onnx`, `onnxruntime` отсутствуют в лёгком Web-контейнере. Следующий шаг (C51): прогнать CI на `v1.12.0`, собрать разметку минимум из 3 разных манг, обучить `MangaSegNet-v1 --augment`, экспортировать и импортировать `.onnx` в читалку.

---

## 2026-12-22 — C49 / реализация офлайн ONNX-сегментации, аугментаций и импорта модели / v1.11.0

Выполнена сквозная реализация плана C48 (все 4 этапа):
- `training/train_shared_model.py`: добавлены `SEG_CLASSES`, `augment_sample_crop`, `augment_page_and_mask` (зеркало H/V, повороты 90°/180°/270° и ±15°, масштаб, умеренное растяжение/сжатие, яркость/контраст/резкость/шум — только на `train`), `PageTileSegDataset` (перекрывающиеся тайлы 25%, без искажения пропорций), компактная U-Net модель `MangaSegNet-v1` и режим `--mode segmentation` / `--augment`.
- `training/export_onnx_and_check_parity.py`: добавлен экспорт `MangaSegNet-v1` в ONNX opset 17 с проверкой `onnx.checker` и CPU-parity `.parity.json` (при сохранении `MangaNet-shared-v1`).
- `tests/test_manga_ai_onnx_export_contract.py`: добавлены тесты `ExportSegOutputs` и аугментаций.
- `server.ts` + `package.json`: добавлены `/api/visual-model/status`, `/api/visual-model/file`, `POST /api/visual-model/import` (проверка `.onnx`, ≤80 МБ, protobuf header `0x08`, SHA-256, атомарная запись), `DELETE /api/visual-model`; расширен `/api/models/status`; `/api/manga-ai/training/start` принимает `mode` и `augment`; версия `1.10.44` → `1.11.0`.
- `src/utils/visualModelInference.ts`: 100% офлайн инференс через `onnxruntime-web` (`/ort/`, без CDN) с тайлами, softmax, connected components и фильтрацией `ignore_region`.
- `src/types/manga.ts`, `src/utils/appSettings.ts`: добавлены `detectionEngine` и `showVisualModelOverlay`.
- `src/components/ReaderWorkspace.tsx`: интеграция ONNX-сегментации перед Tesseract, оверлей найденных областей, честный fallback на классический OCR если `.onnx` ещё не загружен. Silero v5 RU не менялся.
- `src/components/BubbleTrainingWorkspace.tsx`: карточки «Офлайн-готовность программы», «Визуальная ONNX-модель» (импорт с диска, удаление, проверка на текущей странице) и выбор режима обучения с аугментациями.

Верификация: `compile_applet` PASS, `lint_applet` (`tsc --noEmit`) PASS, `npm run test:ocr` PASS, `npm run test:ai-dataset` 7/7 PASS, `npm run test:ai-agent` 35/35 PASS, `python3 -m py_compile` PASS. Python ML-тесты (`torch`/`onnx`/`onnxruntime`) не запускались (пакеты не установлены в Web-контейнере) — требуют прогона в CI. Обученных весов `.onnx` и корпуса с `split_group >= 3` пока нет.

---

## 2026-12-22 — C48 / фиксация требований: 100% офлайн-сегментация с аугментациями / v1.10.44

По запросу пользователя перед началом разработки обновлены `MANGA_AI_MASTER_PROMPT.md` (раздел 15), `AI_HANDOFF_PROMPT.md` и этот журнал. Версия `package.json` не повышалась, так как изменения в данном шаге документационные (плюс ранее внесённые точечные правки совместимости запуска).

### 1. Что проверено и исправлено для стабильной работы
- `server.ts`: добавлено расширение `.ts` к импорту `./src/utils/mangaAiAgentTools.ts` (для Node 22 ESM).
- `server.ts`: исправлен продакшн fallback-маршрут Express 4 с `'/{*splat}'` на `'*'` (установлен Express `4.22.3`).
- `.env.example`: задокументированы `PORT`, `MANGAREADER_MANGA_AI_MODEL_PATH`, `MANGAREADER_PYTHON_PATH`.
- Подтверждён фактический аудит:
  - Встроено локально: `public/tessdata/rus.traineddata.gz` (2.6 МБ), `public/tesseract-core/`, `public/ort/`, `.silero-models/ngrams.json` (2.3 МБ), `.silero-models/exceptions.json` (623 КБ).
  - Не встроено на диске (скачиваются по запросу / упаковываются в релиз): `acoustic_v5_ru.onnx`, `vocoder_v5_ru.onnx`, `ngram_core.onnx` (~93 МБ) и `qwen2.5-0.5b-instruct-q4_0.gguf` (~429 МБ).
  - В `src/utils/mangaAiAgentTools.ts` зарегистрировано 19 инструментов агента (11 чтения + 8 `propose_*` с подтверждением).
  - В `training/train_shared_model.py` сейчас нет аугментаций и полностраничной сегментации; обученных весов `.onnx`/`.pt` и подтверждённого корпуса с `split_group >= 3` нет (в `public/training-sources/necromant/` только 4 неразмеченные страницы одной главы).
- Проверенные результаты запуска: `compile_applet`, `lint_applet` (`tsc --noEmit`), `node --check server.ts`, HTTP 200 на `/`, `/api/models/status`, `/api/manga-ai/status`, `/api/corrections`.

### 2. Что согласовано реализовать (цель и метод)
- **Цель:** одна компактная 100% офлайн визуальная нейросеть (`.onnx`), которая понимает изменённые формы облачков (растяжение, уменьшение, зеркало, поворот), отделяет реальный текст (облачка + текст рассказчика на картинках) от фона/эффектов (`ignore_region`), находит лица (`face`) и убирает конфликты между спорящими фильтрами. Без обращений в интернет при обычной работе.
- **План реализации (по порядку):**
  1. Доработать `training/train_shared_model.py` и `training/export_onnx_and_check_parity.py`: добавить аугментации только на `train` (зеркало H/V, повороты, масштаб, растяжение/сжатие, яркость/контраст/шум) и полностраничную/тайловую сегментацию всех 9 классов `KINDS` без искажения пропорций.
  2. Добавить офлайн-импорт/хранение локального файла `.onnx` с диска в `server.ts` и `BubbleTrainingWorkspace.tsx`, а также индикатор офлайн-готовности всех локальных файлов (Tesseract, ORT, 5 файлов Silero, `.onnx` визуальной модели).
  3. Реализовать `src/utils/visualModelInference.ts` на уже встроенном `onnxruntime-web` (`/ort/`) без CDN и подключить его в `ReaderWorkspace.tsx` и `BubbleTrainingWorkspace.tsx` с переключателем *классический OCR* / *офлайн ONNX-сегментация*, визуальной подсветкой найденных областей и подачей в Tesseract только текстовых масок (игнорируя `ignore_region`). Существующий Silero v5 RU TTS сохранить без изменений.
  4. Прогнать тесты, сборку и зафиксировать точные результаты и ограничения (вес модели не считается обученным до реального обучения на `split_group >= 3`).

---

## 2026-12-22 — C47 / управление локальным обучением / v1.10.44

Добавлена панель «Модель ИИ» внутри существующего BubbleTrainingWorkspace. UI опрашивает API status, запускает и останавливает training/train_shared_model.py, показывает stdout/stderr и наличие manifest/checkpoint. Сервер ограничивает epochs 1..100, batch size 1..4 и image size 128/192/256; dataset/output размещаются под MANGA_AI_DIR/training. Запуск только по явному действию пользователя. PyTorch не включён в установщик из-за размера и нагрузки на слабый ПК. Для старта нужен импортированный подтверждённый annotation pack в папке dataset. Полностраничный детектор, runtime inference и импорт pack непосредственно из UI ещё не реализованы; checkpoint не считается production-ready.

## 2026-12-22 — C46 / ONNX contract test NameError fix / v1.10.43

C45 AI Tests run 51138680760 завершился failure: TypeScript, OCR, 35 agent/archive tests и 12 dataset tests прошли; Python ONNX contract suite упал в `test_export_wrapper_returns_stable_named_output_shapes` из-за NameError: тест импортировал `KINDS as EXPORT_KINDS`, но проверял `len(KINDS)`. Исправлена одна строка на `len(EXPORT_KINDS)`. Production code/trainer/ONNX export logic не менялись. Version 1.10.42 → 1.10.43. Следующий шаг: проверить AI Tests и Windows Installer на C46 HEAD; после зелёного CI продолжить реальную интеграцию обучения и inference UI. Checkpoint и full-page inference по-прежнему отсутствуют; не заявлять обученную модель.

## 2026-12-22 — C45 / тесты новых visual classes и архива / v1.10.42

Аудит после C43/C44 выявил устаревшую фикстуру в `test_manga_ai_onnx_export_contract.py`: она ожидала 7 классов, хотя общий `KINDS` теперь содержит 9. Размер головы проверяется относительно `len(KINDS)`. Добавлены archive test для `text_glyphs`/`ignore_region` и dataset-validator test, подтверждающий, что пустая транскрипция ignore-region является trainable visual label. Version 1.10.41 → 1.10.42.

Следующий шаг: проверить актуальные AI Tests/Windows Installer workflow; C43 Windows run был отменён новым push, C43 AI Tests ещё выполнялся при последней проверке. Проверить C45 test results; не выпускать installer до зелёного CI. Production OCR/TTS не менялись, trained checkpoint/full-page inference отсутствуют.

## 2026-12-22 — C44 / визуальная память подключена к Manga AI chat / v1.10.41

Исправлена совместимость архива `.mangaai` с новыми классами C43: валидатор теперь принимает `text_glyphs` и `ignore_region`, иначе архив с новыми ручными метками отклонялся бы при импорте. В контекст локального диалогового агента передаются ограниченные последние 100 ручных annotations; добавлен read-only tool `get_visual_training_annotations`, который возвращает только области активной страницы, агрегированные количества классов и person ID. Добавлены описание/JSON schema инструмента и тест на фильтрацию по pageId и выдачу face/ignore labels. Изменение не запускает OCR, не редактирует labels и не утверждает, что визуальная сеть обучена. Версия 1.10.40 → 1.10.41.

Следующий шаг: дождаться C43 AI Tests и Windows Installer; если C43 tests passed, проверить C44 CI. Продолжить сквозную интеграцию модели/обучения, не менять production OCR/TTS до проверенного checkpoint и inference parity.

## 2026-12-22 — C43 / дополнительные типы визуальной разметки / v1.10.40

В существующую вкладку «Обучение» добавлены типы `text_glyphs` (контур текста отдельно от границы облачка) и `ignore_region` (участки, которые не нужно воспринимать как текст/объект). Типы `face` и `ignore_region` допускают пустую транскрипцию; для `face` остаётся доступна привязка подтверждённого person ID. Обновлены schema, importer, dataset validator и multi-task trainer, чтобы новые метки не терялись между UI и JSONL.

Это только сбор и подготовка подтверждённых пользователем visual labels. Нейросеть не обучалась автоматически, checkpoint/ONNX и full-page inference не появились. Существующие OCR/TTS/Reader flows не менялись. Требуется прогнать AI Tests и Windows Installer workflow на v1.10.40; проверить тесты импорта face/ignore/text_glyphs, dataset validation и trainer kind contract. Не объявлять визуальное распознавание готовым до появления подтверждённого корпуса, реального checkpoint, held-out metrics и application inference.

## 2026-12-22 — C42 / Qwen smoke-test syntax correction / v1.10.39

C41 CI failed at TypeScript parse and Windows Node smoke test: the C41 edit removed nested context/model disposal but accidentally left the inner try block without catch/finally. C42 removes that redundant inner try and its matching closing brace; the outer try/finally remains and calls llama.dispose() once. C41 also installed Pillow in Windows workflow; that fix remains. Version 1.10.38 → 1.10.39. No production app logic, model architecture, OCR/TTS or annotation semantics changed. Next: run both workflows and verify installer artifact only after green checks.

## 2026-12-22 — C41 / Windows dataset dependency and Qwen cleanup / v1.10.38

C40 Windows run 51127299429 failed in step "Test Manga AI dataset tooling": the importer test module could not import Pillow (`ModuleNotFoundError: No module named 'PIL'`). AI Tests workflow already installs Pillow, but Windows build workflow did not. Added an explicit `python -m pip install pillow` step before Windows dataset tooling; this matches the new C40 importer runtime dependency. Windows smoke test itself passed its Qwen tool-routing checks in C40, but the earlier C38 run had returned exit code 1 after printing success. Simplified cleanup to dispose only the root `llama` object; node-llama-cpp documents root disposal as cascading to its dependent models and contexts, avoiding redundant nested disposal calls.

Version 1.10.37 → 1.10.38. No app logic, model architecture, OCR/TTS, annotation semantics or production inference changed. Next: validate C41 AI Tests and Windows Installer; only accept a completed installer artifact after the Windows workflow reaches success. Continue annotation dataset and inference contract audit; no trained visual checkpoint exists and no approved 3+ independent split_group corpus is available.

## 2026-12-22 — C40 / annotation image integrity gate / v1.10.37

Static audit of the annotation import boundary found that the importer checked embedded image MIME/signature and file existence but did not decode/verify the image or compare actual pixel dimensions with the dimensions declared by the annotation pack. Because polygons are normalized using declared dimensions and later multiplied by actual dimensions in the trainer, a mismatched pack silently shifts/scales every training polygon. A signature-only truncated image could also pass import and fail later in training. Added Pillow image verification during import and a strict actual-vs-declared width/height check. Updated importer test fixtures to use valid PNGs; added regression tests for mismatched dimensions and corrupt image files. No changes to annotation meaning, model architecture, training split, production OCR/TTS or app inference.

Version 1.10.36 → 1.10.37. Next: verify C39 CI result and then C40 AI/Windows workflows. Continue review of annotation import boundary and future visual inference geometry. Do not train until there are confirmed labels across at least three independent groups; no visual checkpoint is available.

## 2026-12-22 — C39 / complete ONNX package import contract / v1.10.36

C38 AI Tests run 51125872564 completed with `success`: TypeScript, OCR tests, Python dependency setup, AI dataset/agent tests and Python training/export contract tests all passed. Windows Installer run 51125872869 was still in progress at the time of this stage; its installer/artifact is not assumed successful.

A further static audit found C38 fixed the module-level `MangaNet` import fallback but left a second local `from train_shared_model import CHARS, KINDS` inside exporter `main()`. That local import still fails when the exporter is executed as a package from repository root. Moved the shared `CHARS`/`KINDS` imports into the same direct-script/package fallback as `MangaNet`; region-kind checkpoint validation now compares against imported shared `KINDS`, eliminating a duplicated literal contract. Added a regression test that imports the exporter package and asserts its alphabet and kind labels exactly match the trainer. Also corrected the stale README description of mask IoU to state that sigmoid probabilities are thresholded at 0.5, not raw logits. Version 1.10.35 → 1.10.36. Production OCR/TTS, model architecture, dataset and application inference path unchanged.

Next: verify AI and Windows workflows on v1.10.36; inspect the Windows installer and release artifacts only after run completion. Continue audit of future inference preprocessing/postprocessing requirements. No approved human-confirmed dataset with at least three independent split_group values and no trained visual checkpoint exist; do not start training with source-only pages or connect the baseline to production OCR.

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
 

## 2026-12-22 — Этап C0: первый локальный диалоговый слой Manga AI

- Добавлен раздел приложения «Manga AI · Помощник» и отдельный чат.
- Подключён реальный GGUF inference runtime `node-llama-cpp` 3.22.4 в Node/Electron main process.
- Выбрана стартовая текстовая модель Qwen2.5-0.5B-Instruct Q4_0 (около 429 МБ, Apache-2.0). Источник и контрольная сумма описаны в `MANGA_AI_MODEL_CARD.md`.
- Установка модели запускается только явным нажатием пользователя; загрузка потоковая, SHA-256 проверяется до переименования файла. Модель хранится в пользовательской папке данных приложения, не в Git.
- Инференс принудительно CPU-only, максимум 2 потока, контекст 2048 токенов. Модель загружается по первому запросу и может быть выгружена из RAM.
- Добавлена локальная память, история диалога, ручное сохранение ответов в память, импорт/экспорт `.mangaai` v1. Импорт объединяет записи.
- Архив памяти переносит текстовый контекст и историю, но не меняет веса модели и не является training dataset.
- ВАЖНО: Qwen2.5-0.5B — только стартовая языковая модель для диалога. Это не собственная визуальная Manga OCR/face/speaker модель. Визуальная модель по-прежнему не имеет обученных весов и не должна считаться готовой.
- Production OCR и TTS не переключались и не менялись.
- Версия приложения остаётся 1.8.0; сборка/типизация/работа native runtime ещё не подтверждены CI.

Следующий шаг: дождаться Windows CI; исправить только конкретные build/type errors. Затем получить реальную сборку, установить модель кнопкой в приложении и проверить первый русский диалог на слабом CPU, RAM и выгрузку модели. После этого развивать долговременную память/подтверждённые знания и отдельную визуальную модель.


### Уточнение C0.1 — модель включена в Windows installer

- Qwen2.5-0.5B-Instruct Q4_0 добавлена в `scripts/prefetch-models.mjs`: при сборке CI скачивает файл и проверяет SHA-256.
- `package.json` включает `.manga-ai-model` в `extraResources`.
- `electron/main.cjs` перед запуском локального сервера указывает путь на модель внутри установленных ресурсов. Поэтому в официальной Windows-сборке модель уже находится в программе; отдельная загрузка пользователем не требуется.
- В Git бинарный файл не коммитится. В dev/recovery окружении сохранён ручной установщик.
- Файл не копируется второй раз в userData, чтобы не занимать лишние ~429 МБ на диске.
- CI должен подтвердить, что prefetch/hash, native runtime и electron-builder работают совместно.


## Версия для следующего выпуска

- После интеграции локальной модели и UI версия приложения поднята с 1.8.0 до **1.8.1**.
- Сборка 1.8.1 ещё не подтверждена; версия не означает, что runtime уже прошёл проверку на Windows.


## 2026-12-22 — C0.2: исправление TypeScript и повторная сборка v1.8.2

- Проверен Windows Actions run `51053763192` для HEAD `d99f1aa550a50933c19996ad05c0dca680646659`: загрузка зависимостей и prefetch моделей прошли; сборка остановилась на `npm run lint`.
- Точная ошибка: `server.ts(105,88) TS2769`, строка `'error'` не приводилась к enum-типу `LlamaLogLevel` из `node-llama-cpp` 3.22.4.
- Исправление: динамический импорт теперь получает `LlamaLogLevel`; параметр передаётся как `LlamaLogLevel.error`. CPU-only, `maxThreads: 2`, `skipDownload: true` и остальная логика не менялись.
- Версия `package.json` повышена с 1.8.1 до 1.8.2.
- Предыдущий run: https://github.com/annot90-ship-it/Manga/actions/runs/51053763192 (failure на TypeScript; installer steps skipped).
- Новый HEAD и результат CI фиксируются после коммита документации. Пока новая сборка не завершена успешно, `.exe`/ZIP не объявляются готовыми.


## 2026-12-22 — Обязательное решение пользователя: не выдавать промежуточные сборки

Пользователь прямо разрешил полноценную работу в annot90-ship-it/Manga и потребовал не передавать промежуточные версии для тестирования. До завершения интеграции не выпускать пользователю отдельные тестовые сборки. Внутренние CI, автоматические тесты и диагностические проверки продолжать обязательно.

Требуемый результат: один интегрированный автономный Manga AI Agent с реальным доступом к функциям приложения, контекстом текущей манги/страницы, анализом OCR и геометрии, поиском/памятью персонажей и реплик, адресным редактированием, подтверждённым контуром обучения, структурированной переносимой памятью .mangaai, настройками с русским справочником и сохранением существующей TTS.

Фактический baseline:
- package.json version: 1.8.2.
- Qwen2.5-0.5B-Instruct Q4_0 — локальный текстовый LLM, но не визуальная модель и не автономный tool-using агент.
- src/components/MangaAIWorkspace.tsx хранит историю и заметки в localStorage; запрос передаёт history/memory в /api/manga-ai/chat.
- server.ts запускает llama.cpp inference; подтверждённый вызов инструментов приложения/agent loop пока не установлен.
- training/train_shared_model.py — shared visual multitask baseline; подтверждённого обученного checkpoint/ONNX и размеченного набора пока нет.
- Следовательно, Manga AI ещё не готова к пользовательскому комплексному тестированию и не должна называться полноценным автономным ИИ.

Следующий инженерный этап: построить реальный tool-using agent loop и связать его с существующим состоянием ReaderWorkspace/OCR/character-memory/correction flows. Перед реализацией исследовать фактические интерфейсы приложения и определить белый список инструментов; не создавать фиктивные инструменты. Далее интегрировать структурированную память и полноценный архив, затем завершить visual training/inference путь на подтверждённых данных. Пользовательскую итоговую сборку не выпускать, пока все критерии MASTER PROMPT не выполнены.

Изменения этого этапа — документация; package.json version не менялась.

## 2026-12-22 — Этап C1: первый реальный tool-using контур Manga AI (внутренняя разработка)

Пользовательское правило «не выдавать промежуточные сборки» закреплено в начале MANGA_AI_MASTER_PROMPT.md и AI_HANDOFF_PROMPT.md. CHANGELOG и этот журнал дополнены. Workflow .github/workflows/build.yml изменён: Release, прямые ссылки и Actions artifact публикуются только при явном push version tag v*. Push в main продолжает выполнять CI/внутреннюю сборку, но не должен публиковать релиз пользователю.

Реализовано:
- App.tsx передаёт MangaAIWorkspace список манги, выбранную серию, индекс страницы и настройки.
- ReaderWorkspace публикует актуальный OCR snapshot (идентификаторы страницы, заголовок, тексты распознанных блоков, типы рамок, confidence и bbox) в состояние App. Снимок сохраняется при переходе на вкладку AI.
- MangaAIWorkspace отправляет в локальный backend контекст серии/страницы, bubbles, OCR snapshot и выбранные настройки.
- server.ts запускает ограниченный agent loop на базе локального LlamaChatSession. Модель может запрашивать инструменты; сервер выполняет только белый список и возвращает фактические результаты. Лимит — три вызова за ответ.
- Выделены инструменты в src/utils/mangaAiAgentTools.ts: get_current_page_context, get_current_settings, get_manga_overview, search_manga_pages, search_ocr_text, get_user_memory.
- Добавлены предложения действий propose_memory_note и propose_text_correction. Они не исполняются автоматически: UI показывает отдельное подтверждение пользователя. Подтверждение записи сохраняет её в память; подтверждение OCR-правила вызывает существующий recordTextCorrection. Отказ отменяет предложение.
- Добавлены tests/manga-ai-agent-tools.test.ts и npm script test:ai-agent; Windows CI запускает тесты инструментария.
- package.json version повышена до 1.8.6 (внутренняя dev-версия, не пользовательский релиз).

Коммиты этапа C1:
- App context: 5f5276ae89725757527b40771ce4eb8174b2680d
- Workspace context: cf9defd073287fed0006c28f9808816b8e70ac5f
- Initial server agent loop: 069c32afe7f8af02b1bd5f5519e909460386ef17
- CI release gate: 9f9934e47bb93470a31e71f68839c55c27bdac14
- Reader OCR snapshot: d52c4cc8937d05b361e94727f15018b04158870f
- OCR search tool: 0c589f26d2db72804b3ad9d77c5482a14a49ca6c
- Confirmed actions: 9a05644c698964d1110238ef167ed34caccc8c89
- Isolated tool registry: f2df00781aea61a468ba2b81368719ff5382ef0d
- Tool unit tests: 4aa665f35d5008e977faf6837fe80179c5cf1b48
- package/test script: e63ec7f2871972cf10b5f64ac04bf05d67a75473
- CI test invocation: 0a0139f42579bc89177afbe995d7b96009e7f7dd
- Tool allowlist typing fix: 51e7e5722a7afcc72fa9783f5918636f01236462

Проверки и ограничения:
- На момент записи GitHub Actions для нового HEAD ещё queued/in progress; TypeScript, unit tests и Windows package result не объявляются успешными.
- Предыдущий workflow run 51055976650 стартовал до ограничения публикации и использовал старый workflow, который публиковал релиз на push main. Он был на этапе сборки NSIS при последней проверке; контролировать его отдельно. Не давать пользователю его артефакты.
- Реальный запуск Qwen и корректность tool-call формата на целевом Windows ПК ещё не проверены.
- Набор инструментов пока ограничен чтением контекста и подтверждаемыми двумя типами записи. Нет полного управления OCR pipeline, персонажами, лицевыми ID, страницей/указателем, обучением, настройками ИИ и резервным архивом.
- OCR snapshot содержит только блоки, известные ReaderWorkspace в момент последнего обновления; это не полный визуальный анализ исходного изображения.
- Визуальная модель не обучена: подтверждённый датасет/checkpoint/ONNX/production inference отсутствуют.
- Поэтому это C1, а не готовый автономный агент. Не выдавать пользователю сборку.

Следующий этап C2: добавить долговременную структурированную базу памяти Manga AI (не только localStorage notes), устойчивые карточки персонажей/реплик и версионированный .mangaai backup, включающий OCR corrections, character memory, confirmed samples, manifest, hashes, merge/restore. Затем расширять инструменты агента на подтверждённые действия приложения и AI settings. После этого — закончить ручную разметку и реальную visual model training/evaluation/inference. Не выпускать пользовательскую сборку до выполнения всех критериев MASTER PROMPT.


## 2026-12-22 — Этап C2: структурированная память и архив .mangaai v2

Реализовано:
- Добавлен src/utils/mangaAiMemoryStore.ts: локальная структурированная БД Manga AI с устойчивыми ID карточек персонажей, алиасами/описаниями, репликами, привязкой к seriesId/pageId и отдельными записями confirmedExamples. Нормализация ограничивает размеры и типы полей; merge объединяет по ID и схлопывает совпадающие имена персонажей.
- Агент получил инструменты get_character_memory, propose_character и propose_dialogue. Предложения карточек и реплик сохраняются только после явного подтверждения пользователя в UI.
- UI позволяет просматривать/добавлять подтверждённые карточки персонажей и сохраняет подтверждённые реплики с ID серии/страницы и ссылкой на карточку говорящего.
- .mangaai экспортирован в версию 2: chat, unstructured notes, structuredMemory, OCR corrections DB. Добавлена SHA-256 integrity checksum; импорт v2 проверяет checksum до применения данных. Импорт v1 сохранён для совместимости. Импорт объединяет память и OCR rules, не удаляя текущие данные.
- Payload структурированной памяти ограничен последними 100 карточками/репликами на запрос агента; OCR snapshot отправляется только если совпадает с текущей активной страницей.
- Добавлены тесты merge/normalization памяти и подтверждаемых предложений агента. package.json version: 1.8.9 (внутренняя dev-версия).

Ключевые коммиты C2:
- memory store: 684472ea1abe34e38f10c4fbe68e28a03d02f783
- agent character memory tools: 82abdd93787efa43913ac1a7e1e9d461cd7ef0c4
- structured memory UI: 12afbc0d9a4fbe886aa957175173faf184257424
- memory store tests: c9de303c18e291f6f7d43a74124b9342d41cf473
- character tool tests: 5c349aaf3cae4d6931af5b9808a786579c3e22c5
- dialogue proposal tools: cdde618e57c6515eb23b11b9420c480ef4cdb283
- dialogue confirmation UI: ee391ee9c8aa988ca8e0da23318a9f3236c260c3
- dialogue tool tests: f028ecb13fd13b6133b163efdf5ac8e4b931886f
- archive v2/checksum/merge: 9958f695c9fb83920d32abfa05f30141ca86a4bb
- active-page OCR guard: 530e6832e0d6fe27c97d418f33968fa118089a36

Ограничения:
- confirmedExamples пока являются структурированными ссылками/статусами, а не полноценным импортом изображений/полигонов в training JSONL; фактический train pipeline ещё требует отдельного связующего этапа.
- Нет визуальных embeddings/checkpoint/ONNX и автоматического face matching; карточки персонажей пока подтверждаются вручную/через предложение агента.
- Dialogue memory пока добавляет подтверждённые записи, но автоматическое сопоставление реплик из всей главы и полная база speaker graph не реализованы.
- Архив v2 не включает веса языковой/визуальной модели и не переносит сами исходные файлы манги. Это перенос памяти и OCR correction DB.
- Проверки GitHub Actions для последнего HEAD ещё не подтверждены. Не заявлять compile/tests/installer success.
- Не выпускать пользователю промежуточную сборку.

Следующий шаг C3: связать подтверждённые OCR/character/dialogue records с существующим training annotation JSONL без ложной маркировки predictions; построить контролируемый editor workflow для polygon/text/speaker/person labels и export dataset; добавить тесты архива checksum/merge. Параллельно расширить agent toolset на безопасное чтение OCR correction rules и адресное редактирование только через confirmation. Далее — визуальный training/evaluation/inference; пока нет подтверждённого набора, нельзя заявлять visual AI готовым.


## 2026-12-22 — Этап C3/C4: ручная разметка, перенос аннотаций и настройки агента

Реализовано:
- В BubbleTrainingWorkspace добавлен ручной polygon annotation editor поверх увеличительного просмотра: выбор страницы, zoom 1×/2×/3×, последовательные фрагменты с перекрытием, постановка/отмена точек, сохранение контура в координатах исходной страницы.
- Поддерживаются типы speech_bubble, spiky_bubble, narrator_panel, system_panel, free_text, face, unknown; точная русская транскрипция; роль говорящего character/narrator/system/unknown; speaker/person ID выбираются из подтверждённых карточек памяти.
- Аннотации сохраняются локально с confirmed_by_user только после кнопки подтверждения. Метаданные подтверждённых примеров попадают в structured Manga AI memory.
- Экспортируется единый annotation pack JSON с исходными изображениями в base64, размерами и split_group. training/import_human_annotations.py проверяет MIME, base64, сигнатуру файла, ограничивает встроенный размер 100 MiB, проверяет пути и сохраняет изображения в image-root до сборки manifest JSONL.
- Поддержаны подтверждённые face regions без транскрипции; train_shared_model.py включает их в обучение и сохраняет целочисленный пустой CTC target.
- Архив .mangaai v2 дополнен ручными polygon annotations metadata (исходные изображения остаются в annotation pack, не в memory archive).
- Добавлен инструмент search_character_dialogues.
- В MangaAIWorkspace добавлен раздел настроек агента с русскими пояснениями: temperature, max response tokens, max tool calls, memory items. Значения сохраняются локально и применяются backend после clamp. CPU threads=2 и context=2048 оставлены фиксированными под слабый ПК.
- package.json version: 1.9.3 (внутренняя dev-версия).

Ключевые коммиты C3/C4:
- polygon annotation UI/export: 477e212e5c61bed3e8ad97dea3b7f89bd80c1395
- embedded image importer: 967285fc086aad53715720423f5f4c9fb18c2fca
- importer signature fix: e71969b68ad77fc92e1ae76b4b820266467b8914
- importer tests/docs: 1ae44c5fbd8e048d939be5a6f5e9d3088e8a7776, 4683e4492ccd5ed7335867d3b65cb253290c54f9
- face-only support: f12d4b7ad9057938d290483f85932fd50cbbdbdc
- trainer face targets: 5a11d32b479840084a516f9489349b894d576d4e
- archive annotation metadata: cdc04ddfd4f118af819ff58eb74cdaa2466440af
- image format normalization: c800ee4e702dc3ef64d336ad4f82788f0c7fc842
- narrator/system labels: 8ad0e91082fec67fc355dcb9e9a72f48b09b0d39
- legacy annotation speaker fallback: 1958577589f6f1841a5f2408494925c44f85bfdc
- dialogue search: d8535e66d728ee905fea8dbac2cf577c10e512d0
- backend settings: b1f3bb65c8990ea4b704414b29fcd2eb5726bbd5
- settings UI: df9cfdc4b07180e49b00420e48816dea97ded1d9, a81e88d285c40f7567b28ddbd1a93f65e66421f9
- agent tool test: 9b1fd0c0651bf4f36bca1bfca78395de6f25f204
- package version: a007869b3cca52bb0f7c5969111c1ba0db8955d1
- workflow concurrency: 07ee5f69e4f699e213dfb8a493b061fcfd3f2719

Ограничения и проверки:
- Последний доступный GitHub Actions run 51058545062 завершился failure без steps/logs; более поздний HEAD не вернул workflow run в запросе. Причина failure не установлена, поэтому TypeScript/unit tests/Windows installer для C3/C4 не объявляются успешными.
- Run 51055976650 для старого C0.2 commit завершился success и автоматически опубликовал v1.8.3 по старому workflow. Это старый незавершённый AI baseline, не является итоговой сборкой и не должен передаваться пользователю. Текущий workflow уже ограничивает публикацию явным version tag и добавляет concurrency cancel-in-progress.
- Встроенный annotation editor пока размечает страницу, выбранную пользователем; автоматическое распознавание/автоматическая polygon генерация из исходного изображения ещё не реализованы.
- Экспорт JSON включает base64 images; большие страницы/пакеты могут требовать значительной RAM и занимать большой файл. Ограничение importer — 100 MiB на изображение.
- Обучение не запускалось; подтверждённого датасета, checkpoint, ONNX и production visual inference нет. Face region training path добавлен, но не проверен на реальном обучении.
- Настройки относятся к текущему LLM/agent loop; визуальные модельные параметры и полный каталог настроек обучения ещё предстоит добавить.
- Не выдавать сборку пользователю.

Следующий этап C5:
1. Добиться проверяемого успешного CI на актуальном HEAD; получить реальные логи, исправлять только подтверждённые ошибки.
2. Добавить отдельный тест integrity/merge/legacy для .mangaai v2, а также тесты импорта image pack и геометрии координат.
3. Связать подтверждённые annotation pack данные с dataset validator и training manifest одним локальным workflow; запретить split leakage, проверить split_group и классы.
4. Улучшить агентный цикл: обработка ошибок/невалидного JSON, явное завершение при достижении лимита tools, журнал вызовов, подтверждённые адресные изменения выбранных OCR blocks.
5. Реализовать persistent character appearance memory/face embeddings и визуальную модель/инференс; до этого нельзя утверждать, что агент распознаёт лица или видит страницу.
6. Запустить настоящее обучение на размеченном датасете, held-out test, ONNX export и inference benchmarks на слабом CPU.
7. Только после полного выполнения MASTER PROMPT создавать version tag и итоговый installer.


## 2026-12-22 — Этап C5: доверие к памяти, настройкам backup и стабилизация agent loop

- Агент получает только подтверждённые карточки персонажей и реплики как доверенные факты; непроверенные записи не попадают в ответы get_character_memory/search_character_dialogues. Для них возвращается только счётчик needsReview.
- ID говорящего при сохранении реплики должен существовать среди подтверждённых карточек персонажей.
- Настройки агента включены в .mangaai v2 и восстанавливаются при импорте: temperature, maxTokens, maxToolCalls, memoryItems.
- Ограничены payload/контекст для CPU-модели: до 200 страниц в поисковом контексте, по 3 коротких пузыря на страницу, до 15 пузырей текущей страницы; память в запросе ограничена 20 записями, settings UI отражает предел.
- Agent loop использует настройки maxTokens/temperature на каждом шаге, лимит tool calls настраиваемый; при достижении лимита агенту задаётся отдельный запрос на итог. За один ответ разрешено не более одного pending write proposal.
- package.json version повышена до 1.9.4 (внутренняя dev-версия).

Коммиты C5:
- подтверждённая память only: 12a5efcf49088869df4eaec9ed1cd7e24261904b
- confirmed character IDs in annotation editor: 32a5dd89b26d5ec16fe0f61ba5452804add36ae4
- settings in .mangaai v2: 8dbd3b6259cbf2ad0ad0bba14b3afae8c1a384d8
- memory trust test: 9724f8c50315465d98240a619d560701e2e72619
- bounded page context: 90183b44ad726dcefa7ad463f2723d7d2dcf246c
- bounded server memory: 312dc0604e9f540b1bc4fe000acb526f672475d9
- server typed context/settings fix: de3ef6e35cada3bfec202c5ec09d2e2a761d1a63
- server prompt behavior fix: 9bfbffcba5014edcd02632bc12632fc51c508b18
- tool-limit completion fix: 921167e8af93ec5622e337a8d52506ad88c18fdb
- package v1.9.4: b15eda7f06f91113caaa90d3ee1f94f477322ee7

Проверки:
- Для HEAD b15eda7f06f91113caaa90d3ee1f94f477322ee7 GitHub workflow run не возвращён. Последний доступный run 51059049001 завершился failure без steps/logs; rerun также завершился failure без steps/logs. Причина неизвестна. Никакие новые TypeScript, test, Python, Windows installer checks не объявлять успешными.
- Более ранний C0.2 run 51055976650 завершился success и опубликовал старый v1.8.3. Он не содержит C1-C5 и не является итоговым AI.
- Нет проверенного реального Qwen tool-call на Windows; нет visual checkpoint/ONNX, реального обучения и face embeddings.
- Пользовательская сборка не выдавалась. Release gate: явный version tag; concurrency cancel-in-progress для новых workflow runs.

Следующий этап C6:
1. Получить рабочий запуск CI на актуальном HEAD; если workflow не стартует — проверить GitHub Actions permissions/runner quota вручную через UI, так как доступные connector logs не возвращают steps.
2. Выполнить tsc и все node/python tests; исправить compile/runtime ошибки.
3. Создать archive utility с отдельными тестами checksum/tamper/merge/v1 compatibility/size limits, обеспечить атомарное применение импорта.
4. Подключить annotation pack к dataset manifest/validator end-to-end, добавить геометрические тесты и несколько split_group.
5. Добавить агента к реальному чтению/адресным действиям OCR blocks, frame templates и confirmed training samples; все writes подтверждать.
6. Создать/обучить visual model только на подтверждённых annotations; held-out metrics, checkpoint, ONNX export, production inference and CPU benchmark.
7. Не выпускать пользователю до выполнения всего MASTER PROMPT.


## 2026-12-22 — Этап C6: изолированная проверка целостности .mangaai

- Логика SHA-256 вынесена в src/utils/mangaAiArchive.ts: createMangaAiArchive() формирует checksum, verifyMangaAiArchive() проверяет формат/версию/контрольную сумму и сохраняет совместимость с v1.
- MangaAIWorkspace использует общий helper для экспорта и импорта.
- Добавлены тесты целостности: обычный v2 проходит, изменение содержимого отклоняется, legacy v1 остаётся допустимым.
- Версия package.json: 1.9.5, внутренняя dev-версия.

Коммиты:
- archive helper: 79d0f759d4c508db6e67809cd57a539260bd9c9d
- UI integration: 0eb1aa0d4e73439259a8d2eb1f0fdad116b69477
- checksum/tamper/legacy tests: 61ace94fa4fabff853bdfbd5aa2a02ae299c5fc4
- package 1.9.5: 612c52013e39824b23171d6d6e4f9d8a282bccbf

Ограничения: checksum проверяет целостность архива, но не подтверждает достоверность содержимого; импорт всё ещё требует дополнительной атомарной валидации вложенной базы corrections и ручных annotations. CI на актуальном HEAD пока не подтверждён. Визуальная модель не обучена; production inference отсутствует. Пользовательская сборка не выдаётся.

Следующий этап C7: сделать строгую схематическую валидацию и атомарное применение .mangaai; добавить end-to-end annotation pack → embedded image extraction → JSONL manifest → dataset validation; выполнить реальные CI и runtime tests; затем продолжить визуальную модель и агентные инструменты.


## 2026-12-22 — Этап C7: строгая schema validation архива

- В src/utils/mangaAiArchive.ts добавлена validateMangaAiArchivePayload(): проверяет format/version, memory/conversation, структуру structuredMemory, все ключевые массивы OCR corrections, manual annotation polygon bounds [0,1], annotation kind/IDs/text и типы agent settings.
- MangaAIWorkspace теперь валидирует полный payload до проверки checksum и до изменения локального состояния.
- Добавлены тесты на валидный v2, неверные polygon coordinates и повреждённую corrections database.
- package.json version: 1.9.6 (внутренняя dev-версия).

Коммиты:
- schema validation: 034db257d78c03f6815129daeda14c14d38986e6
- validate before import: ad69ae1b146d6bec0417a2fc9dba616eeab71c75
- validation tests: 79fe707cc6d12e120ace979a3e244e4b719e5b22
- package 1.9.6: ec8f8a03efc94c38556302ebad933b0a20332a04

Проверки: для commit ec8f8a03efc94c38556302ebad933b0a20332a04 новый workflow run не возвращён. Последний известный run без steps/logs — 51059049001 failure. Код/тесты не считаются проверенными CI.

Следующий этап C8: связать annotation pack → importer → manifest JSONL → dataset validator end-to-end; проверить atomic restore .mangaai (включая rollback при quota/invalid corrections); далее интегрировать agent actions для OCR regions/frame templates/confirmed training samples. Затем реальное обучение, held-out metrics, checkpoint/ONNX, inference. Никакой пользовательской сборки до полного выполнения MASTER PROMPT.


## 2026-12-22 — Этап C8: annotation pipeline и agent tools для базы знаний

- Добавлен Python integration test: annotation pack с embedded PNG → importer → manifest JSONL → scripts/validate-manga-ai-dataset.mjs. В тесте используются три независимых split_group.
- training/README.md дополнен инструкцией по работе с ручной polygon разметкой из UI.
- Ограничен размер image pack: UI — 60 MiB суммарно, importer — 100 MiB на изображение и 150 MiB на pack, чтобы не перегружать 4 GB RAM ноутбуки.
- Агент получил read-only tools get_ocr_corrections и get_training_examples; UI передаёт последние 100 text rules/frame templates и confirmed sample metadata. Агент может изучать существующие OCR правила и видеть только подтверждённые примеры; файлы изображений/веса модели в этих metadata отсутствуют.
- Импорт .mangaai перестроен: checksum/schema validation выполняются до применения, corrections и annotations применяются до React state updates; при ошибке выполняется best-effort rollback corrections и annotations.
- package.json version: 1.9.8 (внутренняя dev-версия).

Коммиты C8:
- annotation importer/validator integration test: 93af4592d83c1e75287bb61cf65ae605d4dbbdad
- training README workflow: a8ab87ca1798b4d7213cbebd880025f11cbf4087
- atomic corrections/annotation import rollback: 534fa84679f7b6d2b5c4c5a53d841ec624bb8f98
- agent OCR/training tools: 203fea9f93a6a0dcd7f7b30e95df20556e568d37, a560d87503536c6cfb9872ab2479404b788aa9f2, 30a6dded2803ab9c619c56c639d9946c4c02d9fa
- tests for new tools: cb117de7477bbd65ddac490d5c135a70780c3dca
- image pack caps: a39cf0eb3cca0d19f9a70b85daf3bed4c1f83ce8, fd8b8aabdfee4a08c2f0628225c0e380849698bf
- package v1.9.8: 99cb3d031d7fb4af86d127eab6ca745a60a08eab

Проверки: CI для C8 HEAD ещё не подтверждён. Последние Actions runs для предыдущих commits завершались failure без steps/logs; не объявлять тесты успешными. Интеграционный тест написан, но не запускался подтверждённо. Обучение не запускалось; checkpoint/ONNX/visual inference отсутствуют.

Следующий этап C9:
1. Получить доступный runner/CI с реальными логами, выполнить npm lint, test:ocr, test:ai-dataset, test:ai-agent, Python importer unit/integration, Windows build.
2. При compile errors исправлять точечно.
3. Довести .mangaai import до полностью атомарного restore с rollback всех локальных хранилищ и тестами quota/failure.
4. Добавить в агент confirmed tool для чтения/поиска по пропущенным bubble samples, frame templates и точечных OCR block actions с подтверждением.
5. Проверить реальный agent loop на Qwen Windows, включая invalid JSON, max tool calls, memory overflow, latency.
6. Получить несколько размеченных независимых глав, запустить train/validation/test, held-out evaluation, ONNX export и production inference.
7. Не выдавать промежуточную сборку.


## 2026-12-22 — Этап C9: доступ к OCR correction memory и missed-bubble records

- Инструмент get_ocr_corrections расширен: агент получает последние 50 text rules, frame templates, missedBubbles и число ignoredRegions. Клиент ограничивает передаваемые данные последними 100 записями.
- Добавлены unit assertions для missedBubble и ignoredRegion результатов.
- package.json version: 1.9.9 (внутренняя dev-версия).

Коммиты:
- tool data shape: edb8e27721497add3d2a5219cdf8691ad966eeab
- server context: 654136936f14326d4046095d51793c04a8c06685
- UI payload: ef25a99c1b481423f2a8c176f6c0ba9fb4113081
- tests: 6f634623de4cee7bd406dd0f8239cd5f1e19e3e0
- package 1.9.9: d0b633db4620179549d0c46aea2f8169945d9c09

Проверки: GitHub Actions run для commit d0b633db4620179549d0c46aea2f8169945d9c09 не возвращён. Последний run 51060703914 завершился failure без steps/logs, повторный запуск также не предоставил подтверждённого результата. CI не считается успешным.

Следующий шаг C10: получить реальный доступ к runner/логу; проверить сборку и все тесты; закончить атомарный import/export; добавить UI для review missedBubbles и tools для confirmed samples; проверить tool loop на реальной Qwen модели; далее визуальное обучение и production inference. Не выпускать промежуточную сборку.


## 2026-12-22 — Этап C10: подтверждаемое сохранение пропущенных реплик и изолированный CI

- Добавлен tool propose_missed_bubble: агент может предложить сохранить текст пропущенной реплики для текущей страницы, указать gender male/female/neutral; UI требует подтверждение и только после него вызывает recordMissedBubble.
- get_ocr_corrections уже возвращает сохранённые missedBubbles и ignoredRegions; значит подтверждённый missed bubble становится доступен агенту при последующих запросах.
- Добавлены тесты наличия текущей страницы и обязательного confirmation proposal.
- Добавлен отдельный workflow .github/workflows/ai-tests.yml на ubuntu-latest для TypeScript, OCR tests, dataset/agent tests и Python importer integration, чтобы отделить тесты от Windows NSIS runner.
- package.json version: 1.10.1 (внутренняя dev-версия).

Коммиты:
- propose_missed_bubble tool: 0ca4c90239a4ccde324cfc96339d7af4c60dffd5
- backend tool allowlist: ee6ad592e1dad72b243949e379965ba6771fc694
- confirmation UI: 9b16c9333270bad54fabdf8e29e873c92af48916
- tests: d6e2d190b7dc3ee2fca585695ae075d4290debec
- Ubuntu tests workflow: 6d0c2b0e54239f7a4a5eabafc9fbc2bdefcd68ae
- package 1.10.1: 42a135183a825407eb20bba7cbbd319d0371903a

CI status:
- Windows workflow run 51061347558: failure, no steps/logs exposed.
- Ubuntu AI Tests run 51061347390: failure, no steps/logs exposed.
- Нельзя установить причину по доступным результатам; не придумывать конкретную ошибку и не заявлять, что тесты прошли.
- Поэтому типизация, тесты и installer для C10 остаются неподтверждёнными. Внутренние workflow созданы, но нет достоверных результатов.
- Не выпускать пользовательскую сборку.

Следующий этап C11: получить реальную причину CI failure через GitHub Actions UI/доступ к job logs; выполнить все тесты. Затем добавить инструменты review missedBubbles/ignoredRegions и точечные подтверждаемые действия по OCR блокам, улучшить atomic archive rollback; проверить реальный Qwen tool calls на Windows; далее обучить visual model на подтверждённых данных и провести held-out evaluation.


## 2026-12-22 — Этап C11: agent memory tools и снижение размера prompt

- Агент может предложить сохранить пропущенную реплику текущей страницы через propose_missed_bubble. После подтверждения UI вызывает recordMissedBubble; запись появляется в OCR correction DB и доступна через get_ocr_corrections.
- В body агента добавлены последние 100 missed bubble samples и ignored region IDs; agent tool возвращает последние 50 образцов и счётчик ignored regions.
- Убран дублирующий structuredMemory из контекста; он передаётся отдельно. Текущие OCR blocks ограничены 100 блоками и 300 символами на блок, current page bubbles — 15×240 символов, series search — до 200 страниц × 3 bubbles × 120 символов. Это снижает риск переполнения контекста 2048 tokens.
- package.json version: 1.10.2 (внутренняя dev-версия).

Коммиты:
- missed bubble proposal: 0ca4c90239a4ccde324cfc96339d7af4c60dffd5, ee6ad592e1dad72b243949e379965ba6771fc694, 9b16c9333270bad54fabdf8e29e873c92af48916, d6e2d190b7dc3ee2fca585695ae075d4290debec
- context size reduction: 5a4b4f72c1855b75afcb750118aacc785d97e5a3
- package 1.10.2: bc2abf1a2b29fd39f7d3a4b53b81545f6cbd8390

CI:
- Latest Windows run 51061548599 — failure without steps/logs.
- Latest Ubuntu AI Tests run 51061548583 — queued at last check; await this run and inspect actual steps/logs.
- No test/build success declared until steps show success.
- Не выдавать сборку пользователю.

Следующий этап C12: получить успешные Ubuntu test results, исправить compile/test failures; выполнить Windows build; добавить полноценный UI review для missedBubbles/ignoredRegions и confirmed sample lifecycle; довести archive rollback до проверяемой атомарности; проверить agent loop на настоящем Qwen; затем визуальное обучение/held-out/ONNX/inference. Без visual checkpoint и production inference Manga AI ещё не готова.


## 2026-12-22 — Этап C12: агент выполняет OCR и навигацию по подтверждению

- Добавлен tool propose_run_ocr: агент может предложить выполнить OCR на выбранной странице. Только после подтверждения UI запускает существующие renderPageToTiles + runComicOcr с rus, текущими pipeline/selection settings, learned words и frame templates. Результаты преобразуются в BubbleOverlay и сохраняются в текущую страницу через App callback; OCR snapshot обновляется для дальнейшего диалога. Перед запуском UI предупреждает, что текущие OCR-блоки страницы будут заменены.
- Добавлен tool propose_navigate_page: агент может найти страницу по тексту и предложить перейти к ней; UI после подтверждения открывает Reader на нужной странице.
- Добавлен tool propose_agent_settings: агент может предложить изменить temperature/maxTokens/maxToolCalls/memoryItems; сервер ограничивает диапазоны, UI требует подтверждения и сохраняет настройки.
- Все записи/запуски OCR/навигация/изменения настроек проходят через pendingAction и explicit confirmation.
- Добавлены unit tests для OCR proposal, navigation, settings bounds.
- package.json version: 1.10.5 (внутренняя dev-версия).

Ключевые коммиты C12:
- OCR proposal tool: 0a5745db456c1d2ae12a12c99e05b35886fd3a00
- server OCR tool: 3c532944c163eba810be25ffa38bc758171d5370
- OCR execution UI: 37aafb10d566db4c15598377ec743d3256fce664
- App page update callbacks: e71e973037eb3e47b3d24382b760eaa928a8a446
- OCR proposal test: a3b9d9a435142e507a46ff965de443776be5af39
- settings proposal tool: 03a3d03f9320646c527cf7e66c228458e418fdfc
- settings server: ded800d073c1e3424fa5eaffc0dda63d2a548af3
- settings confirmation UI: 6d1b5bc001b05663dbddf3178983f4b8d67f50f2
- settings tests: 98e662adf4540104c44a31b5770886be4e4e0ddf
- navigation tool: 25bd6d3a0ed01d013a05731e9675c82780db750f
- navigation server: 71ae0011a469fa6312be67341275b14e83b35956
- navigation UI/App: 26219df65ba17a2ac9628be135c27bc28951d9c0, 988f8f07db9f8fd06a020b09228d20cc281043a3
- navigation tests: d2259c999c9e8197a4784218db5ec36fc2cb8222
- prompt/label fixes: 11cb2fe42bb60734e24c062753b54d928d3cb36b, aac44622d05e273366729a513393511accf8cea0
- package 1.10.5: 26c61b71fc8131f51b34a07fb75770bc847d54e3

Проверки:
- Run 51062547027 (Ubuntu AI Tests) завершился failure без steps/logs; job logs endpoint вернул BlobNotFound. Run 51062546944 (Windows installer) также failure без steps/logs.
- Неизвестно, ошибка в коде, provisioning runner или GitHub Actions; без логов нельзя утверждать причину.
- Ни lint, ни tests, ни Windows build не подтверждены. OCR tool code пока не проверен реальным запуском Qwen/Tesseract на Windows.
- Не выдавать пользователю промежуточную сборку.

Следующий этап C13:
1. Получить фактические job logs или рабочий runner; не угадывать причину.
2. Выполнить TypeScript lint и все тесты; проверить callback typing/React UI.
3. Выполнить ручной OCR smoke test на реальной странице, проверить сохранение bubble overlays и обновление agent context.
4. Добавить безопасное undo/restore для замены OCR bubbles при запуске агентного OCR.
5. Расширить навигацию/редактирование с undo, tool audit log.
6. Затем real visual model training/held-out/ONNX/inference; до этого система не является завершённым автономным visual Manga AI.


## 2026-12-22 — Этап C13: undo/redo для агентного OCR и подтверждённые действия

- После выполнения propose_run_ocr сохраняется снимок предыдущих BubbleOverlay. Добавлены Undo/Redo для последних 10 OCR замен на уровне MangaAIWorkspace; undo/redo применяют сохранённые bubbles обратно через App callback.
- Сохраняется предупреждение о замене текущих OCR blocks до выполнения.
- package.json version: 1.10.6 (внутренняя dev-версия).

Коммиты:
- OCR undo/redo: 016948462ab13c467be21c2623bb0daef13749da
- package 1.10.6: dab98e4a6fe64533b587d1109770ebb14272ecc2

Проверки:
- Последний проверяемый Ubuntu run 51062805039 завершился failure без steps/logs; job log отсутствует. Windows run 51062805012 также failure без logs.
- Новый код C12/C13 не проверен реальным TypeScript build или Windows runtime.
- Не выдавать сборку пользователю.

Следующий этап C14: добиться работающего CI/получить реальные логи; проверить compile/test; ручной OCR smoke test и Undo/Redo; добавить журнал действий агента и проверку действий; затем завершить визуальную модель (dataset, training, held-out, checkpoint, ONNX, production inference).


## 2026-12-22 — Этап C14a: подключение пользовательских страниц «Некромант» и разбор CI

Фактический HEAD до изменений: d19427d91ce2aee0dd8ed0823820bcb7585d4834, ветка main, package version 1.10.8.

- Найдена папка `Некромант/` с четырьмя исходными JPG: `некро  1.jpg` ... `некро  4.jpg`.
- Для включения в offline app те же Git blobs подключаются как `public/training-sources/necromant/necromant-1.jpg` ... `necromant-4.jpg`; исходные файлы сохранены.
- Добавляется серия `Некромант` в список доступных серий, четыре страницы доступны существующему обучающему workspace.
- В обучающем workspace уже существует zoom 1×/2×/3× и последовательный вертикальный просмотр: шаг 1350 при окне 1800 пикселей, то есть перекрытие 25%; рендер сохраняет пропорции. Не переписывать этот механизм без выявленной ошибки.
- Создаётся source-only manifest. Ни одна страница не считается ручной разметкой; OCR predictions не превращаются в ground truth. Все четыре страницы удерживаются в одной source split group, чтобы не допустить утечки страниц одной манги между train/validation/test.
- CI run 51063824039 для исходного HEAD d19427d завершился failure на тесте `dialogue proposal is tied to the current page and waits for confirmation`: тест передавал speaker `c1` без `confirmed: true`, тогда как production tool корректно запрещает связывать реплику с неподтверждённым персонажем. Type-check, OCR tests и dataset tests в том же run прошли; agent tests: 20 passed / 1 failed. Исправляется тестовая фикстура, не ослабляется проверка безопасности production.
- Windows run 51063824041 на исходном HEAD прошёл type-check, OCR tests и dataset tests и дошёл до сборки NSIS installer; окончательный статус на момент записи не подтверждён.

Ограничения: набор из четырёх страниц пока не содержит пользовательских полигонов/транскрипций/подтверждённых speaker/person IDs. Это не достаточный датасет для корректного независимого train/validation/test. Визуальный checkpoint/ONNX и production visual inference не созданы. Qwen остаётся локальным текстовым LLM. Не выдавать промежуточную сборку пользователю.

Следующий шаг: проверить новую серию и ресурсы в CI, получить результат Windows installer; исправить оставшиеся agent test failures только по точным логам; затем обеспечить полный цикл ручной разметки четырёх страниц с исходными координатами и подтверждением. Параллельно продолжить C14 аудит tool loop/agent audit log, не заявляя полноценную автономность до завершения всех критериев.


## 2026-12-22 — Этап C14b: native function calling для Manga AI

Кодовый HEAD после интеграции страниц «Некромант»: 6372e0566c446ea4deb92a0eae538489c89d0953. После этого изменения server tool loop заменён в коммите fc4df1a46d6b72071a598b7aff61a89f365ec169.

- Старый хрупкий протокол, в котором Qwen должен был вручную выводить JSON `tool_call` и который разбирался через поиск первой/последней фигурной скобки, заменён на штатный function calling node-llama-cpp 3.22.4 через `defineChatSessionFunction` и `LlamaChatSession.prompt(..., { functions })`.
- Для всех зарегистрированных Manga AI tools заданы описания и JSON parameter schemas. Обработчики вызывают существующий безопасный `executeMangaAiAgentTool`; результаты автоматически возвращаются в chat session. `toolsUsed` фиксирует фактически вызванные функции, pendingAction остаётся под подтверждением UI.
- Сохранены ограничения: allowlist tool names, максимум вызовов за запрос, одна изменяющая операция за ответ, ни одно изменение/запуск OCR/переход не выполняются без подтверждения.
- Это реальный native tool calling API, но запуск реального Qwen 0.5B на Windows и качество его выбора функций пока NEEDS RUNTIME SMOKE TEST. Не объявлять его проверенным на реальной модели только по TypeScript CI.
- Ubuntu AI Tests run 51064953268 для commit 6372e056 завершился success: Type-check passed; OCR tests 28/28; dataset tests 2/2; agent + memory tests 21/21. Исправленная фикстура теперь передаёт confirmed:true для speaker c1.
- Windows run 51064952937 для commit 6372e056 был in_progress на момент проверки; новый CI для native function calling запущен на HEAD fc4df1a46d6b72071a598b7aff61a89f365ec169: Ubuntu 51065215045, Windows 51065215166. Их результаты ещё не подтверждены.

Следующий шаг: получить результаты двух новых workflow runs; исправить точные ошибки при необходимости. Затем провести реальный runtime smoke test с Qwen, проверить хотя бы чтение контекста, поиск OCR, предложение памяти и запрет неподтверждённой записи. После этого продолжать визуальный pipeline/ручную разметку «Некромант», agent audit log, archive restore и полноценную visual network. Визуальный checkpoint/ONNX и production inference отсутствуют.


## 2026-12-22 — Этап C14c: выбор обучающей манги непосредственно в разделе обучения

HEAD до этапа: ac4fbba5d50b047c30d0613aefde3a8102ffdfbc, main, package version 1.10.9.

- В `BubbleTrainingWorkspace` добавлен селектор серии; пользователь может выбрать «Некромант» непосредственно в разделе обучения, не переключаясь предварительно в Reader.
- `App.tsx` передаёт callback выбора серии и сбрасывает pageIndex на первую страницу при переключении.
- Проверены точные исходные имена: в репозитории они записаны с двумя пробелами — `Некромант/некро  1.jpg` ... `некро  4.jpg`. Manifest и подписи приведены к точным именам. Offline resource paths остаются нормализованными `/training-sources/necromant/necromant-1.jpg` ... `-4.jpg`.
- Не менялся механизм просмотра: 1×/2×/3×, вертикальные фрагменты с 25% overlap, aspect ratio preserved, координаты в системе полной страницы.

Проверки: предыдущий CI для C14a run 51064953268 прошёл (TypeScript, OCR 28/28, dataset 2/2, agent/memory 21/21). Run для native function calling был отменён новым push до выполнения. Для текущего HEAD должны появиться свежие Ubuntu/Windows workflow runs; их статусы пока NEEDS CI.

Следующий шаг: получить результаты CI на текущем HEAD; затем проверить в приложении, что серия «Некромант» выбирается из обучения, все четыре изображения загружаются локально, и просмотр/разметка остаются на правильной исходной странице. Затем — Qwen native function-calling runtime smoke test. Не выдавать intermediate build. Visual model/checkpoint/ONNX пока отсутствуют.


## 2026-12-22 — Этап C14d: grammar-based tool planner вместо ненадёжного native function calling

Исходный HEAD этапа: a82c1e48e162c3b6657764be2ad2a5806ebab068, package version 1.10.9.

- Runtime test показал, что Qwen2.5-0.5B-Instruct Q4_0 не выполняет native function calling надёжно: вместо вызова зарегистрированной функции модель выдала выдуманный числовой токен. Вызов был удалён из production-пути.
- В `server.ts` реализован пошаговый planner через `mangaAiRuntime.createGrammarForJsonSchema()`: выбор инструмента из enum, генерация аргументов по отдельной JSON-схеме, парсинг результата, вызов только `executeMangaAiAgentTool`, возврат реального результата в финальный prompt.
- Сохранены allowlist, `maxToolCalls`, запрет повторного вызова одного инструмента в одном цикле и не более одной изменяющей операции на ответ. Изменения, запуск OCR и переходы остаются pending actions до подтверждения пользователя.
- Добавлена передача предыдущего диалога в tool planner, чтобы короткие follow-up запросы не теряли референты.
- Windows run 51067169643 на HEAD a82c1e48: prefetch модели прошёл, grammar-based Qwen tool selection + result handoff smoke test прошёл, type-check, OCR tests и dataset/agent tests прошли; NSIS installer build был in_progress на момент следующего этапа. Этот run будет superseded новым push.
- Ubuntu run 51067169397 на HEAD a82c1e48: type-check, OCR tests и dataset/agent tests завершились success.
- Следующий smoke test расширяется: теперь дополнительно проверяет генерацию аргумента `query=secret`, а не только выбор инструмента и передачу результата.

Важное ограничение: успешный planner smoke test подтверждает только выбор инструмента/передачу результата на одной тестовой задаче. Это ещё не доказывает корректную маршрутизацию всех 18 Manga AI tools, работу всех параметров или полноценную автономность. Не выдавать промежуточную сборку.

Следующий шаг: CI на version 1.10.10, включая runtime test tool selection + args; затем тесты реальных сценариев Manga AI (страница/OCR, поиск, память, proposal/confirmation), журнал действий/undo, архив .mangaai, ручная разметка «Некромант» и только после накопления подтверждённых данных — обучение/held-out/ONNX/production visual inference.


## 2026-12-22 — Этап C15: журнал действий агента и сохранение OCR undo

Исходный HEAD: 113a38f0754e7069d4c9e331aca19f186e93c134, version 1.10.10. Новый внутренний этап — v1.10.11.

Аудит подтвердил, что агент уже показывает pending proposals и требует подтверждения; OCR undo/redo существовали, но только в React state. Журнала действий не было. C15 реализует:
- `src/utils/mangaAiActionLog.ts`: безопасная нормализация журнала, append с дедупликацией ID, merge для импорта, лимит 500 событий, локальное хранение.
- `MangaAIWorkspace.tsx`: лог подтверждений/отклонений и OCR/undo/redo; панель последних 50 записей; OCR undo/redo сохраняются в localStorage и восстанавливаются после перезапуска.
- `.mangaai v2`: экспорт включает actionLog и OCR undo/redo; импорт объединяет журнал по ID и восстанавливает snapshots. Валидатор ограничивает журнал 500 и snapshots 10 на стек.
- Добавлены unit tests для журнала и тест валидации архива.

Ограничения: универсальный undo для создания персонажа, диалога, заметки, OCR-правил и настроек пока не реализован. Для этих операций журнал фиксирует факт, но не предоставляет обратного действия. OCR undo сохраняет bubble snapshots, но восстановление зависит от того, что соответствующая серия/страница существует в текущей библиотеке. Журнал локальный; серверная синхронизация не добавлялась. Обученная visual model/checkpoint/ONNX по-прежнему отсутствуют; четыре страницы «Некроманта» не размечены.

Следующий этап: проверить полный CI v1.10.11; затем реализовать безопасный undo/redo для простых подтверждённых записей памяти/персонажей/реплик и OCR correction с точными обратными операциями, не добавляя общий произвольный исполнитель. Затем сквозные сценарии agent tool planner + archive round-trip. Не выпускать сборку пользователю до полного master prompt.


Проверка C15: Ubuntu CI run 51109410824 на HEAD c3b39b1 завершился SUCCESS: TypeScript, OCR tests, dataset tests, agent tools, memory/archive и action-log tests. Windows run 51109410849 на том же HEAD ещё выполняет установку Electron и далее должен пройти Qwen runtime test и NSIS build; окончательный статус пока не подтверждён.


## 2026-12-22 — Этап C16: ограниченная отмена/повтор действий памяти

Исходный HEAD: c415cd7a058c261e4c61e685bcea55435de7fade, version 1.10.11. C15 Windows CI run 51109905482 завершился SUCCESS: Qwen grammar tool-routing smoke test, type-check, OCR tests, dataset tests и NSIS installer build прошли. Release steps были skipped, так как push был не по тегу; артефактов в Actions нет.

C16 / v1.10.12 добавляет allowlisted undo snapshots для подтверждённых добавлений заметок, карточек персонажей и реплик, а также смены настроек агента. Undo удаляет только объект по стабильному ID; redo возвращает исходный объект с проверкой на дубликат. Снимки остаются в журнале действий и архиве .mangaai v2. Добавлены UI-команды отмены/повтора и проверки структуры.

Ограничения: не добавлена отмена удаления уже существующих записей, OCR corrections, missed bubbles, импорта архива и изменения страниц. OCR undo/redo остаётся отдельным механизмом. Не заявлять универсальную отмену. CI для v1.10.12 ещё не выполнен.


## 2026-12-22 — Этап C17: редактор подтверждённой ручной разметки

C16 validation fix: package.json содержал лишний буквальный \n после JSON, из-за чего npm install завершался EJSONPARSE. После исправления package.json установка зависимостей прошла, затем TypeScript обнаружил один оставшийся буквальный \n в MangaAIWorkspace.tsx; он исправлен в коммите 08ef2dbe84ad33ba3527e13f07d07bb5aa16a972. Windows CI по этому HEAD ещё выполняется.

C17 / v1.10.13: в BubbleTrainingWorkspace добавлен повторный вход в ранее сохранённую область, центрирование viewport на её координатах исходной страницы, редактирование полигона/типа/транскрипции/speaker/person и обновление по стабильному ID без дубликатов. Добавлены отмена правки и явное удаление. Список аннотаций показывает все области выбранной серии.

Текущий tile viewer уже имел 1x/2x/3x zoom, вертикальный шаг 75% (25% overlap), исходные normalized coordinates и export pack. Четыре страницы «Некромант» зарегистрированы в demoSeries и в training/sources/necromant-pages.json. Их split_group — одна серия; не делить страницы между train/validation/test.

Ограничение: это инструмент ручной разметки, не автоматическая генерация ground truth. На данный момент страницы не размечены, модель не обучалась. Перед training нужны подтверждённые транскрипции/полигоны и дополнительные независимые split_group.

C17 refinement: when editing an existing annotation, preserve its original createdAt and do not append a second confirmedExamples record. Only a newly created annotation adds a new confirmation example. Commit: 3e5a389cfbb44d98da6f3219f97b634020fa7975.


## 2026-12-22 — Этап C18: строгий gate готовности датасета / v1.10.14

Проверка C17 CI: AI test run `51113231218` завершился SUCCESS; Windows run `51113231302` на момент проверки находился на сборке NSIS после успешных prefetch моделей, Qwen tool-routing smoke, TypeScript, OCR и dataset checks. Финальный Windows conclusion ещё ожидался.

Аудит выявил расхождение: `train_shared_model.py` требует минимум три независимых `split_group`, но `scripts/validate-manga-ai-dataset.mjs` ранее выставлял `trainable: true` при любом одном подтверждённом тексте. Это позволяло отчёту назвать набор готовым, хотя training script затем гарантированно отказывал.

Исправление v1.10.14:
- Валидатор считает `trainable_samples` только для `confirmed` + `source.confirmed_by_user=true` и непустого текста либо `region.kind=face`.
- Считает независимые `split_group` среди этих samples; `trainable=true` только при наличии минимум трёх групп.
- Face-only примеры учитываются как обучающие визуальные samples; число `confirmed_transcripts` остаётся отдельной метрикой.
- При нуле trainable samples или менее трёх независимых групп процесс завершается кодом 3 и печатает `NOT TRAINING READY`.
- Тесты покрывают split leakage, неподтверждённые predictions, одну группу, три группы и face-only примеры.

Коммиты: validator `3fe22088b6f1b11e57fac8623529379fc919ece0`; tests `75c7fbec2705ec01514dadd6c384c445432e5024`; version bump `e8fef997808d3f989ca90c55737734ac1579da15`. Production OCR/TTS не менялись.

Ограничения: четыре страницы «Некроманта» составляют одну split_group и не могут самостоятельно обеспечить train/validation/test. Ручных подтверждённых аннотаций пока нет. Ни checkpoint, ни ONNX, ни held-out метрики не созданы. Следующий этап — проверить C18 CI и добавить воспроизводимый end-to-end тест `annotation pack → human importer → dataset validator`, включая сохранение group ID и неподтверждённого статуса teacher proposals. Не создавать фиктивные annotations.


## 2026-12-22 — Этап C19: проверка целостности и структуры .mangaai / v1.10.15

Аудит `src/utils/mangaAiArchive.ts` показал, что archive validator уже проверяет manual annotations, action log, OCR undo/redo и agent settings, но отдельного регрессионного тестового файла для архива не было. Добавлен `tests/manga-ai-archive.test.ts`:
- успешная проверка checksum v2 и отказ при изменённом payload;
- отказ при координатах полигона вне нормализованного диапазона [0,1];
- отказ при неизвестном типе undoData;
- совместимость legacy v1 без v2 checksum.

`package.json` version 1.10.15; `test:ai-agent` теперь включает archive tests. Commit теста `56f01dc90092fd4f56d07a3d3b5406fe012ade31`; package/version `8f9f9c5ffbe12237e21660237299308ade6af1b2`.

В репозитории уже присутствует Python round-trip test `test_annotation_pack_runs_through_dataset_validator`: synthetic pack → importer → validator. Он использует три независимые тестовые группы и не добавляет фиктивные реальные annotations в пользовательский dataset.

CI C18 для предыдущего HEAD был отменён новым push до завершения NSIS build; не считать его успешным. Для C19 нужно проверить свежие AI и Windows runs. Ограничения visual AI прежние: реальные страницы не размечены, checkpoint/ONNX/held-out metrics отсутствуют. Не выпускать промежуточную сборку.


## 2026-12-22 — Этап C20: идемпотентный импорт истории диалога / v1.10.16

Аудит сквозного импорта .mangaai обнаружил дефект: при каждом повторном импорте история диалога добавлялась повторно, потому что импорт создавал новые UUID и заменял исходные временные метки текущим временем. Это могло многократно дублировать одни и те же сообщения при восстановлении архива.

Исправление:
- Импорт сохраняет исходные ID и createdAt сообщений; для старых записей без ID создаётся детерминированный fallback ID.
- Добавлено объединение истории по стабильному ID (или legacy ключу role/time/text) без повторного добавления уже импортированных сообщений.
- Добавлены регрессионные тесты повторного импорта и legacy-записей.
- Версия приложения повышена 1.10.15 → 1.10.16.

Изменения не затрагивают OCR, TTS, обучение, Qwen runtime или production visual inference. Реальная visual AI по-прежнему не обучена; checkpoint/ONNX и held-out evaluation отсутствуют. Windows installer не подтверждён.


## 2026-12-22 — Этап C21: запрет teacher proposals как ground truth / v1.10.17

Повторный аудит обучения выявил обход C18 gate: validator и trainer доверяли паре transcript.status=confirmed + source.confirmed_by_user=true, но отдельно не запрещали source.kind=teacher_proposal. Импортёр штатно сбрасывает такое подтверждение, однако вручную изменённый/поступивший извне manifest мог ошибочно превратить teacher prediction в обучающую метку.

Исправление:
- Dataset validator теперь отклоняет teacher_proposal, если он помечен как confirmed или confirmed_by_user=true, и никогда не засчитывает его в trainable samples.
- Trainer дополнительно исключает teacher_proposal из supervised rows даже при forged confirmation flags.
- Добавлен regression test для поддельного подтверждения teacher proposal.
- Версия приложения повышена 1.10.16 → 1.10.17.

Это защита качества данных, не обучение модели. Четыре страницы «Некромант» остаются одной неразмеченной split_group; подтверждённых multi-group annotations, checkpoint/ONNX и held-out evaluation нет. Production OCR/TTS не менялись.


## 2026-12-22 — Этап C22: отдельный held-out test pass в trainer / v1.10.18

В training/train_shared_model.py checkpoint выбирался по validation loss, но тестовая группа после разбиения вообще не проходила inference: training-report фиксировал test_status=NOT_EVALUATED. Это оставляло held-out группу лишь формально выделенной.

Исправление: после обучения trainer загружает лучший validation checkpoint, выполняет отдельный no-grad проход по test split, считает общий multitask loss и записывает held_out_test_loss и held_out_test_samples в checkpoint metadata и training-report.json. Test split не используется для обучения и выбора checkpoint. Статус теперь EVALUATED_LOSS_ONLY.

Ограничение: loss-only оценка не заменяет CER/WER, детекционные метрики, speaker/person metrics и регрессионный набор; ONNX экспорт и application inference не реализованы/не проверены этим этапом. Реальное обучение не запускалось — нет подтверждённого датасета. Версия 1.10.17 → 1.10.18.


## 2026-12-22 — Этап C23: held-out OCR и multitask метрики / v1.10.19

После C22 test split оценивался только общим loss. Добавлен `training/evaluation_metrics.py`: Unicode character edit distance/CER с нормализацией регистра и пробелов, greedy CTC decode (blank=0), бинарный mask IoU и helper accuracy с явным количеством меток. Trainer теперь считает на независимом test split после загрузки checkpoint, выбранного по validation loss: CER, mask IoU, region-kind accuracy, speaker/person accuracy только по confirmed IDs, а также sample counts. Если speaker/person в test не размечены, соответствующая accuracy остаётся null, без фиктивных значений. Checkpoint и report сохраняют `held_out_metrics`, статус `EVALUATED_WITH_TASK_METRICS`.

Добавлен `tests/test_manga_ai_evaluation_metrics.py` на Unicode edit distance/CER, normalization, пустой transcript, CTC blank/repeat collapse, mask IoU и accuracy shape/count. Обновлены training README и CHANGELOG. Версия 1.10.18 → 1.10.19. Production OCR/TTS не менялись.

Текущий этап committed в GitHub, но C23 AI CI/Windows build ещё не проверены. Не запускать training на неподтверждённых изображениях и не заявлять production readiness: реальных annotations из 3+ независимых split_group пока нет; checkpoint/ONNX/parity/application visual inference отсутствуют. Следующий шаг: проверить C23 CI и test metrics на synthetic unit cases, затем аудит ONNX export/parity (не включать ONNX в приложение без корректной parity и quality gate). Не выдавать промежуточную сборку.


## 2026-12-22 — Этап C24: ONNX export/parity harness / v1.10.20

Проверен C23 HEAD: AI Tests run 51119211956 (run 130) SUCCESS. Windows installer run 51119212029 (run 533) ещё выполнялся; artifact/release пока не подтверждены.

Добавлен `training/export_onnx_and_check_parity.py`: checkpoint → `MangaNet` → ExportOutputs (пять tensor outputs mask/kind/text/speaker/person) → ONNX opset 17 → ONNX checker → CPUExecutionProvider ONNX Runtime сравнение с PyTorch на batch=1 zero input и batch=2 seeded random input. Проверяются формы и atol/rtol, формируется parity JSON. Добавлен unit test `tests/test_manga_ai_onnx_export_contract.py` на tensor tuple и размеры выходов. Обновлены training README и CHANGELOG. Версия 1.10.19 → 1.10.20.

Важно: parity script на реальном checkpoint не запускался — confirmed dataset из 3+ независимых split_group и trained checkpoint отсутствуют. Экспортёр не добавлен в desktop build, visual model не включена в production OCR, не заявлять OCR quality/готовность. Production OCR/TTS не менялись.

Следующий шаг: дождаться C24 AI CI и Windows build; проверить результат unit tests, installer artifact. Затем audit schema/decoder consistency (training alphabet vs app expected text labels), training checkpoint metadata/versioning, ONNX dynamic axes and runtime compatibility. После этого обеспечить тесты/документацию pipeline, но не fake train. Реальное visual AI обучение требует подтверждённой ручной разметки; не создавать labels из teacher/OCR predictions. Не выдавать промежуточную сборку.


## 2026-12-22 — Этап C24.1: import compatibility fix / v1.10.21

При проверке нового ONNX contract test выяснилось, что `training/train_shared_model.py` импортировал `evaluation_metrics` только как локальный script module. Новый тест импортирует `training.train_shared_model` как пакет, где такой импорт без training/ в sys.path может падать. Добавлен узкий fallback: сначала standalone `evaluation_metrics`, затем `training.evaluation_metrics`. Training/model logic не менялись. Удалены unused imports в ONNX contract test. Версия 1.10.20 → 1.10.21; CHANGELOG обновлён.

C24 AI workflow run 51119834027 и Windows run 51119834136 на последнем просмотре pending; пока нет результата. Следующий шаг — проверить CI после C24.1, далее audit text alphabet/CTC, dynamic ONNX axes and checkpoint metadata. Не запускать обучение без confirmed annotations 3+ split groups, не включать visual model в production OCR и не выдавать промежуточный build.


## 2026-12-22 — Этап C25: strict CTC alphabet validation / v1.10.22

В training/Samples.__getitem__ transcript encoder раньше молча пропускал символы вне фиксированного CHARS. Это могло незаметно превратить подтверждённую вручную строку в другую supervised label. Добавлена `encode_transcript(text, sample_id)`: проверяет полный текст, выдаёт ValueError с sample_id и unsupported glyphs; символы больше не выкидываются тихо. Добавлен test для Russian round-trip и unsupported Latin phrase. Обновлены README и CHANGELOG, версия 1.10.21 → 1.10.22. Модель и production OCR/TTS не менялись.

C24.1 Windows run 51119963250 был отменён новым push до сборки; это не build failure и не success. AI workflow для C24.1 также cancelled как superseded. Проверить актуальные CI на C25 HEAD. Следующий шаг: аудит text metric aggregation (CER по каждому sample vs global total), checkpoint metadata/ONNX alphabet agreement, ONNX parity shape tests. Не запускать обучение без verified multi-group annotations и не выдавать interim installer.


## 2026-12-22 — Этап C26: corpus-weighted held-out CER / v1.10.23

CER в C23 trainer усреднял по sample-level rates; короткие и длинные транскрипции получали одинаковый вес. Исправлено: `character_error_counts()` возвращает Levenshtein edit count и normalized reference character count, trainer агрегирует их по test split и считает sum(errors)/sum(reference chars). В отчёт и checkpoint добавлены `character_errors` и `reference_characters`. Добавлен weighted aggregation test, исправлен ожидаемый denominator. Обновлены README, CHANGELOG, версия 1.10.22 → 1.10.23. Model architecture/production OCR/TTS не изменялись.

C25 AI/Windows workflows отменялись при последовательных push; актуальный workflow на C26 HEAD надо проверить, cancellation — superseded status, не pass/fail. Следующий шаг: test report schema и empty-reference behavior; audit checkpoint alphabet and ONNX export metadata parity. Не объявлять модель обученной без human-confirmed multi-group dataset; не выдавать interim build.


## 2026-12-22 — Этап C27: AI evaluation tests подключены к CI / v1.10.24

Проверил `.github/workflows/ai-tests.yml`: workflow запускал py_compile для importer/trainer и unittest importer, но новые evaluation metrics и ONNX contract tests не выполнялись. Добавлены py_compile для `training/evaluation_metrics.py` и `training/export_onnx_and_check_parity.py`, а также unittest discovery для `test_manga_ai_evaluation_metrics.py` и `test_manga_ai_onnx_export_contract.py`. Версия 1.10.23 → 1.10.24, CHANGELOG обновлён. Это CI-only изменение; production OCR/TTS и архитектура модели не менялись.

Следующий шаг: дождаться workflow C27 и устранить только подтверждённые тестами ошибки. Затем review report edge cases, ONNX parity inputs/checkpoint metadata and dataset split constraints. Не объявлять model trained/production ready без реальных подтверждённых annotations из 3+ независимых split_group. Не выдавать промежуточный installer.


## 2026-12-22 — Этап C28: CTC target length guard / v1.10.25

Аудит trainer выявил: при `CTCLoss(zero_infinity=True)` target text длиннее доступной временной последовательности мог silently дать нулевой text loss. MangaNet downsample ×16, поэтому для image_size=256 text branch выдаёт 16 time steps. Добавлена `validate_ctc_lengths()` и вызов перед CTC loss на train/validation и held-out test. Превышение приводит к ValueError, а не пропуску text learning. Добавлен test для valid/invalid target lengths. README/CHANGELOG/package version обновлены 1.10.24 → 1.10.25. Архитектура и production OCR/TTS не менялись.

C27 AI/Windows workflow runs cancelled due newer pushes (not actual failed tests). C28 CI needs checking. Следующий шаг: проверить output sequence length against ONNX parity contract; уточнить validation error labels currently indexes per batch; optionally improve error to include sample IDs if carried through collate, but do not expand refactor. Затем checkpoint/report schema and ONNX metadata. No approved confirmed annotations or trained checkpoint; don't integrate visual model or provide interim build.


## 2026-12-22 — C30: Исправление SyntaxError trainer import / v1.10.27

На C29 HEAD AI CI run 51121193435 завершился failure в шаге `python -m py_compile training/import_human_annotations.py training/train_shared_model.py`. Лог показал, что строка fallback import в `training/train_shared_model.py` содержала буквальные `\\n` внутри Python-кода (`try:\\n ...`), поэтому возникал `SyntaxError: unexpected character after line continuation character`. Исправлен только этот import-блок на обычные реальные строки `try / except ModuleNotFoundError`; training/model logic не менялась. Version 1.10.26 → 1.10.27, CHANGELOG обновлён. Следующий шаг: дождаться AI CI и Windows workflow на v1.10.27, затем продолжить аудит checkpoint/report и ONNX parity. Визуальная модель не обучена, human-confirmed annotations из 3+ независимых split_group всё ещё нет; не подменять labels teacher output и не выдавать промежуточный installer.

Дополнительно в ходе проверки перед повторным запуском CI обнаружены аналогичные literal `\\n` и `\\"` артефакты в `tests/test_manga_ai_evaluation_metrics.py`; восстановлены реальные переносы строк и кавычки, чтобы Python unittest мог импортировать тестовый модуль. Это тестовый файл, production-код не затрагивался. Из-за новых последовательных push CI run 177 и Windows run 581 отменены как superseded; нужен запуск/проверка свежих workflow на текущем HEAD, pass пока не подтверждён.


## C31 — CI failure root cause and test syntax repair / v1.10.28

На v1.10.27 AI Tests run 184 (job 157870230556) завершился failure: TypeScript/lint, OCR tests, AI dataset/agent tests прошли; ошибка в unittest discovery `test_manga_ai_evaluation_metrics.py`, строка 18 — `SyntaxError: unterminated string literal`, потому что нормализационный тест содержал физический newline внутри quoted string. Исправлено на literal `\\n`, сохраняющий задуманный тест whitespace normalization. Version 1.10.27 → 1.10.28, CHANGELOG обновлён. Production code и trainer logic не менялись. Следующий шаг — проверить CI на v1.10.28, после успешных тестов аудит ONNX/checkpoint consistency. Windows run 587 ещё был in_progress на момент проверки; не считать его успехом до завершения.


## C32 — ONNX checkpoint metadata contract validation / v1.10.29

Проверил trainer checkpoint schema и ONNX exporter. Exporter раньше брал `speaker_ids`, `person_ids`, `image_size`, `state_dict`, но не проверял наличие/согласованность `kind_labels`, CTC `alphabet` и `architecture`; mismatch мог привести к неверному decoder contract или неясному export failure. Добавлены fail-fast проверки required metadata, exact region-kind order, CTC alphabet equality с `CHARS`, architecture `MangaNet-shared-v1`, image_size divisible by encoder factor 16 и strict state_dict load. Добавлены unit tests на checkpoint metadata и размеры text/kind heads. Версия 1.10.28 → 1.10.29; production OCR/TTS не менялись. Следующий шаг: свежий CI; затем test actual ONNX parity only if approved trained checkpoint exists. Human-confirmed independent multi-group dataset и trained visual checkpoint пока отсутствуют.


## 2026-12-22 — C33 / Python ML test dependencies in CI (v1.10.30)

Latest C32 AI Tests run 195 (GitHub run 51122634170, job 157872020982) failed after TypeScript/lint, OCR, dataset and agent tests passed. Exact cause: `test_manga_ai_evaluation_metrics.py` imports `training.train_shared_model`, which requires numpy; exporter tests also need Pillow, PyTorch, ONNX and ONNX Runtime. The workflow had only Python 3.11, no ML dependencies. Updated `.github/workflows/ai-tests.yml` to install `numpy pillow torch onnx onnxruntime` before Python tests. Version 1.10.29 → 1.10.30; CHANGELOG updated. No trainer/model logic, production OCR or TTS changed. Fresh AI and Windows workflows must complete before declaring success. Next audit is training/evaluation report and decoder/export contract, while dataset/checkpoint still remain absent; no fake labels, no production model integration, no intermediate installer.


## 2026-12-22 — C34 / CTC repeated-label alignment guard / v1.10.31

Проверка C33: AI Tests run 200 (51123117372) и Windows Installer run 603 (51123117760) завершились `cancelled`, поэтому pass/build success не подтверждены. Продолжен аудит trainer: прежний CTC guard сравнивал только число символов с числом time steps, но CTC требует дополнительный blank между одинаковыми соседними labels. При image_size=256 доступно 16 шагов; строки с повторами могли иметь невозможное выравнивание и терять text loss через `zero_infinity=True`. `validate_ctc_lengths()` теперь учитывает repeated-label blanks, получает flattened targets и sample IDs в train/validation и held-out test. Добавлен regression test для feasible/infeasible границ. Version 1.10.30 → 1.10.31. Архитектура, production OCR/TTS и UI не менялись. Требуется свежий CI; visual checkpoint/data readiness без изменений.


## 2026-12-22 — C35 / evaluation metrics CI corrections / v1.10.32

CI run 51123913199 exposed three issues in Python evaluation tests: binary_mask_iou advertised array-like support but compared nested Python lists directly to float; CER fixture expected punctuation to be ignored although normalize_text only lowercases/collapses whitespace; whitespace test used literal backslash+n instead of an actual newline. Fixed IoU conversion using numpy.asarray after tensor conversion, corrected CER expectation to 1/6 (punctuation remains part of CER), and corrected the fixture newline. Earlier 33 Node agent tests passed in this run. Version 1.10.31 → 1.10.32. Production OCR/TTS and model architecture unchanged. Fresh CI required.


## 2026-12-22 — C36 / strict CTC decoder class contract / v1.10.33

Static audit found greedy_ctc_decode silently ignored class indices greater than alphabet length. Although a correctly matched MangaNet head should not emit such indices, this could hide output-head/alphabet contract mismatches during evaluation and make CER look artificially better. Decoder now raises ValueError for indices outside [0, len(alphabet)] (0 remains blank); normal repeated-label collapse and blank separation are unchanged. Added regression coverage. Version 1.10.32 → 1.10.33. AI CI 51124627913 was still running when inspected; its latest observed Node checks passed and Python dependency setup was in progress. Windows Installer 51124625571 pending. No production OCR/TTS or model architecture changes.


## 2026-12-22 — C37 / train-only identity label dictionaries / v1.10.34

Продолжен аудит train/validation/test и ONNX контракта. Найдена утечка метаданных: speaker_ids/person_ids формировались по всем подтверждённым rows до обучения, включая validation и held-out test. Это позволяло held-out identity влиять на размер выходных голов и индексы классов, хотя веса на них не обучались. Добавлен build_label_maps(rows), вызываемый только с parts["train"]; identity, встречающиеся только в validation/test, остаются неизвестными (-1) и не входят в accuracy denominator. Добавлены тесты на исключение held-out identity и неподтверждённых меток; AI CI запускает новый unittest. Версия 1.10.33 → 1.10.34. Архитектура, OCR/TTS и production UI не менялись. Следующий шаг — проверить свежие AI/Windows workflows, затем продолжить аудит inference postprocessing/region mask contract. Подтверждённого multi-group human dataset и trained visual checkpoint всё ещё нет; обучение/production интеграция не заявляются.


## 2026-12-22 — C38 / ONNX package import and mask metric threshold / v1.10.35

Проверка C36 AI CI run 51124970472 завершилась failure: все предыдущие Node/OCR/AI dataset/agent тесты прошли (33 agent tests и 11 evaluation tests), но ONNX contract unittest не смог импортировать `training.export_onnx_and_check_parity`, поскольку exporter импортировал только top-level `train_shared_model`. Добавлен такой же fallback на `training.train_shared_model`, как в trainer. В ходе аудита метрик также найдено, что trainer передавал raw BCEWithLogits mask logits в IoU с threshold=0.5, хотя этот threshold относится к probability; теперь применяется sigmoid перед IoU. Добавлен regression test для порога. Version 1.10.34 → 1.10.35. C37 train-only speaker/person dictionaries сохранены; его AI run 51125643555 ожидает/перезапускается после C38 push. Архитектура и production OCR/TTS не менялись. Следующий шаг: подтвердить AI CI, включая новые C37/C38 тесты, проверить Windows installer workflow/artifact, затем продолжить audit inference region-mask postprocessing. Нет approved multi-group human corpus и trained checkpoint; не запускать обучение на непроверенных метках.


## 2026-12-23 — v1.14.0: исправление запуска чата и автоматическая озвучка

Репозиторий: `annot90-ship-it/Manga`, ветка `main`.

- По скриншоту пользователя установлено сообщение `Cannot find module 'shebang-regex'` из цепочки `cross-spawn`. Причина на уровне поставки: модуль присутствовал в дереве runtime-зависимостей, но не был гарантированно включён в packaged app.
- `package.json`: версия 1.13.0 → 1.14.0; `shebang-regex ^3.0.0` добавлен в прямые dependencies; в build.files явно включены `cross-spawn`, `shebang-command`, `shebang-regex`.
- `src/components/MangaAIWorkspace.tsx`: чат использует существующий Silero API `speakSingleBlockAwaitable`; добавлена сохраняемая локально настройка автоозвучки, включена по умолчанию. Используется нейтральный профиль рассказчика и только русский язык. Ответ остаётся видимым в переписке.
- `.github/workflows/build.yml`: добавлены проверки разрешения runtime dependencies перед сборкой и внутри распакованного Windows-приложения после сборки.
- OCR, логика агента, TTS engine, профили голосов и озвучивание манги не изменялись.
- Микрофонный STT не реализован: локальный движок распознавания речи в текущем исходном коде не найден. Не использовать Web Speech API как «офлайн» замену без отдельного решения и проверки приватности.
- Следующий шаг: дождаться Windows workflow для v1.14.0; проверить type-check, тесты, создание installer/ZIP, smoke-test модулей в `win-unpacked`, публикацию Release assets. Если CI упадёт — исправлять только причину по логу, затем повторно собрать.



## 2026-12-23 — v1.15.0: Colab private clone and annotation export mismatch

Пользователь сообщил о двух последовательных проблемах при запуске Colab: Git не мог клонировать приватный Manga без Username prompt, затем importer отверг загруженный ocr-corrections.json с сообщением Input must contain images[] and annotations[].

Проверка исходников установила:
- ocr-corrections.json экспортируется из src/utils/ocrCorrectionsStore.ts и содержит OCR-справочники, шаблоны рамок, ignored regions и pageSnapshots. Он не хранит исходные изображения страниц и не является supervised annotation pack.
- Правильный экспорт уже реализован в src/components/BubbleTrainingWorkspace.tsx: **Обучение → Облачка → Экспорт датасета (.json)** создаёт Manga-AI-annotations-YYYY-MM-DD.json, формат manga-ai-annotation-pack, массивы images[] и annotations[]; оригинальные изображения страниц вкладываются в images[].data_url.
- training/import_human_annotations.py уже поддерживает embedded PNG/JPEG/WebP, проверяет MIME/signature, размеры изображений, безопасные относительные пути и переводит pixel polygons в нормализованные координаты. Не требовалось менять importer data mapping или модель.

Изменения:
- training/MangaSegNet_Colab.ipynb: исправлена авторизация clone/pull приватного main через runtime hidden input getpass и временный GIT_ASKPASS; токен не хранится в notebook source и очищается после Git операции. Добавлен preflight JSON и точная подсказка, что загружать.
- training/import_human_annotations.py: добавлено отдельное диагностическое сообщение для ocr-corrections.json и ясная инструкция для прочих неподходящих файлов.
- tests/test_manga_ai_importer.py: добавлен regression test для legacy OCR corrections backup.
- tests/manga-ai-colab-notebook.test.mjs: добавлены assertions для GIT_ASKPASS, getpass, правильного формата и распознавания ocr-corrections.
- Обновлены training/README.md, training/ANNOTATION_FORMAT.md, MANGA_AI_MASTER_PROMPT.md, AI_HANDOFF_PROMPT.md, этот журнал и CHANGELOG.md.
- Версия приложения 1.14.0 → 1.15.0.

Границы: не менялись production OCR, TTS, ручная разметка UI, schema, trainer, model architecture, segmentation pipeline или ONNX runtime. OCR snapshots и AI predictions не повышаются до confirmed ground truth. Никакая обученная модель не создавалась.

Проверки в этом этапе: статическая сверка export UI ↔ importer и добавление CI regression tests. Удалённый GitHub Actions run для нового HEAD должен подтвердить тесты/сборку; пока CI не завершён, не заявлять, что тесты прошли. Следующий шаг — пользователь загружает правильный Manga-AI-annotations-*.json в Colab; затем анализируем реальное число подтверждённых областей и независимых split_group перед обучением.



## 2026-12-23 — единый пакет Manga AI v1.16.0

- Сохранение подтверждённой области отправляет исходную страницу и полигон в общий training manifest через существующий `/api/manga-ai/training/import-pack`.
- Подтверждённые текст и говорящий обновляют структурированную память агента.
- Экспорт включает `images`, `annotations`, `agentMemory`, `ocrCorrections`, `manualAnnotations`; импорт восстанавливает дополнительные данные и объединяет их по ID.
- CI и Windows installer должны быть проверены на новом commit; без успешного artifact сборка не считается готовой.
