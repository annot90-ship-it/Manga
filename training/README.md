# Manga AI training baseline

This is the first executable foundation of the unified model, not a trained checkpoint.

## Human annotation import

Create a JSON file following [ANNOTATION_FORMAT.md](ANNOTATION_FORMAT.md). Keep original page images under the dataset root and use stable book/chapter split_group values.

```bash
python training/import_human_annotations.py --input annotations.json --output training/dataset/manifest.jsonl --image-root training/dataset
node scripts/validate-manga-ai-dataset.mjs training/dataset/manifest.jsonl training/dataset
```

The importer converts pixel polygons to normalized coordinates. Only explicitly user-confirmed manual/imported labels become confirmed. Teacher proposals remain predictions even if a source file mistakenly marks them confirmed. Unconfirmed labels remain review-only.

## Export from the Manga application and Google Colab

For the Colab notebook, use **Training → Bubbles → Export dataset (.json)** in Manga. The downloaded file is named **Manga-AI-annotations-YYYY-MM-DD.json** and has the manga-ai-annotation-pack format with images[] (original page images embedded as data_url) and annotations[] (user-confirmed polygons and labels).

Do **not** upload ocr-corrections.json from the Dictionary/Window Catalog. That file stores OCR correction rules, frame templates, ignored regions and OCR page snapshots; it does not contain the original page images or the manual training polygons. The importer now detects this backup and prints the correct export path.

The Colab notebook requests a GitHub token at runtime through a hidden input when cloning the private annot90-ship-it/Manga repository. Use a fine-grained token restricted to this repository with **Contents: Read-only**. Never paste the token into notebook source or commit it to GitHub.

## Validation and training

Each JSONL row describes one labeled region. See schemas/manga-ai-sample.schema.json. All pages from one book/chapter group must share one split_group. Supervised OCR uses only transcript.status=confirmed and source.confirmed_by_user=true.

```bash
node scripts/validate-manga-ai-dataset.mjs training/dataset/manifest.jsonl training/dataset
python training/train_shared_model.py --manifest training/dataset/manifest.jsonl --root training/dataset --output training/output
```

Training requires Python 3.10+, PyTorch, NumPy and Pillow; CUDA is recommended. At least three independent split_group values are required. The shared encoder has region-mask, region-kind, Russian CTC text, speaker and person heads. It is a compact baseline, not production quality. Held-out test evaluation and ONNX export remain mandatory before application integration.

## Current data limitation

The repository audit found screenshots and OCR correction rules, but no verified multi-task annotations. Screenshots are not ground truth by themselves. Do not fabricate labels from OCR predictions. The application remains on its current production OCR until a checkpoint passes test-set and regression evaluation.


## Просмотр узких длинных страниц без растяжения

- Исходную длинную страницу просматривают последовательными увеличенными фрагментами, не растягивая по одной из осей.
- В окне обучения предварительный фрагмент может увеличиваться до 4×, сохраняя исходное соотношение сторон.
- Для training sample полигон применяется к исходному изображению. Crop вписывается в квадрат модели с сохранением пропорций и нейтральными полями; изображение и маска используют одну геометрию преобразования.
- Координаты разметки остаются относительно полной исходной страницы.
- Фрагменты одной страницы остаются в одной split_group и не считаются независимыми страницами для train/validation/test.


## Увеличительный просмотр исходной длинной страницы

В разделе «Облачка» показывается первый лист выбранной манги последовательными фрагментами. Масштаб 1×/2×/3×, переход между фрагментами с перекрытием 25%. Исходник не растягивается и не перезаписывается; координаты разметки должны оставаться относительно полной страницы. Просмотр сам по себе не создаёт подтверждённые аннотации.


## Связь обучения с диалоговой памятью Manga AI

Локальная диалоговая память экспортируется отдельно в `.mangaai`. Она помогает переносить пользовательские указания, справочные записи и историю диалога между установками. Это не обучающие веса и не ground-truth разметка.

В supervised dataset включайте только аннотации, которые пользователь реально проверил и подтвердил. Импорт памяти не должен автоматически добавлять транскрипции, полигоны, speaker IDs или person IDs в тренировочный набор.


## Ручная разметка из интерфейса Manga

1. Откройте раздел обучения → «Облачка» и выберите нужную страницу.
2. Увеличьте фрагмент, поставьте не менее трёх точек по контуру области, выберите тип, подтвердите точный русский текст и говорящего/персонажа из подтверждённой памяти.
3. Нажмите «Подтвердить область». Только после этого аннотация получает user_annotation/confirmed.
4. Нажмите «Экспорт набора разметки». Получится JSON pack с изображениями в base64 и аннотациями в координатах исходных страниц.
5. Прогоните pack через importer и validator:

