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
