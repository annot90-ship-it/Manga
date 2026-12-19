import type { ComicSeries } from '../types/manga';

export const DEMO_SERIES: ComicSeries[] = [
  {
    id: 'user-manga-1',
    title: 'Загруженная манхва',
    nativeTitle: '1.jpg',
    origin: 'manhwa',
    originLabel: 'Манхва',
    direction: 'vertical',
    defaultLang: 'rus',
    description:
      'Исходная длинная страница из файла 1.jpg. Распознавание и озвучка выполняются по фактическому изображению; демонстрационные реплики не подставляются.',
    pages: [
      {
        id: 'user-manga-page-1',
        title: 'Страница 1',
        imageSrc: new URL('../../1.jpg', import.meta.url).href,
        caption: 'Исходное изображение 1.jpg',
      },
    ],
  },
  {
    id: 'test-atlas-26-frames',
    title: 'Тестовый атлас рамок (720×22000)',
    nativeTitle: 'test-manhwa-720x22000.jpg',
    origin: 'manhwa',
    originLabel: 'Тест ИИ',
    direction: 'vertical',
    defaultLang: 'rus',
    description:
      'Синтетическая длинная полоса 720×22000 со всеми 26 типами облачков, плашек, системных окон LitRPG, мелким голубым чатом и логотипами-приманками на машине и одежде.',
    pages: [
      {
        id: 'test-atlas-page-1',
        title: 'Атлас 26 рамок (720×22000)',
        imageSrc: '/test-manhwa-720x22000.jpg',
        caption: 'Все 26 типов окон + тест фильтра логотипов',
      },
    ],
  },
];
