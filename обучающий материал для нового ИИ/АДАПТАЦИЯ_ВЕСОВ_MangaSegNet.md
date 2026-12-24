# MangaSegNet-v1: адаптация pretrained bubble weights

Задача: перенести знание о форме манга-облачков из pretrained YOLO11n в нашу U-Net `MangaSegNet-v1` через distillation с **тайлингом длинных полос** (совпадает с `PageTileSegDataset` и `visualModelInference.ts`).

Источник teacher: `https://huggingface.co/huyvux3005/manga109-segmentation-bubble` (YOLO11n instance segmentation, один класс `balloon`). У исходного checkpoint и датасетов действуют их собственные лицензии; исходная карточка указывает `CC-BY-NC-4.0`, проверьте условия перед коммерческим использованием.

Teacher используется только во время обучения. Итоговый checkpoint содержит только `MangaSegNet-v1` и не требует teacher при inference.

В teacher-масках облачко размечается как `speech_bubble` (класс 1), фон как `0`. Остальные классы (2..9) этим прогоном не обучаются и должны быть дообучены на ваших ручных/проверенных аннотациях.

## Шаг 1. Запуск distillation в Colab с GPU

1. Клонировать/загрузить репозиторий `Manga`.
2. Установить `ultralytics`; PyTorch, Pillow и NumPy должны быть доступны.
3. Положить минимум 3 изображения страниц в `training/bubble_distill/images`.
4. Запустить из корня репозитория:

```bash
python training/adapt_bubble_weights_to_mangasegnet.py \
  --images training/bubble_distill/images \
  --output training/bubble_distill/output \
  --epochs 30 --size 256 --batch-size 4 --overlap 0.25 --val-ratio 0.2
```

Что делает скрипт:
- скачивает/кэширует веса учителя локально (с записью SHA-256) — можно передать свой локальный `.pt` через `--teacher-weights`;
- режет длинные вертикальные полосы манхвы на перекрывающиеся тайлы (без сплющивания);
- делит страницы на `train` и `validation`, сохраняет лучшую эпоху по `val_loss` и считает `speech_bubble` IoU;
- защищает `BatchNorm2d` при `--batch-size 1`.

Результат: `manga-ai-seg-checkpoint.pt`, `pseudo-label-summary.json` и `training-report.json`.

## Шаг 2. Дообучение на своих 10 классах (`--init-checkpoint`)

После получения `manga-ai-seg-checkpoint.pt` его можно использовать как стартовые веса для основного обучения на вашем `Manga-AI-annotations.json` (классы рассказчика, системного окна, шипастых облачков, `ignore_region` и т. д.):

```bash
python training/train_shared_model.py \
  --mode segmentation \
  --manifest training/dataset/manifest.jsonl \
  --root training/dataset \
  --output training/output \
  --init-checkpoint training/bubble_distill/output/manga-ai-seg-checkpoint.pt \
  --augment --epochs 30 --size 256 --batch-size 4
```

Без `--init-checkpoint` обучение как раньше идёт с нуля.

**Статус:** процедура и `--init-checkpoint` готовы в коде, но бинарный checkpoint создаётся только после запуска на GPU с вашими изображениями.