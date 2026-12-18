import type { OcrGroupedBlock, VideoFpsOption, VideoQualityPreset } from '../types/manga';
import { drawTileSetRegion, type CanvasTileSet } from './canvasCompositor';
import { acquireTtsAudioTap } from './ttsEngine';

export interface LiveRecorderFrameState {
  canvas?: HTMLCanvasElement | null;
  tileSet?: CanvasTileSet | null;
  visibleNorm: { x: number; y: number; w: number; h: number };
  pageLabel: string;
  activeBlock: OcrGroupedBlock | null;
  highlightBubble: boolean;
  burnSubtitles: boolean;
}

export interface LiveRecorderOptions {
  quality: VideoQualityPreset;
  fps?: VideoFpsOption;
  bitrateMbps?: number;
  viewportWidth?: number;
  viewportHeight?: number;
}

export function resolveVideoDimensions(
  quality: VideoQualityPreset,
  viewportWidth = 1280,
  viewportHeight = 720
): { width: number; height: number } {
  const toEven = (n: number, minVal: number, maxVal: number) => {
    const clamped = Math.max(minVal, Math.min(maxVal, Math.round(n)));
    return clamped % 2 === 0 ? clamped : clamped + 1;
  };
  switch (quality) {
    case '1080p':
      return { width: 1920, height: 1080 };
    case '720p_vertical':
      return { width: 720, height: 1280 };
    case '1080p_vertical':
      return { width: 1080, height: 1920 };
    case 'viewport':
      return {
        width: toEven(viewportWidth, 320, 1920),
        height: toEven(viewportHeight, 320, 1920),
      };
    case '720p':
    default:
      return { width: 1280, height: 720 };
  }
}

export interface LiveSessionRecordingResult {
  blob: Blob;
  mimeType: string;
  durationSec: number;
  thumbnailDataUrl: string;
  transcriptText: string;
}

export async function convertRecordingToMp4(blob: Blob): Promise<Blob> {
  try {
    const resp = await fetch('/api/video/to-mp4', {
      method: 'POST',
      headers: {
        'Content-Type': blob.type || 'video/webm',
      },
      body: blob,
    });
    if (!resp.ok) {
      return blob;
    }
    const mp4 = await resp.blob();
    return mp4.size > 100 ? new Blob([mp4], { type: 'video/mp4' }) : blob;
  } catch {
    return blob;
  }
}

export class LiveSessionRecorder {
  private videoCanvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private blurCanvas: HTMLCanvasElement;
  private blurCtx: CanvasRenderingContext2D | null;
  private recorder: MediaRecorder | null = null;
  private mimeType = 'video/mp4';
  private chunks: BlobPart[] = [];
  private rafId = 0;
  private audioTap: { stream: MediaStream; release: () => void } | null = null;
  private canvasStream: MediaStream | null = null;
  private startTime = 0;
  private pausedAtMs: number | null = null;
  private pausedAccumMs = 0;
  private thumbnailDataUrl = '';
  private transcriptLines: string[] = [];
  private seenTranscript = new Set<string>();
  private getFrameState: () => LiveRecorderFrameState | null;
  private stoppedPromise: Promise<LiveSessionRecordingResult> | null = null;
  private fps: number;
  private bitrateBps: number;

  constructor(
    options: VideoQualityPreset | LiveRecorderOptions,
    getFrameState: () => LiveRecorderFrameState | null
  ) {
    if (typeof MediaRecorder === 'undefined') {
      throw new Error('MediaRecorder не поддерживается в этом браузере.');
    }
    const opts: LiveRecorderOptions =
      typeof options === 'string' ? { quality: options } : options;
    const { width: targetW, height: targetH } = resolveVideoDimensions(
      opts.quality,
      opts.viewportWidth,
      opts.viewportHeight
    );
    this.fps = opts.fps ?? 30;
    const defaultMbps = targetW * targetH >= 1920 * 1080 ? 4.5 : 2.5;
    this.bitrateBps = Math.round((opts.bitrateMbps ?? defaultMbps) * 1_000_000);

    this.videoCanvas = document.createElement('canvas');
    this.videoCanvas.width = targetW;
    this.videoCanvas.height = targetH;
    const ctx = this.videoCanvas.getContext('2d');
    if (!ctx) {
      throw new Error('Не удалось инициализировать видео-холст для записи.');
    }
    this.ctx = ctx;

    // Tiny downscaled canvas makes blurred full-bleed manhwa background creamy & fast at 30-60 fps
    const blurW = 160;
    const blurH = Math.max(90, Math.round((blurW * targetH) / Math.max(1, targetW)));
    this.blurCanvas = document.createElement('canvas');
    this.blurCanvas.width = blurW;
    this.blurCanvas.height = blurH;
    this.blurCtx = this.blurCanvas.getContext('2d');
    this.getFrameState = getFrameState;
  }

