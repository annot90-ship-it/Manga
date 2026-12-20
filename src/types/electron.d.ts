export {};

declare global {
  const __APP_VERSION__: string;
  interface Window {
    mangaReader?: {
      captureWebview(webContentsId: number): Promise<string>;
    };
  }
}
