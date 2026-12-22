import type { AppSettings } from '../types/manga';

const SETTINGS_STORAGE_KEY = 'mangareader_app_settings_v1';
const CLEAN_VIDEO_MIGRATION_FLAG = 'mangareader_clean_video_v2';

export const DEFAULT_APP_SETTINGS: AppSettings = {
  defaultOcrLang: 'rus',
  defaultDirection: 'vertical',
  pipelineMode: 'fixed',
  contrastMode: 'normal',
  voiceMode: 'auto',
  speechRate: 1.0,
  expressiveMode: true,
  autoSpeakOnCapture: false,
  autoSaveCapturedImages: true,
  videoQuality: '720p',
  videoFps: 30,
  videoBitrateMbps: 2.5,
  burnSubtitlesInVideo: false,
  highlightBubbleInVideo: false,
  readingMode: 'read_and_voice',
  ocrSelectionMode: 'combined',
  detectionEngine: 'classic_ocr',
  showVisualModelOverlay: true,
  autoReadLines: false,
  showSubtitles: false,
  highlightCurrentLine: false,
  subtitleFontSize: 18,
  subtitleColor: '#FFFFFF',
  autoScrollEnabled: false,
  autoScrollSpeed: 48,
  autoScrollPausePct: 80,
};

export function loadAppSettings(): AppSettings {
  if (typeof window === 'undefined') {
    return { ...DEFAULT_APP_SETTINGS };
  }
  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_APP_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    const validQualities = new Set([
      '720p',
      '1080p',
      '720p_vertical',
      '1080p_vertical',
      'viewport',
    ]);
    const validFps = new Set([24, 30, 60]);
    const needsCleanVideoReset = !window.localStorage.getItem(CLEAN_VIDEO_MIGRATION_FLAG);
    const loaded: AppSettings = {
      ...DEFAULT_APP_SETTINGS,
      ...parsed,
      ocrSelectionMode:
        parsed.ocrSelectionMode === 'bubbles' ||
        parsed.ocrSelectionMode === 'rectangles' ||
        parsed.ocrSelectionMode === 'combined'
          ? parsed.ocrSelectionMode
          : DEFAULT_APP_SETTINGS.ocrSelectionMode,
      detectionEngine:
        parsed.detectionEngine === 'onnx_segmentation'
          ? 'onnx_segmentation'
          : 'classic_ocr',
      showVisualModelOverlay:
        typeof parsed.showVisualModelOverlay === 'boolean'
          ? parsed.showVisualModelOverlay
          : true,
      burnSubtitlesInVideo: needsCleanVideoReset ? false : Boolean(parsed.burnSubtitlesInVideo),
      highlightBubbleInVideo: needsCleanVideoReset ? false : Boolean(parsed.highlightBubbleInVideo),
      showSubtitles: needsCleanVideoReset ? false : Boolean(parsed.showSubtitles),
      highlightCurrentLine: needsCleanVideoReset ? false : Boolean(parsed.highlightCurrentLine),
      videoQuality:
        typeof parsed.videoQuality === 'string' && validQualities.has(parsed.videoQuality)
          ? (parsed.videoQuality as AppSettings['videoQuality'])
          : DEFAULT_APP_SETTINGS.videoQuality,
      videoFps:
        typeof parsed.videoFps === 'number' && validFps.has(parsed.videoFps)
          ? (parsed.videoFps as AppSettings['videoFps'])
          : DEFAULT_APP_SETTINGS.videoFps,
      videoBitrateMbps:
        typeof parsed.videoBitrateMbps === 'number' && Number.isFinite(parsed.videoBitrateMbps)
          ? Math.max(1.5, Math.min(20, parsed.videoBitrateMbps))
          : DEFAULT_APP_SETTINGS.videoBitrateMbps,
      speechRate:
        typeof parsed.speechRate === 'number' && Number.isFinite(parsed.speechRate)
          ? Math.max(0.75, Math.min(1.4, parsed.speechRate))
          : DEFAULT_APP_SETTINGS.speechRate,
      subtitleFontSize:
        typeof parsed.subtitleFontSize === 'number' && Number.isFinite(parsed.subtitleFontSize)
          ? Math.max(12, Math.min(32, Math.round(parsed.subtitleFontSize)))
          : DEFAULT_APP_SETTINGS.subtitleFontSize,
      subtitleColor:
        typeof parsed.subtitleColor === 'string' && /^#[0-9a-f]{6}$/i.test(parsed.subtitleColor)
          ? parsed.subtitleColor
          : DEFAULT_APP_SETTINGS.subtitleColor,
      autoScrollEnabled: Boolean(parsed.autoScrollEnabled),
      autoScrollSpeed:
        typeof parsed.autoScrollSpeed === 'number' && Number.isFinite(parsed.autoScrollSpeed)
          ? Math.max(10, Math.min(500, Math.round(parsed.autoScrollSpeed)))
          : DEFAULT_APP_SETTINGS.autoScrollSpeed,
      autoScrollPausePct:
        typeof parsed.autoScrollPausePct === 'number' && Number.isFinite(parsed.autoScrollPausePct)
          ? Math.max(0, Math.min(100, Math.round(parsed.autoScrollPausePct)))
          : DEFAULT_APP_SETTINGS.autoScrollPausePct,
    };
    if (needsCleanVideoReset) {
      window.localStorage.setItem(CLEAN_VIDEO_MIGRATION_FLAG, '1');
      window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(loaded));
    }
    return loaded;
  } catch {
    return { ...DEFAULT_APP_SETTINGS };
  }
}

export function saveAppSettings(settings: AppSettings): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota errors
  }
}