  start(): void {
    this.drawCurrentFrame();
    this.thumbnailDataUrl = this.videoCanvas.toDataURL('image/jpeg', 0.82);

    this.audioTap = acquireTtsAudioTap();
    this.canvasStream = this.videoCanvas.captureStream(this.fps);
    const combinedStream = new MediaStream([
      ...this.canvasStream.getVideoTracks(),
      ...this.audioTap.stream.getAudioTracks(),
    ]);

    const preferredMimes = [
      'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
      'video/mp4;codecs=avc1.4D401F,mp4a.40.2',
      'video/mp4;codecs=avc1',
      'video/mp4',
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm',
    ];
    const mimeType =
      preferredMimes.find((m) => MediaRecorder.isTypeSupported(m)) || 'video/webm';
    this.mimeType = mimeType;

    const recorder = new MediaRecorder(combinedStream, {
      mimeType,
      videoBitsPerSecond: this.bitrateBps,
      audioBitsPerSecond: 128_000,
    });
    this.recorder = recorder;
    this.chunks = [];
    this.startTime = performance.now();
    this.pausedAtMs = null;
    this.pausedAccumMs = 0;

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        this.chunks.push(ev.data);
      }
    };

    this.stoppedPromise = new Promise<LiveSessionRecordingResult>((resolve) => {
      recorder.onstop = () => {
        const pausedNow = this.pausedAtMs !== null ? performance.now() - this.pausedAtMs : 0;
        const activeMs = Math.max(0, performance.now() - this.startTime - this.pausedAccumMs - pausedNow);
        const blob = new Blob(this.chunks, { type: this.mimeType });
        const durationSec = Number((activeMs / 1000).toFixed(1));
        resolve({
          blob,
          mimeType: this.mimeType,
          durationSec,
          thumbnailDataUrl:
            this.thumbnailDataUrl || this.videoCanvas.toDataURL('image/jpeg', 0.82),
          transcriptText: this.transcriptLines.join('\n'),
        });
      };
    });

    recorder.start(250);
    const loop = () => {
      if (this.pausedAtMs === null) {
        this.drawCurrentFrame();
      }
      this.rafId = window.requestAnimationFrame(loop);
    };
    this.rafId = window.requestAnimationFrame(loop);
  }

  get isPaused(): boolean {
    return this.pausedAtMs !== null;
  }

  pause(): void {
    if (!this.recorder || this.recorder.state !== 'recording' || this.pausedAtMs !== null) {
      return;
    }
    try {
      this.recorder.pause();
      this.pausedAtMs = performance.now();
    } catch {
      // ignore if browser doesn't allow pause
    }
  }

  resume(): void {
    if (!this.recorder || this.recorder.state !== 'paused' || this.pausedAtMs === null) {
      return;
    }
    try {
      this.pausedAccumMs += performance.now() - this.pausedAtMs;
      this.pausedAtMs = null;
      this.recorder.resume();
    } catch {
      // ignore
    }
  }

  private drawCurrentFrame(): void {
    const vCtx = this.ctx;
    const targetW = this.videoCanvas.width;
    const targetH = this.videoCanvas.height;

    vCtx.fillStyle = '#0D0E12';
    vCtx.fillRect(0, 0, targetW, targetH);

    const state = this.getFrameState();
    if (!state) return;

    const tileSet = state.tileSet ?? null;
    const srcCanvas = state.canvas ?? null;
    const srcW = tileSet ? tileSet.width : srcCanvas?.width ?? 0;
    const srcH = tileSet ? tileSet.totalHeight : srcCanvas?.height ?? 0;
    if (srcW === 0 || srcH === 0) return;

    const sx = Math.max(0, Math.min(srcW - 1, state.visibleNorm.x * srcW));
    const sy = Math.max(0, Math.min(srcH - 1, state.visibleNorm.y * srcH));
    const sw = Math.max(16, Math.min(srcW - sx, state.visibleNorm.w * srcW));
    const sh = Math.max(16, Math.min(srcH - sy, state.visibleNorm.h * srcH));

    // Blurred enlarged manhwa background (cover fit) instead of plain black sidebars
    if (this.blurCtx) {
      const bW = this.blurCanvas.width;
      const bH = this.blurCanvas.height;
      const srcAspect = sw / Math.max(1, sh);
      const dstAspect = bW / Math.max(1, bH);
      let bgSx = sx;
      let bgSy = sy;
      let bgSw = sw;
      let bgSh = sh;
      if (srcAspect > dstAspect) {
        bgSw = sh * dstAspect;
        bgSx = sx + (sw - bgSw) / 2;
      } else {
        bgSh = sw / dstAspect;
        bgSy = sy + (sh - bgSh) / 2;
      }
      this.blurCtx.save();
      this.blurCtx.filter = 'blur(6px) brightness(0.46) saturate(1.15)';
      if (tileSet) {
        drawTileSetRegion(tileSet, bgSx, bgSy, bgSw, bgSh, this.blurCtx, -8, -8, bW + 16, bH + 16);
      } else if (srcCanvas) {
        this.blurCtx.drawImage(srcCanvas, bgSx, bgSy, bgSw, bgSh, -8, -8, bW + 16, bH + 16);
      }
      this.blurCtx.restore();

      vCtx.save();
      vCtx.imageSmoothingEnabled = true;
      vCtx.imageSmoothingQuality = 'high';
      vCtx.drawImage(this.blurCanvas, 0, 0, targetW, targetH);
      vCtx.fillStyle = 'rgba(8, 12, 20, 0.24)';
      vCtx.fillRect(0, 0, targetW, targetH);
      vCtx.restore();
    }

    const padX = 24;
    const padY = 14;
    const availW = targetW - padX * 2;
    const availH = targetH - padY * 2;
    const viewAspect = sw / Math.max(1, sh);

    let drawW = availW;
    let drawH = Math.round(drawW / Math.max(0.05, viewAspect));
    if (drawH > availH) {
      drawH = availH;
      drawW = Math.round(drawH * viewAspect);
    }
    const drawX = Math.round((targetW - drawW) / 2);
    const drawY = Math.round((targetH - drawH) / 2);

    vCtx.save();
    vCtx.shadowColor = 'rgba(0, 0, 0, 0.55)';
    vCtx.shadowBlur = 24;
    if (tileSet) {
      drawTileSetRegion(tileSet, sx, sy, sw, sh, vCtx, drawX, drawY, drawW, drawH);
    } else if (srcCanvas) {
      vCtx.drawImage(srcCanvas, sx, sy, sw, sh, drawX, drawY, drawW, drawH);
    }
    vCtx.restore();

    if (state.highlightBubble && state.activeBlock?.bbox) {
      const b = state.activeBlock.bbox;
      const scaleX = drawW / sw;
      const scaleY = drawH / sh;
      const rx = drawX + (b.x0 - sx) * scaleX;
      const ry = drawY + (b.y0 - sy) * scaleY;
      const rw = (b.x1 - b.x0) * scaleX;
      const rh = (b.y1 - b.y0) * scaleY;
      if (
        rx + rw > drawX &&
        rx < drawX + drawW &&
        ry + rh > drawY &&
        ry < drawY + drawH
      ) {
        vCtx.save();
        vCtx.strokeStyle = '#D9381E';
        vCtx.lineWidth = 4;
        vCtx.fillStyle = 'rgba(217, 56, 30, 0.12)';
        vCtx.beginPath();
        vCtx.roundRect(rx - 6, ry - 6, rw + 12, rh + 12, 8);
        vCtx.fill();
        vCtx.stroke();
        vCtx.restore();
      }
    }

    if (state.pageLabel) {
      vCtx.save();
      vCtx.font = '600 15px "Plus Jakarta Sans", sans-serif';
      const tw = vCtx.measureText(state.pageLabel).width;
      vCtx.fillStyle = 'rgba(13, 14, 18, 0.72)';
      vCtx.beginPath();
      vCtx.roundRect(20, 18, tw + 22, 30, 8);
      vCtx.fill();
      vCtx.fillStyle = '#F2EFE9';
      vCtx.textAlign = 'left';
      vCtx.textBaseline = 'middle';
      vCtx.fillText(state.pageLabel, 31, 33);
      vCtx.restore();
    }

    if (state.burnSubtitles && state.activeBlock) {
      const text = state.activeBlock.text.trim();
      if (text && !this.seenTranscript.has(text)) {
        this.seenTranscript.add(text);
        this.transcriptLines.push(text);
      }

      const fontScale = Math.max(0.75, Math.min(1.45, Math.min(targetW, targetH) / 720));
      const scrimH = Math.round(118 * fontScale);
      const scrimGrad = vCtx.createLinearGradient(0, targetH - scrimH, 0, targetH);
      scrimGrad.addColorStop(0, 'rgba(11, 15, 23, 0)');
      scrimGrad.addColorStop(0.35, 'rgba(11, 15, 23, 0.84)');
      scrimGrad.addColorStop(1, 'rgba(11, 15, 23, 0.95)');
      vCtx.fillStyle = scrimGrad;
      vCtx.fillRect(0, targetH - scrimH, targetW, scrimH);

      const speakerLabel =
        state.activeBlock.gender === 'female'
          ? 'Женский голос'
          : state.activeBlock.gender === 'male'
            ? 'Мужской голос'
            : 'Рассказчик';

      vCtx.font = `600 ${Math.round(16 * fontScale)}px "Plus Jakarta Sans", sans-serif`;
      vCtx.fillStyle = '#60A5FA';
      vCtx.textAlign = 'center';
      vCtx.fillText(speakerLabel, targetW / 2, targetH - Math.round(70 * fontScale));

      const subFontPx = Math.round(23 * fontScale);
      vCtx.font = `600 ${subFontPx}px "Plus Jakarta Sans", sans-serif`;
      vCtx.fillStyle = '#FAF8F5';
      const maxSubW = targetW - Math.round(96 * fontScale);
      const words = text.split(/\s+/);
      const lines: string[] = [];
      let line = '';
      for (const w of words) {
        const cand = line ? `${line} ${w}` : w;
        if (vCtx.measureText(cand).width > maxSubW && line) {
          lines.push(line);
          line = w;
        } else {
          line = cand;
        }
      }
      if (line) lines.push(line);
      lines.slice(0, 2).forEach((ln, idx) => {
        vCtx.fillText(
          ln,
          targetW / 2,
          targetH - Math.round(38 * fontScale) + idx * Math.round(26 * fontScale)
        );
      });
    } else if (state.activeBlock?.text) {
      const text = state.activeBlock.text.trim();
      if (text && !this.seenTranscript.has(text)) {
        this.seenTranscript.add(text);
        this.transcriptLines.push(text);
      }
    }
  }

  async stop(): Promise<LiveSessionRecordingResult> {
    window.cancelAnimationFrame(this.rafId);
    if (this.recorder && this.recorder.state !== 'inactive') {
      this.recorder.stop();
    }
    const result = this.stoppedPromise
      ? await this.stoppedPromise
      : {
          blob: new Blob(this.chunks, { type: this.mimeType }),
          mimeType: this.mimeType,
          durationSec: 0,
          thumbnailDataUrl: this.thumbnailDataUrl,
          transcriptText: this.transcriptLines.join('\n'),
        };

    this.canvasStream?.getTracks().forEach((t) => t.stop());
    this.audioTap?.release();
    this.recorder = null;
    this.canvasStream = null;
    this.audioTap = null;
    return result;
  }

  abort(): void {
    window.cancelAnimationFrame(this.rafId);
    try {
      if (this.recorder && this.recorder.state !== 'inactive') {
        this.recorder.stop();
      }
    } catch {
      // ignore
    }
    this.canvasStream?.getTracks().forEach((t) => t.stop());
    this.audioTap?.release();
    this.recorder = null;
    this.canvasStream = null;
    this.audioTap = null;
  }
}
