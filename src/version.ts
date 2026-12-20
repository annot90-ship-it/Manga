// Единый источник версии для всего интерфейса приложения.
// Значение подставляется во время сборки из package.json (см. vite.config.ts).
export const APP_VERSION: string =
  typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '0.0.0';

export const APP_VERSION_LABEL = `v${APP_VERSION}`;