```bash
python training/import_human_annotations.py --input Manga-AI-annotations.json --output training/dataset/manifest.jsonl --image-root training/dataset
node scripts/validate-manga-ai-dataset.mjs training/dataset/manifest.jsonl training/dataset
```

Импортёр распаковывает embedded PNG/JPEG/WebP в безопасные относительные пути. Для supervised training используйте только подтверждённые пользователем аннотации. Разделяйте книги/главы через split_group; страницы одной главы не должны попадать в разные splits. Не начинайте production training на одном маленьком наборе.


Для слабых компьютеров интерфейс ограничивает общий размер экспортируемых исходных изображений 60 MiB за один pack; импортёр ограничивает каждое изображение 100 MiB и весь pack 150 MiB. Если лимит превышен, разделите разметку по главам.


## Пользовательский набор страниц «Некромант»

Исходники находятся в `Некромант/`; offline app использует статические пути `/training-sources/necromant/`. Реестр: `training/sources/necromant-pages.json`. В приложении выберите серию «Некромант» и страницу 1–4.

Для просмотра используйте существующий увеличительный просмотр 1×/2×/3× с перекрытием 25%. Он показывает последовательные вертикальные фрагменты и сохраняет пропорции. Не масштабируйте изображение независимо по X/Y. Полигоны привязываются к полной исходной странице.

Эти четыре файла — только source images. Они не содержат подтверждённых аннотаций. Не запускать supervised training, пока пользовательские полигоны/тексты и, где известно, speaker/person IDs не будут проверены и подтверждены. Не разделять страницы одного source group между разными splits.


## Held-out test pass (C22)

The trainer selects the checkpoint using validation loss only, then reloads that selected checkpoint and performs one no-gradient pass over the independent test split. It stores `held_out_test_loss` and `held_out_test_samples` in both the checkpoint metadata and `training-report.json`, with `test_status: EVALUATED_LOSS_ONLY`. The test split is not used for optimization or checkpoint selection. This is a loss-only measurement, not an OCR accuracy or production-quality claim; character error rate, region metrics, speaker/person metrics, ONNX export and application inference tests remain required.


## Held-out task metrics (C23)

After selecting and reloading the best checkpoint by validation loss, the trainer evaluates the independent test split without gradients and reports:

- character_error_rate: character-level Levenshtein error after lowercase/whitespace normalization, decoded by greedy CTC (class 0 is blank).
- region_mask_iou: mean binary IoU between predicted mask probabilities (sigmoid of model logits, threshold 0.5) and ground-truth masks.
- region_kind_accuracy: accuracy for the nine region labels, including separate glyph contours and ignored regions.
- speaker_accuracy and person_accuracy: accuracy only over rows with confirmed IDs; report null when that task has no labeled test samples, alongside its sample count.

Metrics are saved as held_out_metrics in the checkpoint and training-report.json; status is EVALUATED_WITH_TASK_METRICS. They are raw held-out metrics, not a production readiness claim. A tiny dataset, absent labels, and the current baseline architecture can produce misleadingly weak or incomplete scores. ONNX export/parity, application inference tests and real confirmed annotations remain required.


## ONNX export and PyTorch parity (C24)

The compact baseline can be exported for a technical runtime check using:

```bash
python training/export_onnx_and_check_parity.py --checkpoint training/output/manga-ai-checkpoint.pt --output training/output/manga-ai-model.onnx
```

The exporter loads the checkpoint's saved speaker/person label counts and image size, wraps the model's five outputs in a fixed tensor tuple, exports ONNX opset 17, runs ONNX checker, then compares CPU ONNX Runtime with PyTorch for zero input (batch 1) and seeded random input (batch 2). It checks output shapes and numerical parity using configurable atol/rtol. A successful run creates a sibling parity JSON report.

This script is not run by the app build and does not provide model weights. ONNX export/parity has not yet been executed on a trained checkpoint because no approved multi-group annotation set or trained checkpoint exists. The unit test checks the output contract only. Parity passing would verify graph/runtime agreement, not visual OCR accuracy or production readiness. Keep visual model out of production OCR until human-confirmed dataset, training, held-out quality thresholds and application regression checks pass.


## CTC transcript alphabet validation (C25)

