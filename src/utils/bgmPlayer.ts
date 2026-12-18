import { getAudioContext, getLiveRecordDestination, onLiveRecordTapChange } from './ttsEngine';

export interface BgmTrack {
  id: string;
  name: string;
  url: string;
  sizeBytes: number;
}

class BgmLoopPlayer {
  private tracks: BgmTrack[] = [];
  private currentIndex = 0;
  private audioEl: HTMLAudioElement | null = null;
  private sourceNode: MediaElementAudioSourceNode | null = null;
  private gainNode: GainNode | null = null;
  private volume = 0.15;
  private isPlaying = false;
  private connectedRecordDest: MediaStreamAudioDestinationNode | null = null;
  private onChangeCallbacks = new Set<() => void>();

  constructor() {
    onLiveRecordTapChange((dest) => {
      this.syncRecordDestination(dest);
    });
  }

  subscribe(cb: () => void): () => void {
    this.onChangeCallbacks.add(cb);
    return () => {
      this.onChangeCallbacks.delete(cb);
    };
  }

  private emitChange(): void {
    this.onChangeCallbacks.forEach((cb) => cb());
  }

  private ensureAudioGraph(): { audio: HTMLAudioElement; gain: GainNode } | null {
    if (typeof window === 'undefined' || typeof Audio === 'undefined') return null;
    if (!this.audioEl) {
      const audio = new Audio();
      audio.preload = 'auto';
      audio.crossOrigin = 'anonymous';
      audio.addEventListener('ended', () => {
        if (this.tracks.length === 0) {
          this.isPlaying = false;
          this.emitChange();
          return;
        }
        this.currentIndex = (this.currentIndex + 1) % this.tracks.length;
        this.loadCurrentTrack(this.isPlaying);
        this.emitChange();
      });
      this.audioEl = audio;
    }

    const ctx = getAudioContext();
    if (!this.sourceNode) {
      this.sourceNode = ctx.createMediaElementSource(this.audioEl);
    }
    if (!this.gainNode) {
      this.gainNode = ctx.createGain();
      this.gainNode.gain.value = this.volume;
      this.sourceNode.connect(this.gainNode);
      this.gainNode.connect(ctx.destination);
    }
    this.syncRecordDestination(getLiveRecordDestination());
    return { audio: this.audioEl, gain: this.gainNode };
  }

  private syncRecordDestination(dest: MediaStreamAudioDestinationNode | null): void {
    if (!this.gainNode) return;
    if (this.connectedRecordDest && this.connectedRecordDest !== dest) {
      try {
        this.gainNode.disconnect(this.connectedRecordDest);
      } catch {
        // ignore
      }
      this.connectedRecordDest = null;
    }
    if (dest && this.connectedRecordDest !== dest) {
      try {
        this.gainNode.connect(dest);
        this.connectedRecordDest = dest;
      } catch {
        // ignore
      }
    }
  }

  private loadCurrentTrack(autoPlay: boolean): void {
    const graph = this.ensureAudioGraph();
    if (!graph) return;
    const track = this.tracks[this.currentIndex];
    if (!track) {
      graph.audio.pause();
      graph.audio.removeAttribute('src');
      this.isPlaying = false;
      return;
    }
    if (graph.audio.src !== track.url) {
      graph.audio.src = track.url;
      graph.audio.currentTime = 0;
    }
    if (autoPlay) {
      const ctx = getAudioContext();
      if (ctx.state === 'suspended') {
        void ctx.resume();
      }
      void graph.audio.play().catch(() => {});
    }
  }

  getTracks(): BgmTrack[] {
    return this.tracks;
  }

  getCurrentTrackIndex(): number {
    return this.currentIndex;
  }

  getVolume(): number {
    return this.volume;
  }

  getIsPlaying(): boolean {
    return this.isPlaying;
  }

  setVolume(vol01: number): void {
    this.volume = Math.max(0, Math.min(1, vol01));
    if (this.gainNode) {
      this.gainNode.gain.value = this.volume;
    }
    this.emitChange();
  }

  addFiles(fileList: FileList | File[]): BgmTrack[] {
    const files = Array.from(fileList);
    const remaining = Math.max(0, 5 - this.tracks.length);
    for (const file of files.slice(0, remaining)) {
      const url = URL.createObjectURL(file);
      this.tracks.push({
        id: `bgm-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name: file.name.replace(/\.[^.]+$/, ''),
        url,
        sizeBytes: file.size,
      });
    }
    this.emitChange();
    return this.tracks;
  }

  removeTrack(id: string): void {
    const idx = this.tracks.findIndex((t) => t.id === id);
    if (idx === -1) return;
    const removed = this.tracks[idx];
    URL.revokeObjectURL(removed.url);
    this.tracks.splice(idx, 1);

    if (this.tracks.length === 0) {
      this.currentIndex = 0;
      this.stopAndReset();
    } else if (idx < this.currentIndex) {
      this.currentIndex -= 1;
    } else if (idx === this.currentIndex) {
      this.currentIndex = this.currentIndex % this.tracks.length;
      if (this.audioEl) {
        this.audioEl.src = this.tracks[this.currentIndex].url;
        this.audioEl.currentTime = 0;
        if (this.isPlaying) {
          void this.audioEl.play().catch(() => {});
        }
      }
    }
    this.emitChange();
  }

  playOrResume(): void {
    if (this.tracks.length === 0) return;
    const graph = this.ensureAudioGraph();
    if (!graph) return;
    const ctx = getAudioContext();
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }
    const track = this.tracks[this.currentIndex];
    if (!track) return;
    if (graph.audio.src !== track.url) {
      graph.audio.src = track.url;
      graph.audio.currentTime = 0;
    }
    this.isPlaying = true;
    void graph.audio.play().catch(() => {});
    this.emitChange();
  }

  pause(): void {
    if (this.audioEl && !this.audioEl.paused) {
      this.audioEl.pause();
    }
    this.isPlaying = false;
    this.emitChange();
  }

  stopAndReset(): void {
    if (this.audioEl) {
      this.audioEl.pause();
      this.audioEl.currentTime = 0;
    }
    this.isPlaying = false;
    this.emitChange();
  }
}

export const bgmPlayer = new BgmLoopPlayer();
