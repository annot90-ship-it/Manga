# MangaSegNet-v1: адаптация pretrained bubble weights

Задача: перенести знание о форме манга-облачков из pretrained YOLO11n в нашу U-Net MangaSegNet-v1 через distillation.

Источник teacher: https://huggingface.co/huyvux3005/manga109-segmentation-bubble (YOLO11n instance segmentation, один класс balloon). У исходного checkpoint и датасетов действуют их собственные лицензии; исходная карточка указывает CC-BY-NC-4.0, проверьте условия перед коммерческим использованием.

Teacher используется только во время обучения. Итоговый checkpoint содержит только MangaSegNet-v1 и не требует teacher при inference.

В teacher-масках облачко размечается как speech_bubble (класс 1), фон как 0. Другие классы нашей модели этим источником не обучаются. Для spiky_bubble, text_glyphs и прочих классов нужны подтверждённые разметки.

## Запуск в Colab с GPU

1. Клонировать/загрузить репозиторий Manga.
2. Установить ultralytics и safetensors; PyTorch, Pillow и NumPy должны быть доступны.
3. Положить минимум 3 изображения страниц в training/bubble_distill/images.
4. Запустить из корня репозитория:

    python training/adapt_bubble_weights_to_mangasegnet.py --images training/bubble_distill/images --output training/bubble_distill/output --epochs 30 --size 256 --batch-size 4

Скрипт скачивает pretrained teacher, создаёт pseudo masks и обучает student. Результат: manga-ai-seg-checkpoint.pt, pseudo-label-summary.json и training-report.json.

**Статус:** это готовая процедура обучения/адаптации, но бинарный checkpoint ещё не обучен. Он создаётся после запуска на GPU с конкретными изображениями. Это не простая конвертация tensor-ов: YOLO и MangaSegNet имеют разные архитектуры. Для production нужна оценка на независимой выборке и ручная проверка масок. Данные Manga109/MS92 сохраняют собственные условия лицензирования.