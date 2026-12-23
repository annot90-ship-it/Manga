# Формат ручной разметки Manga AI

Входной JSON для training/import_human_annotations.py содержит массивы images и annotations.

Пример:
{
  "images": [
    {
      "id": "page-001",
      "file_name": "pages/page-001.png",
      "width": 1200,
      "height": 1800,
      "split_group": "book-01/chapter-01"
    }
  ],
  "annotations": [
    {
      "id": "region-001",
      "image_id": "page-001",
      "kind": "speech_bubble",
      "polygon": [[100, 120], [520, 120], [520, 360], [100, 360]],
      "text": "Подтверждённая русская реплика.",
      "confirmed_by_user": true,
      "source_kind": "user_annotation",
      "source_reference": "manual-review-001",
      "speaker": {"kind": "character", "id": "character-01", "status": "confirmed"},
      "person": {"id": "character-01", "status": "confirmed", "age_category": "unknown"}
    }
  ]
}

## Какой файл экспортировать из Manga

Для Google Colab используйте **Обучение → Облачка → Экспорт датасета (.json)**. Имя файла: **Manga-AI-annotations-YYYY-MM-DD.json**; корневой формат: manga-ai-annotation-pack, поля: images[] и annotations[]. Изображения страниц встроены в images[].data_url.

Файл ocr-corrections.json — отдельная резервная копия справочников и OCR-снимков. Он не является обучающим пакетом и не содержит исходные страницы с подтверждёнными полигонами.

## Обязательные правила

- Координаты полигонов задаются в пикселях исходного изображения; импортёр переводит их в диапазон [0,1].
- split_group — стабильный ID книги/главы. Все страницы одной группы остаются в одном split.
- confirmed_by_user=true разрешён только для ручной аннотации/исправления/импорта, который действительно проверил человек.
- teacher_proposal всегда остаётся prediction, даже если в JSON ошибочно выставлено подтверждение.
- Неподтверждённый текст попадает в needs_review; он не участвует в supervised OCR training.
- Не используйте OCR prediction как user_annotation. Источник должен соответствовать реальному происхождению метки.
- speaker и person необязательны. Не назначайте пол/возраст/личность по догадке; неизвестное оставляйте unknown.

## Импорт и аудит

python training/import_human_annotations.py --input annotations.json --output training/dataset/manifest.jsonl --image-root training/dataset
node scripts/validate-manga-ai-dataset.mjs training/dataset/manifest.jsonl training/dataset

Для обучения необходимо минимум три независимых split_group и подтверждённые транскрипции. Маленький или одноглавный набор полезен для отладки разметки, но не является основанием для production training.


## Экспорт из Manga UI

Ручной редактор в разделе обучения может сформировать единый JSON annotation pack. Для каждой страницы в images[] включаются file_name, исходные width/height, split_group и data_url с исходными байтами изображения (поддерживаются PNG/JPEG/WebP). Импортёр безопасно проверяет MIME/signature, ограничивает размер встроенного изображения, проверяет путь и сохраняет его в --image-root до создания manifest JSONL.

Каждая сохранённая в интерфейсе область получает confirmed_by_user=true только после явного нажатия «Подтвердить область». Полигон экспортируется в пикселях исходной страницы; нормализацию выполняет импортёр. Неподтверждённые OCR/teacher predictions не следует вручную маркировать как user_annotation.


## Единый пакет программы и Manga AI (v1.16.0)

Формат обмена — `manga-ai-annotation-pack`, файл `Manga-AI-annotations-YYYY-MM-DD.json`. В одном файле находятся исходные изображения, подтверждённые полигоны и тексты, структурированная память агента (`agentMemory`), OCR-база (`ocrCorrections`) и ручные записи (`manualAnnotations`). Импорт использует общий серверный training manifest. Старый `.mangaai` импорт поддерживается для обратной совместимости.