The training baseline uses a fixed Russian CTC alphabet (`CHARS`). Previously, transcript encoding silently skipped unsupported characters, which could alter a manually confirmed source text without warning. `encode_transcript(text, sample_id)` now checks every lowercased character and raises a clear ValueError containing the sample ID and unsupported glyphs. No character is silently dropped. Review/normalize the annotation manually or extend the model alphabet deliberately before retrying. This is data-integrity validation; it does not change the model architecture or production OCR.


## Corpus-weighted held-out CER (C26)

The trainer reports character error rate as total Levenshtein edits divided by total normalized reference characters across the held-out test transcripts. It does not average per-sample CER, which would give short labels the same weight as long text. `training-report.json` and checkpoint metadata include the rate, raw edit count and reference character count. Samples with empty references contribute insertion errors but zero reference characters; when the full test split has no reference characters, report rate falls back to 0 only if there are no errors, otherwise 1.0.


## CTC target length guard (C28)

The current baseline emits a CTC sequence of width `image_size / 16` because its encoder downsamples the input four times by a factor of two. Before computing CTC loss, the trainer checks each encoded target length against the actual output time dimension. If any label is too long, it fails with sample indices rather than allowing `CTCLoss(zero_infinity=True)` to silently contribute zero text loss. For longer text samples, review crop/label segmentation or deliberately change the model sequence design; do not trim confirmed text to fit.


## Полностраничная сегментация MangaSegNet-v1: обучение локально или в Google Colab и офлайн-импорт (C50)

### 1. Подготовка датасета прямо в программе (без терминала)
1. Откройте раздел **Обучение → Облачка** и разметьте страницы минимум из **3 разных манг/серий** (`split_group >= 3`).
2. Отметьте области: обычные облачка, шипастые, рассказчика, системные окна, свободный текст, лица и области для игнорирования (`ignore_region`).
3. Нажмите **«Экспорт набора разметки»** — сохранится файл `Manga-AI-annotations-YYYY-MM-DD.json`.
4. Перейдите в **Обучение → Обучение ИИ** и нажмите **«Импортировать пакет разметки (.json)»**.
   - Сервер выполнит строгую проверку изображений и координат (`training/import_human_annotations.py`, требуется Python + Pillow) и схему (`scripts/validate-manga-ai-dataset.mjs`).
   - В карточке сразу отобразятся количество строк, подтверждённых областей и независимых `split_group`.

### 2. Обучение `MangaSegNet-v1` (локально или в Google Colab)
Самый простой способ без установки PyTorch на ПК — скачать готовый блокнот **`training/MangaSegNet_Colab.ipynb`** (или кнопку **«Скачать блокнот Google Colab (.ipynb)»** в разделе «Обучение → Обучение ИИ»), открыть его в Google Colab с GPU (T4), загрузить ваши `.json` пакеты разметки и получить готовый `manga-ai-seg-model.onnx`.

При импорте пакетов в самой программе по умолчанию включён режим **«Объединить с текущим»**, поэтому разные манги/главы можно загружать по очереди — они не затрут друг друга и накопят нужные `split_group >= 3`.

Локальный запуск в терминале:
```bash
pip install torch numpy pillow onnx onnxruntime
python training/train_shared_model.py \
  --manifest training/dataset/manifest.jsonl \
  --root training/dataset \
  --output training/output \
  --mode segmentation \
  --augment \
  --epochs 30 \
  --batch-size 2 \
  --size 256
```
Флаг `--augment` включает геометрические и яркостные аугментации только на обучающей выборке (`train`): зеркало по горизонтали/вертикали, повороты 90/180/270° и ±15°, масштаб, растяжение/сжатие пропорций, контраст/яркость/шум. Это учит модель узнавать облачка разного размера, формы и ориентации.

### 3. Экспорт в `.onnx` и проверка parity
- **Из интерфейса** (если обучали локально): нажмите **«Экспортировать чекпоинт в .onnx»** — сервер выполнит экспорт, проверит совпадение с PyTorch и автоматически установит модель в локальный каталог читалки.
- **Из Google Colab / терминала**:
```bash
python training/export_onnx_and_check_parity.py \
  --checkpoint training/output/manga-ai-seg-checkpoint.pt \
  --output training/output/manga-ai-seg-model.onnx
```
Скачайте готовый `manga-ai-seg-model.onnx` и загрузите его в программе через **«Импортировать .onnx с диска»**. После этого модель работает на 100% офлайн через встроенный `/ort/` без обращений в интернет.

