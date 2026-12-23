import React, { useEffect, useRef, useState } from 'react';
import type { AppSettings, BubbleOverlay, ComicSeries, MangaAIReaderSnapshot } from '../types/manga';
import { getUserLearnedWordSet, importCorrectionsJsonText, loadCorrectionsDb, recordMissedBubble, recordTextCorrection } from '../utils/ocrCorrectionsStore';
import { renderPageToTiles } from '../utils/canvasCompositor';
import { runComicOcr } from '../utils/ocrEngine';
import { loadMangaAiMemory, mergeMangaAiMemory, saveMangaAiMemory, type MangaAiMemoryDatabase } from '../utils/mangaAiMemoryStore';
import { mergeMangaAiConversation, validateMangaAiArchivePayload, verifyMangaAiArchive } from '../utils/mangaAiArchive';
import { appendMangaAiActionLog, loadMangaAiActionLog, mergeMangaAiActionLog, saveMangaAiActionLog, type MangaAiActionLogEntry, type MangaAiActionStatus, type MangaAiUndoData } from '../utils/mangaAiActionLog';
import { readMangaAiData, writeMangaAiData, removeMangaAiData } from '../utils/mangaAiUnifiedStore';
import { downloadMangaAiAnnotationPack, importMangaAiAnnotationPack } from '../utils/mangaAiAnnotationPack';
import { speakSingleBlockAwaitable, stopAllSpeech } from '../utils/ttsEngine';
import { loadVoiceProfiles } from '../utils/voiceProfiles';
import {
  STT_MODEL_FALLBACK_BYTES,
  fetchOfflineSttStatus,
  getOfflineSttModelState,
  onOfflineSttModelStateChange,
  preloadOfflineSttModel,
  requestInstallOfflineSttModel,
  startOfflineDictation,
  type OfflineDictationSession,
  type OfflineSttModelState,
  type OfflineSttStatus,
} from '../utils/offlineStt';
import {
  AlertCircle, Archive, BookmarkPlus, BrainCircuit, Check, CheckCircle2, Cpu,
  Download, LoaderCircle, MessageSquare, Mic, MicOff, Pencil, Send, Settings2,
  Square, Trash2, Upload, Volume2, VolumeX, X,
} from 'lucide-react';

interface MangaAIWorkspaceProps {
  seriesList: ComicSeries[];
  selectedSeriesId: string;
  pageIndex: number;
  settings: AppSettings;
  readerSnapshot: MangaAIReaderSnapshot | null;
  onAiContextChange: (snapshot: MangaAIReaderSnapshot) => void;
  onUpdatePageBubbles: (seriesId: string, pageId: string, bubbles: BubbleOverlay[]) => void;
  onNavigateToPage: (seriesId: string, pageIndex: number) => void;
}
type ChatMessage = {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  createdAt: number;
};
type MemoryItem = { id: string; text: string; createdAt: number };
type OcrBubbleSnapshot = { seriesId: string; pageId: string; bubbles: BubbleOverlay[] };
type PendingAgentAction =
  | { type: 'save_memory_note'; text: string }
  | { type: 'save_text_correction'; from: string; to: string }
  | { type: 'save_character'; name: string; description: string }
  | { type: 'save_dialogue'; text: string; speakerId: string | null; seriesId: string; pageId: string; pageTitle: string }
  | { type: 'save_missed_bubble'; text: string; gender: 'female' | 'male' | 'neutral'; pageKey: string; pageTitle: string }
  | { type: 'run_ocr_page'; seriesId: string; pageId: string; pageTitle: string }
  | { type: 'update_agent_settings'; settings: MangaAiAgentSettings }
  | { type: 'navigate_to_page'; seriesId: string; pageIndex: number; pageId: string; pageTitle: string };
type ModelStatus = {
  installed: boolean;
  loading: boolean;
  loaded: boolean;
  downloading: boolean;
  downloadedBytes: number;
  totalBytes: number;
  error?: string;
  model: string;
};
const CHAT_KEY = 'manga-ai-chat-v1';
const MEMORY_KEY = 'manga-ai-memory-v1';
const MODEL_BYTES = 429 * 1024 * 1024;
const AI_SETTINGS_KEY = 'manga-ai-agent-settings-v1';
const AUTO_SPEAK_KEY = 'manga-ai-auto-speak-v1';
type MangaAiAgentSettings = { temperature: number; maxTokens: number; maxToolCalls: number; memoryItems: number };
const DEFAULT_AI_SETTINGS: MangaAiAgentSettings = { temperature: 0.15, maxTokens: 300, maxToolCalls: 3, memoryItems: 12 };

async function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Не удалось прочитать изображение.'));
    reader.onerror = () => reject(new Error('Ошибка чтения изображения.'));
    reader.readAsDataURL(blob);
  });
}
function readAgentSettings(): MangaAiAgentSettings {
  try {
    const value = readMangaAiData<Partial<MangaAiAgentSettings>>(AI_SETTINGS_KEY, {});
    return {
      temperature: typeof value.temperature === 'number' ? Math.max(0.05, Math.min(0.8, value.temperature)) : DEFAULT_AI_SETTINGS.temperature,
      maxTokens: typeof value.maxTokens === 'number' ? Math.round(Math.max(120, Math.min(400, value.maxTokens))) : DEFAULT_AI_SETTINGS.maxTokens,
      maxToolCalls: typeof value.maxToolCalls === 'number' ? Math.round(Math.max(1, Math.min(5, value.maxToolCalls))) : DEFAULT_AI_SETTINGS.maxToolCalls,
      memoryItems: typeof value.memoryItems === 'number' ? Math.round(Math.max(4, Math.min(20, value.memoryItems))) : DEFAULT_AI_SETTINGS.memoryItems,
    };
  } catch { return DEFAULT_AI_SETTINGS; }
}

const readList = <T,>(key: string): T[] => {
  try {
    const parsed = readMangaAiData<unknown>(key, []);
    return Array.isArray(parsed) ? parsed as T[] : [];
  } catch {
    return [];
  }
};

function safeSetLocalStorage(key: string, value: string): boolean {
  try {
    let parsed: unknown;
    try { parsed = JSON.parse(value); } catch { parsed = value; }
    return writeMangaAiData(key, parsed);
  } catch {
    return false;
  }
}

export const MangaAIWorkspace: React.FC<MangaAIWorkspaceProps> = ({
  seriesList, selectedSeriesId, pageIndex, settings, readerSnapshot, onAiContextChange, onUpdatePageBubbles, onNavigateToPage,
}) => {
  const activeSeries = seriesList.find((series) => series.id === selectedSeriesId) || seriesList[0] || null;
  const activePage = activeSeries?.pages[Math.min(pageIndex, Math.max(0, activeSeries.pages.length - 1))] || null;
  const [messages, setMessages] = useState<ChatMessage[]>(() => readList<ChatMessage>(CHAT_KEY));
  const [memory, setMemory] = useState<MemoryItem[]>(() => readList<MemoryItem>(MEMORY_KEY));
  const [structuredMemory, setStructuredMemory] = useState<MangaAiMemoryDatabase>(() => loadMangaAiMemory());
  const [draft, setDraft] = useState('');
  const [autoSpeak, setAutoSpeak] = useState(() => readMangaAiData<boolean | string>(AUTO_SPEAK_KEY, true) !== false && readMangaAiData<boolean | string>(AUTO_SPEAK_KEY, true) !== 'false');
  const [memoryDraft, setMemoryDraft] = useState('');
  const [characterNameDraft, setCharacterNameDraft] = useState('');
  const [characterDescriptionDraft, setCharacterDescriptionDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<ModelStatus | null>(null);
  const [statusText, setStatusText] = useState('');
  const [pendingAction, setPendingAction] = useState<PendingAgentAction | null>(null);
  const [agentOcrRunning, setAgentOcrRunning] = useState(false);
  const [ocrUndoHistory, setOcrUndoHistory] = useState<OcrBubbleSnapshot[]>(() => readList<OcrBubbleSnapshot>('manga-ai-ocr-undo-v1'));
  const [ocrRedoHistory, setOcrRedoHistory] = useState<OcrBubbleSnapshot[]>(() => readList<OcrBubbleSnapshot>('manga-ai-ocr-redo-v1'));
  const [actionLog, setActionLog] = useState<MangaAiActionLogEntry[]>(loadMangaAiActionLog);
  const [showActionLog, setShowActionLog] = useState(false);
  const [showMemory, setShowMemory] = useState(false);
  const [showAiSettings, setShowAiSettings] = useState(false);
  const [aiSettings, setAiSettings] = useState<MangaAiAgentSettings>(readAgentSettings);
  const [sttStatus, setSttStatus] = useState<OfflineSttStatus | null>(null);
  const [sttModelState, setSttModelState] = useState<OfflineSttModelState>(() => getOfflineSttModelState());
  const [dictationState, setDictationState] = useState<'idle' | 'preparing' | 'listening'>('idle');
  const [pendingMicStart, setPendingMicStart] = useState(false);
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [editingMessageText, setEditingMessageText] = useState('');
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);
  const [confirmClearChat, setConfirmClearChat] = useState(false);
  const dictationSessionRef = useRef<OfflineDictationSession | null>(null);
  const dictationAbortRef = useRef<AbortController | null>(null);
  const chatAbortRef = useRef<AbortController | null>(null);
  const draftRef = useRef(draft);
  const importRef = useRef<HTMLInputElement | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  draftRef.current = draft;
  const agentContext = {
    series: activeSeries ? {
      id: activeSeries.id,
      title: activeSeries.title,
      direction: activeSeries.direction,
      pageCount: activeSeries.pages.length,
      pages: activeSeries.pages.slice(0, 200).map((page, index) => ({
        id: page.id,
        index,
        title: page.title,
        caption: page.caption?.slice(0, 200),
        bubbles: (page.bubbles || []).slice(0, 3).map((bubble) => ({
          speaker: bubble.speaker,
          text: (bubble.defaultText || bubble.textByLang.rus || '').slice(0, 120),
        })),
      })),
    } : null,
    currentPage: activePage ? {
      id: activePage.id,
      index: pageIndex,
      title: activePage.title,
      caption: activePage.caption?.slice(0, 500),
      bubbles: (activePage.bubbles || []).slice(0, 15).map((bubble) => ({
        speaker: bubble.speaker,
        text: (bubble.defaultText || bubble.textByLang.rus || '').slice(0, 240),
      })),
    } : null,
    readerSnapshot: readerSnapshot?.pageId === activePage?.id ? readerSnapshot : null,
    visualAnnotations: readList<Record<string, unknown>>('manga-ai-manual-annotations-v1').filter((item): item is Record<string, unknown> & { id: string; seriesId: string; pageId: string; kind: string } => typeof item.id === 'string' && typeof item.seriesId === 'string' && typeof item.pageId === 'string' && typeof item.kind === 'string').slice(-100).map((item) => ({ id: item.id, seriesId: item.seriesId, pageId: item.pageId, pageTitle: typeof item.pageTitle === 'string' ? item.pageTitle : '', kind: item.kind, text: typeof item.text === 'string' ? item.text : '', speakerId: typeof item.speakerId === 'string' ? item.speakerId : '', speakerKind: typeof item.speakerKind === 'string' ? item.speakerKind : '', personId: typeof item.personId === 'string' ? item.personId : '' })),
    structuredMemory: {
      characters: structuredMemory.characters.slice(-100),
      dialogues: structuredMemory.dialogues.slice(-100),
    },
    settings: {
      defaultDirection: settings.defaultDirection,
      pipelineMode: settings.pipelineMode,
      contrastMode: settings.contrastMode,
      ocrSelectionMode: settings.ocrSelectionMode,
      voiceMode: settings.voiceMode,
      agentTemperature: aiSettings.temperature,
      agentMaxTokens: aiSettings.maxTokens,
      agentMaxToolCalls: aiSettings.maxToolCalls,
      agentMemoryItems: aiSettings.memoryItems,
    },
  };

  useEffect(() => {
    const syncUnifiedData = () => {
      setMessages(readList<ChatMessage>(CHAT_KEY));
      setMemory(readList<MemoryItem>(MEMORY_KEY));
      setStructuredMemory(loadMangaAiMemory());
      setAiSettings(readAgentSettings());
      setActionLog(loadMangaAiActionLog());
      setOcrUndoHistory(readList<OcrBubbleSnapshot>('manga-ai-ocr-undo-v1'));
      setOcrRedoHistory(readList<OcrBubbleSnapshot>('manga-ai-ocr-redo-v1'));
      setAutoSpeak(readMangaAiData<boolean | string>(AUTO_SPEAK_KEY, true) !== false &&
        readMangaAiData<boolean | string>(AUTO_SPEAK_KEY, true) !== 'false');
    };
    window.addEventListener('manga-ai-unified-store-imported', syncUnifiedData);
    return () => window.removeEventListener('manga-ai-unified-store-imported', syncUnifiedData);
  }, []);

  useEffect(() => {
    if (!safeSetLocalStorage(CHAT_KEY, JSON.stringify(messages.slice(-80)))) {
      setStatusText('Недостаточно квоты памяти браузера для сохранения истории чата. Экспортируйте и очистите старые записи.');
    }
  }, [messages]);
  useEffect(() => {
    safeSetLocalStorage(MEMORY_KEY, JSON.stringify(memory.slice(-500)));
  }, [memory]);
  useEffect(() => {
    saveMangaAiMemory(structuredMemory);
  }, [structuredMemory]);
  useEffect(() => { saveMangaAiActionLog(actionLog); }, [actionLog]);
  useEffect(() => { safeSetLocalStorage('manga-ai-ocr-undo-v1', JSON.stringify(ocrUndoHistory.slice(-10))); }, [ocrUndoHistory]);
  useEffect(() => { safeSetLocalStorage('manga-ai-ocr-redo-v1', JSON.stringify(ocrRedoHistory.slice(-10))); }, [ocrRedoHistory]);
  useEffect(() => {
    safeSetLocalStorage(AI_SETTINGS_KEY, JSON.stringify(aiSettings));
  }, [aiSettings]);
  useEffect(() => {
    safeSetLocalStorage(AUTO_SPEAK_KEY, String(autoSpeak));
  }, [autoSpeak]);
  useEffect(() => () => {
    stopAllSpeech();
    chatAbortRef.current?.abort();
    chatAbortRef.current = null;
    dictationAbortRef.current?.abort();
    dictationAbortRef.current = null;
    if (dictationSessionRef.current) {
      void dictationSessionRef.current.stop();
      dictationSessionRef.current = null;
    }
  }, []);
  useEffect(() => {
    setSttModelState(getOfflineSttModelState());
    return onOfflineSttModelStateChange(setSttModelState);
  }, []);
  useEffect(() => {
    void refreshStatus();
    void refreshSttStatus();
  }, []);
  useEffect(() => {
    if (!status?.downloading) return;
    const timer = window.setInterval(() => void refreshStatus(), 1000);
    return () => window.clearInterval(timer);
  }, [status?.downloading]);
  useEffect(() => {
    if (!sttStatus?.downloading && !sttStatus?.extracting) return;
    const timer = window.setInterval(() => void refreshSttStatus(), 1000);
    return () => window.clearInterval(timer);
  }, [sttStatus?.downloading, sttStatus?.extracting]);
  useEffect(() => {
    if (pendingMicStart && sttStatus?.installed && !sttStatus.downloading && !sttStatus.extracting) {
      setPendingMicStart(false);
      void startDictationNow();
    } else if (pendingMicStart && sttStatus?.error && !sttStatus.downloading && !sttStatus.extracting) {
      setPendingMicStart(false);
      setDictationState('idle');
      setStatusText(sttStatus.error);
    }
  }, [pendingMicStart, sttStatus?.installed, sttStatus?.downloading, sttStatus?.extracting, sttStatus?.error]);
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, busy]);

  const refreshStatus = async () => {
    try {
      const response = await fetch('/api/manga-ai/status');
      if (!response.ok) throw new Error('Сервер Manga AI недоступен.');
      const next = await response.json() as ModelStatus;
      setStatus(next);
      if (next.error) setStatusText(next.error);
    } catch (error) {
      setStatusText(error instanceof Error ? error.message : 'Не удалось проверить модель.');
    }
  };

  const unloadModel = async () => {
    try {
      const response = await fetch('/api/manga-ai/unload', { method: 'POST' });
      const data = await response.json() as { error?: string };
      if (!response.ok) throw new Error(data.error || 'Не удалось освободить память.');
      setStatusText('Модель выгружена из оперативной памяти. Файл сохранён на диске.');
      await refreshStatus();
    } catch (error) {
      setStatusText(error instanceof Error ? error.message : 'Не удалось выгрузить модель.');
    }
  };

  const installModel = async () => {
    setStatusText('');
    try {
      const response = await fetch('/api/manga-ai/install', { method: 'POST' });
      const data = await response.json() as { error?: string; message?: string };
      if (!response.ok) throw new Error(data.error || 'Не удалось начать установку модели.');
      setStatusText(data.message || 'Загрузка модели началась.');
      await refreshStatus();
    } catch (error) {
      setStatusText(error instanceof Error ? error.message : 'Ошибка установки модели.');
    }
  };

  const refreshSttStatus = async () => {
    try {
      const next = await fetchOfflineSttStatus();
      setSttStatus(next);
      if ((next.installed || next.cachedInBrowser) && !next.downloading && !next.extracting) {
        void preloadOfflineSttModel();
      }
      return next;
    } catch {
      return null;
    }
  };

  const installSttModel = async () => {
    setStatusText('');
    try {
      const message = await requestInstallOfflineSttModel();
      setStatusText(message);
      await refreshSttStatus();
    } catch (error) {
      setStatusText(error instanceof Error ? error.message : 'Ошибка установки офлайн-модели речи.');
    }
  };

  const stopDictation = async () => {
    setPendingMicStart(false);
    if (dictationAbortRef.current) {
      dictationAbortRef.current.abort();
      dictationAbortRef.current = null;
    }
    const session = dictationSessionRef.current;
    dictationSessionRef.current = null;
    if (session) {
      await session.stop();
    }
    setDictationState('idle');
  };

  const startDictationNow = async () => {
    if (dictationSessionRef.current || dictationAbortRef.current) return;
    const controller = new AbortController();
    dictationAbortRef.current = controller;
    setDictationState('preparing');
    try {
      stopAllSpeech();
      const session = await startOfflineDictation({
        initialText: draftRef.current,
        onTextChange: (fullText) => setDraft(fullText),
        onStatus: (message) => setStatusText(message),
        onError: (message) => setStatusText(message),
        signal: controller.signal,
      });
      if (controller.signal.aborted) {
        void session.stop();
        return;
      }
      dictationAbortRef.current = null;
      dictationSessionRef.current = session;
      setDictationState('listening');
    } catch (error) {
      dictationAbortRef.current = null;
      dictationSessionRef.current = null;
      setDictationState('idle');
      if (error instanceof DOMException && error.name === 'AbortError') {
        return;
      }
      const raw = error instanceof Error ? error.message : String(error);
      if (/Permission|NotAllowed|denied/i.test(raw)) {
        setStatusText('Доступ к микрофону запрещён. Разрешите микрофон в настройках браузера и попробуйте снова.');
      } else if (/NotFound|device/i.test(raw)) {
        setStatusText('Микрофон не найден. Подключите микрофон и повторите попытку.');
      } else {
        setStatusText(raw || 'Не удалось запустить офлайн-голосовой ввод.');
      }
    }
  };

  const toggleDictation = async () => {
    if (dictationState === 'listening') {
      await stopDictation();
      setStatusText('Диктовка остановлена. Текст оставлен в поле ввода — можно отредактировать или отправить.');
      return;
    }
    if (dictationState === 'preparing') {
      await stopDictation();
      setStatusText('Подготовка микрофона отменена.');
      return;
    }

    const current = sttStatus || (await refreshSttStatus());
    if (current?.installed || current?.cachedInBrowser) {
      await startDictationNow();
      return;
    }

    setDictationState('preparing');
    setPendingMicStart(true);
    try {
      const msg = await requestInstallOfflineSttModel();
      setStatusText(msg + ' После подготовки диктовка запустится автоматически.');
      await refreshSttStatus();
    } catch (error) {
      setPendingMicStart(false);
      setDictationState('idle');
      setStatusText(error instanceof Error ? error.message : 'Не удалось загрузить офлайн-модель речи.');
    }
  };

  const stopThinking = () => {
    const controller = chatAbortRef.current;
    chatAbortRef.current = null;
    if (controller) {
      controller.abort();
    }
    stopAllSpeech();
    setSpeakingMessageId(null);
    void fetch('/api/manga-ai/chat/stop', { method: 'POST' }).catch(() => {});
    setBusy(false);
    setStatusText('Размышление остановлено. Ресурсы процессора освобождены — можно задать следующий вопрос.');
  };

  const speakMessage = (messageId: string, rawText: string) => {
    const cleanText = rawText.replace(/\n\n\[Использованы инструменты:[^\]]*\]\s*$/u, '').trim();
    if (!cleanText) return;
    if (speakingMessageId === messageId) {
      stopAllSpeech();
      setSpeakingMessageId(null);
      return;
    }
    stopAllSpeech();
    setSpeakingMessageId(messageId);
    void speakSingleBlockAwaitable({
      block: { id: Date.now(), text: cleanText, gender: 'neutral', emotion: 'calm' },
      lang: 'rus',
      voiceMode: 'auto',
      rate: 1,
      voiceProfiles: loadVoiceProfiles(),
      expressiveMode: false,
    })
      .catch((error: unknown) => {
        setStatusText(
          error instanceof Error
            ? 'Не удалось озвучить сообщение: ' + error.message
            : 'Не удалось озвучить сообщение Silero.'
        );
      })
      .finally(() => {
        setSpeakingMessageId((current) => (current === messageId ? null : current));
      });
  };

  const startEditMessage = (item: ChatMessage) => {
    setEditingMessageId(item.id);
    setEditingMessageText(item.text);
  };

  const cancelEditMessage = () => {
    setEditingMessageId(null);
    setEditingMessageText('');
  };

  const saveEditMessage = () => {
    if (!editingMessageId) return;
    const trimmed = editingMessageText.trim();
    if (!trimmed) {
      deleteMessage(editingMessageId);
      cancelEditMessage();
      return;
    }
    setMessages((current) =>
      current.map((item) => (item.id === editingMessageId ? { ...item, text: trimmed } : item))
    );
    cancelEditMessage();
    setStatusText('Текст сообщения обновлён.');
  };

  const deleteMessage = (messageId: string) => {
    if (speakingMessageId === messageId) {
      stopAllSpeech();
      setSpeakingMessageId(null);
    }
    if (editingMessageId === messageId) {
      cancelEditMessage();
    }
    setMessages((current) => current.filter((item) => item.id !== messageId));
    setStatusText('Сообщение удалено из чата.');
  };

  const sendMessage = async () => {
    const text = draft.trim();
    if (!text || busy) return;
    if (dictationState !== 'idle') {
      await stopDictation();
    }
    if (!status?.installed) {
      setStatusText('Сначала установите локальную языковую модель.');
      return;
    }
    const controller = new AbortController();
    chatAbortRef.current = controller;
    const userMessage: ChatMessage = { id: crypto.randomUUID(), role: 'user', text, createdAt: Date.now() };
    const next = [...messages, userMessage];
    setMessages(next);
    setDraft('');
    setConfirmClearChat(false);
    setBusy(true);
    setStatusText('');
    try {
      const response = await fetch('/api/manga-ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          message: text,
          history: next.slice(-9, -1).map(({ role, text: itemText }) => ({ role, text: itemText })),
          memory: memory.slice(-80).map((item) => item.text),
          context: agentContext,
          structuredMemory: { characters: structuredMemory.characters.slice(-100), dialogues: structuredMemory.dialogues.slice(-100), confirmedExamples: structuredMemory.confirmedExamples.slice(-100) },
          ocrCorrections: (() => { const db = loadCorrectionsDb(); return { textRules: db.textRules.slice(-100).map((rule) => ({ from: rule.from, to: rule.to, gender: rule.gender, note: rule.note })), frameTemplates: db.frameTemplates.slice(-100).map((template) => ({ id: template.id, label: template.label, role: template.role, shape: template.shape })), missedBubbles: db.missedBubbles.slice(-100).map((item) => ({ id: item.id, pageTitle: item.pageTitle, text: item.text, bbox: item.bbox })), ignoredRegions: db.ignoredRegions.slice(-100).map((item) => ({ id: item.id, pageKey: item.pageKey })) }; })(),
          agentSettings: aiSettings,
        }),
      });
      const data = await response.json() as { aborted?: boolean; answer?: string; error?: string; toolsUsed?: string[]; pendingAction?: PendingAgentAction | null };
      if (controller.signal.aborted || data.aborted) {
        return;
      }
      if (!response.ok || !data.answer) throw new Error(data.error || 'Модель не смогла сформировать ответ.');
      setPendingAction(data.pendingAction || null);
      const assistantId = crypto.randomUUID();
      setMessages((current) => [...current, {
        id: assistantId, role: 'assistant', text: data.answer! + (data.toolsUsed?.length ? '\n\n[Использованы инструменты: ' + data.toolsUsed.join(', ') + ']' : ''), createdAt: Date.now(),
      }]);
      if (autoSpeak) {
        setSpeakingMessageId(assistantId);
        void speakSingleBlockAwaitable({
          block: { id: Date.now(), text: data.answer, gender: 'neutral', emotion: 'calm' },
          lang: 'rus', voiceMode: 'auto', rate: 1, voiceProfiles: loadVoiceProfiles(), expressiveMode: false,
        })
          .catch((error: unknown) => setStatusText(error instanceof Error ? 'Не удалось озвучить ответ: ' + error.message : 'Не удалось озвучить ответ Silero.'))
          .finally(() => setSpeakingMessageId((current) => (current === assistantId ? null : current)));
      }
      await refreshStatus();
    } catch (error) {
      if (controller.signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) {
        return;
      }
      setStatusText(error instanceof Error ? error.message : 'Ошибка обращения к Manga AI.');
    } finally {
      if (chatAbortRef.current === controller) {
        chatAbortRef.current = null;
        setBusy(false);
      }
    }
  };

  const recordAgentAction = (actionType: string, status: MangaAiActionStatus, summary: string, seriesId?: string, pageId?: string, undoData?: MangaAiUndoData, undoOf?: string) => {
    setActionLog((current) => appendMangaAiActionLog(current, {
      id: crypto.randomUUID(), timestamp: Date.now(), actionType, status, summary, seriesId, pageId, undoData, undoOf,
    }));
  };

  const saveMemory = (text: string): MemoryItem | null => {
    const value = text.trim();
    if (!value || memory.some((item) => item.text.toLowerCase() === value.toLowerCase())) return null;
    const item = { id: crypto.randomUUID(), text: value, createdAt: Date.now() };
    setMemory((current) => [...current, item]);
    setStatusText('Запись добавлена в долговременную память Manga AI.');
    return item;
  };

  const runAgentOcr = async (action: Extract<PendingAgentAction, { type: 'run_ocr_page' }>) => {
    if (!activeSeries || !activePage || activeSeries.id !== action.seriesId || activePage.id !== action.pageId) {
      setStatusText('Страница изменилась. Запрос OCR отменён.');
      return;
    }
    setAgentOcrRunning(true);
    setStatusText('Подготовка страницы к локальному OCR...');
    try {
      const corrections = loadCorrectionsDb();
      const canvas = await renderPageToTiles(activePage, 'rus', settings.contrastMode);
      const result = await runComicOcr({
        canvas,
        page: activePage,
        lang: 'rus',
        direction: activeSeries.direction,
        mode: settings.pipelineMode,
        selectionMode: settings.ocrSelectionMode || 'combined',
        userWords: getUserLearnedWordSet(corrections),
        frameTemplates: corrections.frameTemplates,
        onProgress: (status, progress) => {
          const normalized = progress > 1 ? progress / 100 : progress;
          setStatusText('OCR: ' + status + ' · ' + Math.round(Math.max(0, Math.min(1, normalized)) * 100) + '%');
        },
      });
      const bubbles: BubbleOverlay[] = result.groupedBlocks.flatMap((block) => {
        if (!block.bbox) return [];
        const x = Math.max(0, block.bbox.x0 / canvas.width);
        const y = Math.max(0, block.bbox.y0 / canvas.totalHeight);
        const w = Math.max(0.001, Math.min(1 - x, (block.bbox.x1 - block.bbox.x0) / canvas.width));
        const h = Math.max(0.001, Math.min(1 - y, (block.bbox.y1 - block.bbox.y0) / canvas.totalHeight));
        const style = block.frameKind === 'rect_box' || block.frameKind === 'dark_box' || block.frameKind === 'title_banner' || block.frameKind === 'floating_caption'
          ? 'narration' as const
          : block.frameKind === 'spiky' ? 'shout' as const : 'dialogue' as const;
        return [{
          id: 'agent-ocr-' + block.id,
          x, y, w, h,
          speaker: 'Не определён',
          gender: block.gender,
          style,
          textByLang: { rus: block.text },
          defaultText: block.text,
          tailDirection: 'none' as const,
        }];
      });
      setOcrUndoHistory((current) => [...current, { seriesId: activeSeries.id, pageId: activePage.id, bubbles: activePage.bubbles || [] }].slice(-10));
      setOcrRedoHistory([]);
      onUpdatePageBubbles(activeSeries.id, activePage.id, bubbles);
      onAiContextChange({
        seriesId: activeSeries.id,
        seriesTitle: activeSeries.title,
        pageId: activePage.id,
        pageTitle: activePage.title,
        blocks: result.groupedBlocks.slice(0, 100).map((block) => ({
          id: block.id, text: block.text.slice(0, 300), frameKind: block.frameKind,
          bbox: block.bbox, confidence: block.confidence,
        })),
      });
      recordAgentAction('run_ocr_page', 'confirmed', 'OCR: сохранено блоков — ' + bubbles.length, activeSeries.id, activePage.id);
      setStatusText('OCR завершён: ' + bubbles.length + ' блоков сохранено на странице. ' + result.warnings.length + ' предупреждений.');
    } catch (error) {
      setStatusText(error instanceof Error ? 'Ошибка OCR: ' + error.message : 'Не удалось выполнить OCR.');
    } finally {
      setAgentOcrRunning(false);
    }
  };

  const undoAgentOcr = () => {
    const previous = ocrUndoHistory[ocrUndoHistory.length - 1];
    if (!previous) return;
    const currentSeries = seriesList.find((series) => series.id === previous.seriesId);
    const currentPage = currentSeries?.pages.find((page) => page.id === previous.pageId);
    setOcrRedoHistory((current) => [...current, { ...previous, bubbles: currentPage?.bubbles || [] }].slice(-10));
    onUpdatePageBubbles(previous.seriesId, previous.pageId, previous.bubbles);
    setOcrUndoHistory((current) => current.slice(0, -1));
    recordAgentAction('run_ocr_page', 'undone', 'Отменена последняя замена OCR', previous.seriesId, previous.pageId);
    setStatusText('Последняя замена OCR отменена.');
  };

  const redoAgentOcr = () => {
    const next = ocrRedoHistory[ocrRedoHistory.length - 1];
    if (!next) return;
    const currentSeries = seriesList.find((series) => series.id === next.seriesId);
    const currentPage = currentSeries?.pages.find((page) => page.id === next.pageId);
    setOcrUndoHistory((current) => [...current, { ...next, bubbles: currentPage?.bubbles || [] }].slice(-10));
    onUpdatePageBubbles(next.seriesId, next.pageId, next.bubbles);
    setOcrRedoHistory((current) => current.slice(0, -1));
    recordAgentAction('run_ocr_page', 'redone', 'Повторена отменённая замена OCR', next.seriesId, next.pageId);
    setStatusText('Последняя отменённая замена OCR восстановлена.');
  };


  const undoLatestMemoryAction = () => {
    const entry = [...actionLog].reverse().find((item) => item.undoData && (item.status === 'confirmed' || item.status === 'redone'));
    if (!entry?.undoData) return;
    const data = entry.undoData;
    if (data.kind === 'memory_note_add') setMemory((current) => current.filter((item) => item.id !== data.item.id));
    else if (data.kind === 'character_add') setStructuredMemory((current) => ({ ...current, characters: current.characters.filter((item) => item.id !== data.item.id) }));
    else if (data.kind === 'dialogue_add') setStructuredMemory((current) => ({ ...current, dialogues: current.dialogues.filter((item) => item.id !== data.item.id) }));
    else setAiSettings(data.before);
    setActionLog((current) => appendMangaAiActionLog(current.map((item) => item.id === entry.id ? { ...item, status: 'undone' } : item), {
      id: crypto.randomUUID(), timestamp: Date.now(), actionType: 'undo:' + entry.actionType, status: 'undone',
      summary: 'Отменено действие: ' + entry.summary, undoOf: entry.id,
    }));
    setStatusText('Последнее действие памяти отменено.');
  };

  const redoLatestMemoryAction = () => {
    const entry = [...actionLog].reverse().find((item) => item.undoData && item.status === 'undone');
    if (!entry?.undoData) return;
    const data = entry.undoData;
    if (data.kind === 'memory_note_add') setMemory((current) => current.some((item) => item.id === data.item.id) ? current : [...current, data.item]);
    else if (data.kind === 'character_add') setStructuredMemory((current) => ({ ...current, characters: current.characters.some((item) => item.id === data.item.id) ? current.characters : [...current.characters, data.item] }));
    else if (data.kind === 'dialogue_add') setStructuredMemory((current) => ({ ...current, dialogues: current.dialogues.some((item) => item.id === data.item.id) ? current.dialogues : [...current.dialogues, data.item] }));
    else setAiSettings(data.after);
    setActionLog((current) => appendMangaAiActionLog(current.map((item) => item.id === entry.id ? { ...item, status: 'redone' } : item), {
      id: crypto.randomUUID(), timestamp: Date.now(), actionType: 'redo:' + entry.actionType, status: 'redone',
      summary: 'Повторено действие: ' + entry.summary, undoOf: entry.id,
    }));
    setStatusText('Последнее отменённое действие памяти повторено.');
  };

  const confirmAgentAction = () => {
    if (!pendingAction || agentOcrRunning) return;
    let undoData: MangaAiUndoData | undefined;
    if (pendingAction.type === 'run_ocr_page') {
      const action = pendingAction;
      setPendingAction(null);
      void runAgentOcr(action);
      return;
    } else if (pendingAction.type === 'update_agent_settings') {
      undoData = { kind: 'settings_change', before: aiSettings, after: pendingAction.settings };
      setAiSettings(pendingAction.settings);
      setStatusText('Настройки Manga AI обновлены и сохранены.');
    } else if (pendingAction.type === 'navigate_to_page') {
      onNavigateToPage(pendingAction.seriesId, pendingAction.pageIndex);
      setStatusText('Открываю страницу «' + pendingAction.pageTitle + '» в читалке.');
    } else if (pendingAction.type === 'save_memory_note') {
      const saved = saveMemory(pendingAction.text);
      if (saved) undoData = { kind: 'memory_note_add', item: saved };
    } else if (pendingAction.type === 'save_text_correction') {
      recordTextCorrection({
        from: pendingAction.from,
        to: pendingAction.to,
        note: 'Исправление предложено Manga AI и подтверждено пользователем',
      });
      setStatusText('Исправление сохранено в правила OCR. Веса модели не изменялись.');
    } else if (pendingAction.type === 'save_character') {
      const now = Date.now();
      const exists = structuredMemory.characters.some((item) => item.name.toLowerCase() === pendingAction.name.toLowerCase());
      if (!exists) {
        const character = {
          id: crypto.randomUUID(), name: pendingAction.name, aliases: [],
          description: pendingAction.description, createdAt: now, updatedAt: now, confirmed: true,
        };
        undoData = { kind: 'character_add', item: character };
        setStructuredMemory((current) => ({ ...current, characters: [...current.characters, character] }));
      }
      setStatusText(exists ? 'Персонаж уже есть в памяти.' : 'Карточка персонажа сохранена в структурированную память.');
    } else if (pendingAction.type === 'save_dialogue') {
      const dialogue = {
        id: crypto.randomUUID(), seriesId: pendingAction.seriesId, pageId: pendingAction.pageId,
        pageTitle: pendingAction.pageTitle, text: pendingAction.text, speakerId: pendingAction.speakerId,
        confirmed: true, createdAt: Date.now(),
      };
      undoData = { kind: 'dialogue_add', item: dialogue };
      setStructuredMemory((current) => ({ ...current, dialogues: [...current.dialogues, dialogue] }));
      setStatusText('Реплика сохранена в подтверждённую память Manga AI.');
    } else {
      recordMissedBubble({ text: pendingAction.text, gender: pendingAction.gender, pageKey: pendingAction.pageKey, pageTitle: pendingAction.pageTitle });
      setStatusText('Пропущенная реплика сохранена в OCR-память для последующего анализа. Веса модели не изменялись.');
    }
    const confirmedAction = pendingAction;
    const actionSummary = confirmedAction.type === 'save_memory_note' ? 'Сохранена заметка памяти'
      : confirmedAction.type === 'save_text_correction' ? 'Добавлено правило OCR'
      : confirmedAction.type === 'save_character' ? 'Создана карточка персонажа: ' + confirmedAction.name
      : confirmedAction.type === 'save_dialogue' ? 'Сохранена реплика: ' + confirmedAction.text.slice(0, 100)
      : confirmedAction.type === 'save_missed_bubble' ? 'Сохранена пропущенная реплика: ' + confirmedAction.text.slice(0, 100)
      : confirmedAction.type === 'update_agent_settings' ? 'Изменены настройки агента'
      : confirmedAction.type === 'navigate_to_page' ? 'Переход на страницу: ' + confirmedAction.pageTitle
      : 'Запущен OCR';
    recordAgentAction(confirmedAction.type, 'confirmed', actionSummary,
      'seriesId' in confirmedAction ? confirmedAction.seriesId : undefined,
      'pageId' in confirmedAction ? confirmedAction.pageId : undefined, undoData);
    setPendingAction(null);
  };

  const addCharacterManually = () => {
    const name = characterNameDraft.trim();
    if (!name || structuredMemory.characters.some((item) => item.name.toLowerCase() === name.toLowerCase())) return;
    const now = Date.now();
    const character = { id: crypto.randomUUID(), name, aliases: [], description: characterDescriptionDraft.trim(), createdAt: now, updatedAt: now, confirmed: true };
    setStructuredMemory((current) => ({ ...current, characters: [...current.characters, character] }));
    recordAgentAction('manual_character_add', 'confirmed', 'Добавлена карточка персонажа: ' + name, undefined, undefined, { kind: 'character_add', item: character });
    setCharacterNameDraft('');
    setCharacterDescriptionDraft('');
    setStatusText('Карточка персонажа добавлена в структурированную память.');
  };

  const exportMemory = async () => {
    try {
      const manualAnnotations = readList<Record<string, unknown>>('manga-ai-manual-annotations-v1');
      const pageIds = [...new Set(manualAnnotations.map((item) => typeof item.pageId === 'string' ? item.pageId : '').filter(Boolean))];
      const images: Array<{ id: string; file_name: string; width: number; height: number; split_group: string; data_url: string }> = [];
      let totalImageBytes = 0;
      for (const pageId of pageIds) {
        const pageSeries = seriesList.find((series) => series.pages.some((page) => page.id === pageId));
        const page = pageSeries?.pages.find((item) => item.id === pageId);
        if (!page || !pageSeries) continue;
        const response = await fetch(page.imageSrc);
        if (!response.ok) throw new Error('Не удалось загрузить исходную страницу ' + page.title);
        const imageBlob = await response.blob();
        totalImageBytes += imageBlob.size;
        if (totalImageBytes > 60 * 1024 * 1024) throw new Error('Пакет изображений превышает 60 МБ. Экспортируйте главы отдельно.');
        const bitmap = await createImageBitmap(imageBlob);
        const imageWidth = bitmap.width;
        const imageHeight = bitmap.height;
        let exportBlob = imageBlob;
        if (!['image/png', 'image/jpeg', 'image/webp'].includes(imageBlob.type)) {
          const canvas = document.createElement('canvas');
          canvas.width = imageWidth;
          canvas.height = imageHeight;
          const context = canvas.getContext('2d');
          if (!context) {
            bitmap.close();
            throw new Error('Не удалось подготовить изображение ' + page.title);
          }
          context.drawImage(bitmap, 0, 0);
          exportBlob = await new Promise<Blob>((resolve, reject) =>
            canvas.toBlob(
              (value) => value ? resolve(value) : reject(new Error('Не удалось перекодировать изображение ' + page.title)),
              'image/png',
            )
          );
        }
        bitmap.close();
        totalImageBytes += exportBlob.size - imageBlob.size;
        if (totalImageBytes > 60 * 1024 * 1024) throw new Error('Пакет изображений после подготовки превышает 60 МБ. Экспортируйте главы отдельно.');
        const mime = exportBlob.type === 'image/jpeg' ? 'image/jpeg' : exportBlob.type === 'image/webp' ? 'image/webp' : 'image/png';
        const extension = mime === 'image/jpeg' ? 'jpg' : mime === 'image/webp' ? 'webp' : 'png';
        images.push({ id: page.id, file_name: `pages/${page.id.replace(/[^a-zA-Z0-9_-]/g, '_')}.${extension}`,
          width: imageWidth, height: imageHeight, split_group: pageSeries.id, data_url: await blobToDataUrl(exportBlob) });
      }
      const imageById = new Map(images.map((image) => [image.id, image]));
      const annotations = manualAnnotations.flatMap((item) => {
        const image = imageById.get(String(item.pageId));
        if (!image || !Array.isArray(item.polygon)) return [];
        return [{
          id: String(item.id || crypto.randomUUID()), image_id: String(item.pageId), kind: String(item.kind || 'unknown'),
          polygon: (item.polygon as Array<[number, number]>).map(([x, y]) => [
            Math.max(0, Math.min(image.width, x * image.width)),
            Math.max(0, Math.min(image.height, y * image.height)),
          ]),
          text: typeof item.text === 'string' ? item.text : '', confirmed_by_user: true,
          source_kind: 'user_annotation', source_reference: 'Manga AI unified export',
          speaker: { kind: String(item.speakerKind || 'unknown'), id: typeof item.speakerId === 'string' && item.speakerId ? item.speakerId : null,
            status: item.speakerKind === 'unknown' ? 'unknown' : 'confirmed' },
          person: { id: typeof item.personId === 'string' && item.personId ? item.personId : null,
            status: item.personId ? 'confirmed' : 'unknown', age_category: 'unknown' },
        }];
      });
      downloadMangaAiAnnotationPack(images, annotations);
      setStatusText(`Единый пакет Manga AI создан: ${images.length} исходных страниц, ${annotations.length} подтверждённых областей, память агента и OCR-база включены.`);
    } catch (error) {
      setStatusText(error instanceof Error ? error.message : 'Не удалось создать единый пакет Manga AI.');
    }
  };

  const importMemory = async (file?: File) => {
    if (!file) return;
    try {
      if (file.size > 150 * 1024 * 1024) throw new Error('Общий пакет больше допустимых 150 МБ.');
      const data = JSON.parse(await file.text()) as {
        format?: string; version?: number; memory?: MemoryItem[]; conversation?: ChatMessage[];
        structuredMemory?: Partial<MangaAiMemoryDatabase>; agentMemory?: Partial<MangaAiMemoryDatabase>;
        ocrCorrections?: unknown; manualAnnotations?: Array<Record<string, unknown>>;
        agent?: { memory?: MemoryItem[]; conversation?: ChatMessage[]; agentSettings?: Partial<MangaAiAgentSettings>; actionLog?: MangaAiActionLogEntry[]; ocrUndoHistory?: OcrBubbleSnapshot[]; ocrRedoHistory?: OcrBubbleSnapshot[] };
        images?: unknown[]; annotations?: unknown[];
        agentSettings?: Partial<MangaAiAgentSettings>;
        actionLog?: MangaAiActionLogEntry[]; ocrUndoHistory?: OcrBubbleSnapshot[]; ocrRedoHistory?: OcrBubbleSnapshot[];
        integrity?: { algorithm?: string; checksum?: string };
      };
      if (data.format === 'manga-ai-annotation-pack') {
        const result = await importMangaAiAnnotationPack(file, 'merge');
        setStructuredMemory(loadMangaAiMemory());
        setMemory(readList<MemoryItem>(MEMORY_KEY));
        setMessages(readList<ChatMessage>(CHAT_KEY));
        setAiSettings(readAgentSettings());
        setActionLog(loadMangaAiActionLog());
        setOcrUndoHistory(readList<OcrBubbleSnapshot>('manga-ai-ocr-undo-v1'));
        setOcrRedoHistory(readList<OcrBubbleSnapshot>('manga-ai-ocr-redo-v1'));
        setAutoSpeak(readMangaAiData<boolean | string>(AUTO_SPEAK_KEY, true) !== false &&
          readMangaAiData<boolean | string>(AUTO_SPEAK_KEY, true) !== 'false');
        setStatusText(`Общий пакет Manga AI импортирован: ${result.sharedDataKeys} разделов общего хранилища, ${result.imageCount} страниц, ${result.annotationCount} аннотаций.`);
        return;
      }
      if (!validateMangaAiArchivePayload(data)) throw new Error('Структура архива повреждена или не поддерживается. Импорт отменён.');
      if (!(await verifyMangaAiArchive(data))) throw new Error('Контрольная сумма архива не совпадает или формат повреждён. Импорт отменён.');
      const importedMemory = (data.memory || []).filter((item) => item && typeof item.text === 'string' && item.text.trim()).slice(0, 500);
      const importedChat = (data.conversation || []).filter((item) =>
        item && (item.role === 'user' || item.role === 'assistant') && typeof item.text === 'string'
      ).slice(-80).map((item, index) => ({
        id: typeof item.id === 'string' && item.id ? item.id : 'legacy-' + item.role + '-' + (item.createdAt || 0) + '-' + index,
        role: item.role,
        text: item.text.slice(0, 12000),
        createdAt: typeof item.createdAt === 'number' ? item.createdAt : 0,
      }));
      const previousCorrections = loadCorrectionsDb();
      const previousAnnotations = readMangaAiData<Record<string, unknown>[] | null>('manga-ai-manual-annotations-v1', null);
      try {
        if (data.version === 2 && data.ocrCorrections && typeof data.ocrCorrections === 'object') {
          importCorrectionsJsonText(JSON.stringify(data.ocrCorrections));
        }
        if (data.version === 2 && Array.isArray(data.manualAnnotations)) {
          const current = readList<Record<string, unknown>>('manga-ai-manual-annotations-v1');
          const merged = new Map<string, Record<string, unknown>>();
          for (const item of current) if (typeof item.id === 'string') merged.set(item.id, item);
          for (const item of data.manualAnnotations) if (item && typeof item.id === 'string') merged.set(item.id, item);
          if (!writeMangaAiData('manga-ai-manual-annotations-v1', [...merged.values()].slice(-5000))) throw new Error('Не удалось сохранить аннотации в общем наборе Manga AI.');
        }
      } catch (applyError) {
        try { importCorrectionsJsonText(JSON.stringify(previousCorrections)); } catch { /* best-effort rollback */ }
        if (previousAnnotations === null) removeMangaAiData('manga-ai-manual-annotations-v1');
        else writeMangaAiData('manga-ai-manual-annotations-v1', previousAnnotations);
        throw applyError;
      }
      setMemory((current) => {
        const merged = [...current];
        for (const item of importedMemory) {
          if (!merged.some((existing) => existing.text.toLowerCase() === item.text.toLowerCase())) {
            merged.push({ id: crypto.randomUUID(), text: item.text.slice(0, 4000), createdAt: Date.now() });
          }
        }
        return merged.slice(-500);
      });
      if (data.version === 2 && data.structuredMemory) {
        setStructuredMemory((current) => mergeMangaAiMemory(current, data.structuredMemory!));
      }
      if (data.version === 2 && Array.isArray(data.actionLog)) setActionLog((current) => mergeMangaAiActionLog(current, data.actionLog));
      if (data.version === 2 && Array.isArray(data.ocrUndoHistory)) setOcrUndoHistory((current) => [...current, ...data.ocrUndoHistory!].slice(-10));
      if (data.version === 2 && Array.isArray(data.ocrRedoHistory)) setOcrRedoHistory((current) => [...current, ...data.ocrRedoHistory!].slice(-10));
      if (data.version === 2 && data.agentSettings) {
        setAiSettings({
          temperature: typeof data.agentSettings.temperature === 'number' ? Math.max(0.05, Math.min(0.8, data.agentSettings.temperature)) : DEFAULT_AI_SETTINGS.temperature,
          maxTokens: typeof data.agentSettings.maxTokens === 'number' ? Math.round(Math.max(120, Math.min(400, data.agentSettings.maxTokens))) : DEFAULT_AI_SETTINGS.maxTokens,
          maxToolCalls: typeof data.agentSettings.maxToolCalls === 'number' ? Math.round(Math.max(1, Math.min(5, data.agentSettings.maxToolCalls))) : DEFAULT_AI_SETTINGS.maxToolCalls,
          memoryItems: typeof data.agentSettings.memoryItems === 'number' ? Math.round(Math.max(4, Math.min(20, data.agentSettings.memoryItems))) : DEFAULT_AI_SETTINGS.memoryItems,
        });
      }
      setMessages((current) => mergeMangaAiConversation(current, importedChat, 80));
      setStatusText(data.version === 2 ? 'Архив .mangaai проверен и объединён: память, история, персонажи, реплики, ручные полигоны, OCR-правила, журнал действий, история отмены OCR и настройки агента импортированы.' : 'Архив v1 импортирован. Для полной резервной копии используйте новый формат v2.');
    } catch (error) {
      setStatusText(error instanceof Error ? error.message : 'Не удалось импортировать память.');
    } finally {
      if (importRef.current) importRef.current.value = '';
    }
  };

  const progress = status?.downloading
    ? Math.min(100, Math.round((status.downloadedBytes / Math.max(status.totalBytes || MODEL_BYTES, 1)) * 100))
    : 0;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[#080C12]">
      <input ref={importRef} type="file" accept=".mangaai,application/json" className="hidden"
        onChange={(event) => void importMemory(event.target.files?.[0])} />
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[#1E293B] bg-[#0F1623] px-4 py-3">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#2563EB]/15 text-[#60A5FA]"><BrainCircuit className="h-6 w-6" /></div>
          <div>
            <h1 className="text-sm font-bold text-white">Manga AI</h1>
            <p className="text-[10px] text-[#94A3B8]">Единый помощник · локальная модель · память обучения</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className={'rounded-full border px-2.5 py-1 text-[10px] ' + (status?.installed ? 'border-emerald-700 bg-emerald-950/40 text-emerald-300' : 'border-amber-700 bg-amber-950/30 text-amber-300')}>
            {status?.installed ? 'Модель установлена' : 'Модель не установлена'}
          </span>
          <button type="button" onClick={() => setShowAiSettings((value) => !value)} className="flex items-center gap-1.5 rounded-lg border border-[#334155] px-3 py-2 text-[10px] text-[#CBD5E1] hover:bg-[#1E293B]">
            <Settings2 className="h-3.5 w-3.5" /> Настройки ИИ
          </button>
          <button type="button" onClick={() => setShowMemory((value) => !value)} className="flex items-center gap-1.5 rounded-lg border border-[#334155] px-3 py-2 text-[10px] text-[#CBD5E1] hover:bg-[#1E293B]">
            <Archive className="h-3.5 w-3.5" /> Память ({memory.length})
          </button>
          <button type="button" onClick={() => setShowActionLog((value) => !value)} className="flex items-center gap-1.5 rounded-lg border border-[#334155] px-3 py-2 text-[10px] text-[#CBD5E1] hover:bg-[#1E293B]">
            <Archive className="h-3.5 w-3.5" /> Журнал ({actionLog.length})
          </button>
        </div>
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-hidden p-3 xl:grid-cols-[minmax(0,1fr)_310px]">
        <section className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-[#243044] bg-[#0F1623]">
          <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[#243044] px-4 py-3">
            <MessageSquare className="h-4 w-4 text-[#60A5FA]" />
            <div className="text-xs font-semibold text-white">Диалог с Manga AI</div>
            <span className="ml-auto text-[9px] text-[#64748B]">Контекст: {activeSeries?.title || 'манга не выбрана'} · стр. {activePage ? pageIndex + 1 : '—'} / {activeSeries?.pages.length || 0}</span>
            {messages.length > 0 && (
              confirmClearChat ? (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      stopAllSpeech();
                      setSpeakingMessageId(null);
                      cancelEditMessage();
                      setMessages([]);
                      setConfirmClearChat(false);
                      setStatusText('Чат очищен.');
                    }}
                    className="rounded border border-red-600/70 bg-red-950/50 px-2 py-1 text-[9px] font-semibold text-red-200 hover:bg-red-900/60"
                  >
                    Удалить всё
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClearChat(false)}
                    className="rounded border border-[#334155] px-2 py-1 text-[9px] text-[#CBD5E1] hover:bg-[#1E293B]"
                  >
                    Отмена
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmClearChat(true)}
                  title="Очистить историю сообщений"
                  className="inline-flex items-center gap-1 rounded border border-[#334155] px-2 py-1 text-[9px] text-[#94A3B8] hover:border-red-500/60 hover:text-red-300"
                >
                  <Trash2 className="h-3 w-3" /> Очистить
                </button>
              )
            )}
          </div>
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
            {messages.length === 0 && (
              <div className="mx-auto mt-8 max-w-lg rounded-xl border border-dashed border-[#334155] bg-[#111722] p-5 text-center">
                <BrainCircuit className="mx-auto h-9 w-9 text-[#3B82F6]" />
                <h2 className="mt-3 text-sm font-semibold text-white">Начните разговор с Manga AI</h2>
                <p className="mt-2 text-xs leading-relaxed text-[#94A3B8]">Помощник работает на локальной языковой модели. Он сможет отвечать на вопросы, учитывать сохранённую память и постепенно накапливать подтверждённые вами знания.</p>
                {!status?.installed && <p className="mt-3 text-[10px] text-amber-300">Для начала установите модель справа. Загрузка выполняется только после нажатия кнопки.</p>}
              </div>
            )}
            {messages.map((item) => {
              const isEditing = editingMessageId === item.id;
              const isSpeaking = speakingMessageId === item.id;
              return (
                <div key={item.id} className={'flex ' + (item.role === 'user' ? 'justify-end' : 'justify-start')}>
                  <div className={'max-w-[88%] rounded-xl px-3 py-2.5 ' + (item.role === 'user' ? 'bg-[#17345B] text-[#EAF2FF]' : 'border border-[#243044] bg-[#111722] text-[#E2E8F0]')}>
                    <div className="mb-1 flex items-center justify-between gap-3">
                      <span className="text-[9px] font-semibold text-[#94A3B8]">{item.role === 'user' ? 'Вы' : 'Manga AI'}</span>
                      {!isEditing && (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => startEditMessage(item)}
                            title="Изменить или удалить слова в сообщении"
                            aria-label="Изменить текст сообщения"
                            className="inline-flex items-center gap-0.5 rounded px-1 py-0.5 text-[9px] text-[#94A3B8] hover:bg-white/10 hover:text-white"
                          >
                            <Pencil className="h-2.5 w-2.5" />
                            <span>Изменить</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteMessage(item.id)}
                            title="Удалить сообщение"
                            aria-label="Удалить сообщение"
                            className="inline-flex items-center rounded px-1 py-0.5 text-[9px] text-[#94A3B8] hover:bg-red-500/20 hover:text-red-300"
                          >
                            <Trash2 className="h-2.5 w-2.5" />
                          </button>
                        </div>
                      )}
                    </div>
                    {isEditing ? (
                      <div className="space-y-2">
                        <textarea
                          value={editingMessageText}
                          onChange={(event) => setEditingMessageText(event.target.value)}
                          onKeyDown={(event) => {
                            if (event.key === 'Escape') cancelEditMessage();
                            if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) saveEditMessage();
                          }}
                          rows={Math.min(8, Math.max(2, editingMessageText.split('\n').length + 1))}
                          className="w-full min-w-[220px] resize-y rounded-lg border border-[#3B82F6] bg-[#080C12] px-2.5 py-1.5 text-xs leading-relaxed text-white outline-none"
                          autoFocus
                        />
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={saveEditMessage}
                            className="inline-flex items-center gap-1 rounded-md bg-[#2563EB] px-2.5 py-1 text-[10px] font-semibold text-white hover:bg-[#1D4ED8]"
                          >
                            <Check className="h-3 w-3" /> Сохранить
                          </button>
                          <button
                            type="button"
                            onClick={cancelEditMessage}
                            className="inline-flex items-center gap-1 rounded-md border border-[#475569] px-2.5 py-1 text-[10px] text-[#CBD5E1] hover:bg-[#1E293B]"
                          >
                            <X className="h-3 w-3" /> Отмена
                          </button>
                          <span className="text-[9px] text-[#94A3B8]">Удалите лишние слова — пустое сообщение удалится</span>
                        </div>
                      </div>
                    ) : (
                      <>
                        <p className="whitespace-pre-wrap break-words text-xs leading-relaxed">{item.text}</p>
                        <div className="mt-2 flex flex-wrap items-center gap-3">
                          {item.role === 'assistant' && (
                            <button
                              type="button"
                              onClick={() => speakMessage(item.id, item.text)}
                              className={'inline-flex items-center gap-1 text-[9px] ' + (isSpeaking ? 'text-amber-300 hover:text-amber-200' : 'text-[#93C5FD] hover:text-white')}
                            >
                              {isSpeaking ? <VolumeX className="h-3 w-3" /> : <Volume2 className="h-3 w-3" />}
                              {isSpeaking ? 'Стоп озвучки' : 'Озвучить'}
                            </button>
                          )}
                          {item.role === 'assistant' && (
                            <button
                              type="button"
                              onClick={() => {
                                const saved = saveMemory(item.text);
                                if (saved) recordAgentAction('memory_note_add', 'confirmed', 'Сохранён ответ в память', undefined, undefined, { kind: 'memory_note_add', item: saved });
                              }}
                              className="inline-flex items-center gap-1 text-[9px] text-[#93C5FD] hover:text-white"
                            >
                              <BookmarkPlus className="h-3 w-3" /> Сохранить ответ в память
                            </button>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
            {busy && (
              <div className="flex flex-wrap items-center gap-2 text-xs text-[#94A3B8]">
                <LoaderCircle className="h-4 w-4 animate-spin" />
                <span>Manga AI формирует ответ на процессоре…</span>
                <button
                  type="button"
                  onClick={stopThinking}
                  className="inline-flex items-center gap-1 rounded-md border border-red-500/60 bg-red-950/40 px-2 py-0.5 text-[10px] font-semibold text-red-200 hover:bg-red-900/50"
                >
                  <Square className="h-2.5 w-2.5 fill-current" /> Остановить
                </button>
              </div>
            )}
            <div ref={endRef} />
          </div>
          {pendingAction && (
            <div className="mx-3 mb-2 rounded-lg border border-amber-700/60 bg-amber-950/20 p-3">
              <div className="text-[10px] font-semibold text-amber-200">Manga AI предлагает изменение — требуется подтверждение</div>
              <p className="mt-1 whitespace-pre-wrap break-words text-[10px] text-[#E2E8F0]">
                {pendingAction.type === 'save_memory_note'
                  ? 'Сохранить в память: ' + pendingAction.text
                  : pendingAction.type === 'save_text_correction'
                    ? 'Добавить правило OCR: «' + pendingAction.from + '» → «' + pendingAction.to + '»'
                    : pendingAction.type === 'save_character'
                      ? 'Создать карточку персонажа: ' + pendingAction.name + (pendingAction.description ? ' — ' + pendingAction.description : '')
                      : pendingAction.type === 'save_dialogue'
                        ? 'Сохранить реплику со страницы «' + pendingAction.pageTitle + '»: ' + pendingAction.text
                        : pendingAction.type === 'save_missed_bubble'
                          ? 'Добавить пропущенную реплику в OCR-память со страницы «' + pendingAction.pageTitle + '»: ' + pendingAction.text
                          : pendingAction.type === 'run_ocr_page'
                            ? 'Запустить локальный OCR на странице «' + pendingAction.pageTitle + '». Текущие OCR-блоки будут заменены.'
                            : pendingAction.type === 'update_agent_settings'
                              ? 'Изменить параметры агента: температура ' + pendingAction.settings.temperature + ', токены ' + pendingAction.settings.maxTokens + ', вызовы инструментов ' + pendingAction.settings.maxToolCalls + ', память ' + pendingAction.settings.memoryItems
                              : 'Перейти в читалке на страницу ' + (pendingAction.pageIndex + 1) + ': ' + pendingAction.pageTitle}
              </p>
              <div className="mt-2 flex gap-2">
                <button type="button" onClick={confirmAgentAction} disabled={agentOcrRunning} className="rounded-md bg-[#2563EB] px-3 py-1.5 text-[10px] font-semibold text-white disabled:opacity-40">{agentOcrRunning ? 'Выполняется OCR…' : pendingAction.type === 'run_ocr_page' ? 'Подтвердить и запустить OCR' : pendingAction.type === 'update_agent_settings' ? 'Применить настройки' : pendingAction.type === 'navigate_to_page' ? 'Перейти на страницу' : 'Подтвердить и сохранить'}</button>
                <button type="button" onClick={() => { recordAgentAction(pendingAction.type, 'rejected', 'Отклонено предложение: ' + pendingAction.type, 'seriesId' in pendingAction ? pendingAction.seriesId : undefined, 'pageId' in pendingAction ? pendingAction.pageId : undefined); setPendingAction(null); }} className="rounded-md border border-[#475569] px-3 py-1.5 text-[10px] text-[#CBD5E1]">Отклонить</button>
              </div>
            </div>
          )}
          {statusText && <div className="mx-3 mb-2 flex items-start gap-2 rounded-lg border border-[#334155] bg-[#111722] px-3 py-2 text-[10px] text-[#CBD5E1]"><AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />{statusText}</div>}
          {actionLog.some((item) => item.undoData && (item.status === 'confirmed' || item.status === 'redone')) || actionLog.some((item) => item.undoData && item.status === 'undone') ? (
            <div className="mx-3 mb-2 flex gap-2">
              <button type="button" onClick={undoLatestMemoryAction} disabled={!actionLog.some((item) => item.undoData && (item.status === 'confirmed' || item.status === 'redone'))} className="rounded-md border border-[#475569] px-2 py-1 text-[9px] text-[#CBD5E1] disabled:opacity-40">Отменить действие памяти</button>
              <button type="button" onClick={redoLatestMemoryAction} disabled={!actionLog.some((item) => item.undoData && item.status === 'undone')} className="rounded-md border border-[#475569] px-2 py-1 text-[9px] text-[#CBD5E1] disabled:opacity-40">Повторить действие памяти</button>
            </div>
          ) : null}
          {(ocrUndoHistory.length > 0 || ocrRedoHistory.length > 0) && (
            <div className="mx-3 mb-2 flex gap-2">
              <button type="button" onClick={undoAgentOcr} disabled={!ocrUndoHistory.length} className="rounded-md border border-[#475569] px-2 py-1 text-[9px] text-[#CBD5E1] disabled:opacity-40">Отменить OCR</button>
              <button type="button" onClick={redoAgentOcr} disabled={!ocrRedoHistory.length} className="rounded-md border border-[#475569] px-2 py-1 text-[9px] text-[#CBD5E1] disabled:opacity-40">Повторить OCR</button>
            </div>
          )}
          <div className="flex shrink-0 items-end gap-2 border-t border-[#243044] p-3">
            <div className="relative min-w-0 flex-1">
              <textarea
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault();
                    if (!busy) void sendMessage();
                  }
                }}
                placeholder={
                  dictationState === 'listening'
                    ? 'Слушаю речь офлайн… Говорите по-русски'
                    : busy
                      ? 'Модель думает… Нажмите «Остановить» или наберите следующий вопрос'
                      : status?.installed
                        ? 'Напишите сообщение Manga AI или нажмите микрофон…'
                        : 'Сначала установите модель… (микрофон доступен для проверки)'
                }
                rows={2}
                className={
                  'min-h-[48px] max-h-32 w-full resize-y rounded-lg border bg-[#080C12] px-3 py-2 text-xs text-white outline-none ' +
                  (draft ? 'pr-8 ' : '') +
                  (dictationState === 'listening' ? 'border-red-500/80 focus:border-red-400' : 'border-[#334155] focus:border-[#3B82F6]')
                }
              />
              {draft && (
                <button
                  type="button"
                  onClick={() => setDraft('')}
                  title="Очистить поле ввода"
                  aria-label="Очистить поле ввода"
                  className="absolute right-2 top-2 rounded p-0.5 text-[#64748B] hover:bg-white/10 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => void toggleDictation()}
              title={dictationState === 'listening' ? 'Остановить офлайн-диктовку' : dictationState === 'preparing' ? 'Отменить подготовку микрофона' : 'Офлайн-голосовой ввод (русский, Vosk)'}
              aria-label={dictationState === 'listening' ? 'Остановить офлайн-диктовку' : 'Начать офлайн-голосовой ввод'}
              aria-pressed={dictationState === 'listening'}
              className={'flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border transition-colors ' + (
                dictationState === 'listening'
                  ? 'animate-pulse border-red-500 bg-red-600/90 text-white hover:bg-red-500'
                  : dictationState === 'preparing'
                    ? 'border-amber-500/70 bg-amber-950/50 text-amber-200 hover:bg-amber-900/50'
                    : 'border-[#334155] bg-[#161E2E] text-[#CBD5E1] hover:border-[#3B82F6] hover:bg-[#1E293B] hover:text-white'
              )}
            >
              {dictationState === 'preparing' ? (
                <LoaderCircle className="h-4 w-4 animate-spin" />
              ) : dictationState === 'listening' ? (
                <MicOff className="h-4 w-4" />
              ) : (
                <Mic className="h-4 w-4" />
              )}
            </button>
            {busy ? (
              <button
                type="button"
                onClick={stopThinking}
                title="Остановить размышление ИИ и освободить процессор"
                aria-label="Остановить размышление ИИ"
                className="flex h-11 shrink-0 items-center gap-2 rounded-lg border border-red-500/70 bg-red-600/90 px-4 text-xs font-semibold text-white hover:bg-red-500"
              >
                <Square className="h-3.5 w-3.5 fill-current" /> Остановить
              </button>
            ) : (
              <button
                type="button"
                disabled={!draft.trim() || !status?.installed}
                onClick={() => void sendMessage()}
                className="flex h-11 shrink-0 items-center gap-2 rounded-lg bg-[#2563EB] px-4 text-xs font-semibold text-white hover:bg-[#1D4ED8] disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Send className="h-4 w-4" /> Отправить
              </button>
            )}
          </div>
        </section>

        <aside className="min-h-0 space-y-3 overflow-y-auto">
          {showActionLog && (
            <section className="rounded-xl border border-[#243044] bg-[#0F1623] p-3">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-semibold text-white">Журнал Manga AI</div>
                <span className="text-[9px] text-[#64748B]">последние {Math.min(50, actionLog.length)} из {actionLog.length}</span>
              </div>
              <p className="mt-1 text-[9px] text-[#94A3B8]">Подтверждения, отклонения, выполнение OCR, отмена и повтор. Журнал хранится локально и включается в .mangaai.</p>
              <div className="mt-2 max-h-64 space-y-1 overflow-y-auto">
                {actionLog.slice(-50).reverse().map((entry) => (
                  <div key={entry.id} className="rounded-md bg-[#080C12] px-2 py-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[9px] font-medium text-[#E2E8F0]">{entry.summary}</span>
                      <span className={'shrink-0 text-[8px] ' + (entry.status === 'confirmed' || entry.status === 'redone' ? 'text-emerald-300' : entry.status === 'rejected' ? 'text-amber-300' : 'text-sky-300')}>{entry.status === 'confirmed' ? 'выполнено' : entry.status === 'rejected' ? 'отклонено' : entry.status === 'undone' ? 'отменено' : 'повторено'}</span>
                    </div>
                    <div className="mt-0.5 text-[8px] text-[#64748B]">{new Date(entry.timestamp).toLocaleString()} · {entry.actionType}{entry.pageId ? ' · ' + entry.pageId : ''}</div>
                  </div>
                ))}
                {actionLog.length === 0 && <p className="text-[10px] text-[#64748B]">Пока действий нет.</p>}
              </div>
            </section>
          )}
          {showAiSettings && (
            <section className="rounded-xl border border-[#243044] bg-[#0F1623] p-4">
              <div className="text-xs font-semibold text-white">Настройки Manga AI</div>
              <label className="mt-3 flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-[#334155] bg-[#080C12] p-3 text-[10px] text-[#E2E8F0]">
                <span><span className="block font-semibold">Автоматически озвучивать ответы ИИ</span><span className="mt-0.5 block text-[9px] text-[#94A3B8]">Локальный Silero v5 RU · голос рассказчика</span></span>
                <input type="checkbox" checked={autoSpeak} onChange={(event) => setAutoSpeak(event.target.checked)} className="h-4 w-4 accent-blue-500" />
              </label>
              <p className="mt-2 text-[9px] leading-relaxed text-[#94A3B8]">Параметры реально применяются к локальному агенту. Слабый режим CPU закреплён: 2 потока и контекст 2048 токенов.</p>
              <label className="mt-3 block text-[10px] text-[#CBD5E1]">Температура: {aiSettings.temperature.toFixed(2)}</label>
              <input type="range" min="0.05" max="0.8" step="0.05" value={aiSettings.temperature} onChange={(event) => setAiSettings((current) => ({ ...current, temperature: Number(event.target.value) }))} className="w-full" />
              <p className="text-[9px] text-[#64748B]">Ниже — точнее и сдержаннее; выше — разнообразнее, но чаще допускает ошибки.</p>
              <label className="mt-3 block text-[10px] text-[#CBD5E1]">Максимум токенов ответа: {aiSettings.maxTokens}</label>
              <input type="range" min="120" max="400" step="20" value={aiSettings.maxTokens} onChange={(event) => setAiSettings((current) => ({ ...current, maxTokens: Number(event.target.value) }))} className="w-full" />
              <p className="text-[9px] text-[#64748B]">Больше — длиннее ответы и выше время генерации.</p>
              <label className="mt-3 block text-[10px] text-[#CBD5E1]">Вызовов инструментов за запрос: {aiSettings.maxToolCalls}</label>
              <input type="range" min="1" max="5" step="1" value={aiSettings.maxToolCalls} onChange={(event) => setAiSettings((current) => ({ ...current, maxToolCalls: Number(event.target.value) }))} className="w-full" />
              <p className="text-[9px] text-[#64748B]">Больше — агент может собрать больше контекста за один ответ, но запрос займёт дольше.</p>
              <label className="mt-3 block text-[10px] text-[#CBD5E1]">Записей памяти в контексте: {aiSettings.memoryItems}</label>
              <input type="range" min="4" max="20" step="1" value={aiSettings.memoryItems} onChange={(event) => setAiSettings((current) => ({ ...current, memoryItems: Number(event.target.value) }))} className="w-full" />
              <p className="text-[9px] text-[#64748B]">Больше записей — шире контекст, но он быстрее заполняется.</p>
              <button type="button" onClick={() => setAiSettings(DEFAULT_AI_SETTINGS)} className="mt-3 w-full rounded-md border border-[#334155] px-3 py-2 text-[10px] text-[#CBD5E1]">Сбросить настройки</button>
            </section>
          )}
          <section className="rounded-xl border border-[#243044] bg-[#0F1623] p-4">
            <div className="flex items-center gap-2 text-xs font-semibold text-white"><Cpu className="h-4 w-4 text-[#60A5FA]" /> Локальная языковая модель</div>
            <div className="mt-3 rounded-lg bg-[#080C12] p-3">
              <div className="text-xs font-semibold text-[#E2E8F0]">Qwen2.5 0.5B Instruct · Q4_0</div>
              <p className="mt-1 text-[10px] leading-relaxed text-[#94A3B8]">Компактная стартовая модель для диалога. Около 429 МБ. Работает локально, без отправки сообщений в облако. Не является ещё обученной визуальной моделью OCR.</p>
              <div className="mt-2 text-[9px] text-[#64748B]">Лицензия Apache-2.0 · Контекст 2048 токенов · до 2 потоков CPU</div>
            </div>
            {status?.loaded && (
              <button type="button" onClick={() => void unloadModel()} className="mt-3 w-full rounded-lg border border-[#334155] px-3 py-2 text-[10px] text-[#CBD5E1] hover:bg-[#1E293B]">Выгрузить из оперативной памяти</button>
            )}
            {status?.error && !status?.downloading && (
              <div className="mt-3 rounded-lg border border-red-800/70 bg-red-950/30 p-2.5 text-[10px] leading-relaxed text-red-200">
                {status.error}
              </div>
            )}
            {status?.downloading ? (
              <div className="mt-3">
                <div className="flex justify-between text-[10px] text-[#CBD5E1]"><span>Загрузка модели</span><span>{progress}%</span></div>
                <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-[#243044]"><div className="h-full rounded-full bg-[#3B82F6]" style={{ width: progress + '%' }} /></div>
                <p className="mt-1 text-[9px] text-[#94A3B8]">{(status.downloadedBytes / 1048576).toFixed(0)} / {((status.totalBytes || MODEL_BYTES) / 1048576).toFixed(0)} МБ</p>
              </div>
            ) : status?.installed ? (
              <div className="mt-3 flex items-center gap-2 text-[10px] text-emerald-300"><CheckCircle2 className="h-4 w-4" /> Файл модели проверен и доступен</div>
            ) : (
              <button type="button" onClick={() => void installModel()} className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg bg-[#2563EB] px-3 py-2.5 text-xs font-semibold text-white hover:bg-[#1D4ED8]"><Download className="h-4 w-4" /> Установить модель (≈429 МБ)</button>
            )}
            <p className="mt-3 text-[9px] leading-relaxed text-[#64748B]">В официальном Windows-установщике модель уже включена. В dev-сборке или при восстановлении её можно установить вручную. После установки работает без интернета.</p>
          </section>

          <section className="rounded-xl border border-[#243044] bg-[#0F1623] p-4">
            <div className="flex items-center gap-2 text-xs font-semibold text-white"><Mic className="h-4 w-4 text-[#60A5FA]" /> Офлайн-голосовой ввод</div>
            <div className="mt-2 rounded-lg bg-[#080C12] p-3">
              <div className="text-xs font-semibold text-[#E2E8F0]">Vosk Small RU · 0.22</div>
              <p className="mt-1 text-[10px] leading-relaxed text-[#94A3B8]">Встроенная в программу модель распознавания русской речи (≈44 МБ). Голос не отправляется в облако и работает полностью офлайн без докачки.</p>
            </div>
            {sttStatus?.error && !sttStatus.downloading && !sttStatus.extracting && (
              <div className="mt-2 rounded-lg border border-red-800/70 bg-red-950/30 p-2 text-[10px] text-red-200">{sttStatus.error}</div>
            )}
            {sttStatus?.downloading || sttStatus?.extracting ? (
              <div className="mt-3">
                <div className="flex justify-between text-[10px] text-[#CBD5E1]">
                  <span>{sttStatus.extracting ? 'Подготовка архива модели…' : 'Загрузка модели речи'}</span>
                  <span>{sttStatus.extracting ? '…' : Math.min(100, Math.round((sttStatus.downloadedBytes / Math.max(sttStatus.totalBytes || STT_MODEL_FALLBACK_BYTES, 1)) * 100)) + '%'}</span>
                </div>
                <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-[#243044]">
                  <div className="h-full rounded-full bg-[#3B82F6]" style={{ width: (sttStatus.extracting ? 100 : Math.min(100, Math.round((sttStatus.downloadedBytes / Math.max(sttStatus.totalBytes || STT_MODEL_FALLBACK_BYTES, 1)) * 100))) + '%' }} />
                </div>
              </div>
            ) : sttStatus?.installed || sttStatus?.cachedInBrowser ? (
              <div className="mt-3 flex items-center gap-2 text-[10px] text-emerald-300">
                {sttModelState === 'loading' ? (
                  <>
                    <LoaderCircle className="h-4 w-4 animate-spin text-amber-300" />
                    <span className="text-amber-200">Прогрев офлайн-модели в фоне…</span>
                  </>
                ) : sttModelState === 'ready' ? (
                  <>
                    <CheckCircle2 className="h-4 w-4" />
                    <span>Готова — микрофон запускается сразу</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="h-4 w-4" />
                    <span>Встроенная модель речи готова к офлайн-диктовке</span>
                  </>
                )}
              </div>
            ) : (
              <button type="button" onClick={() => void installSttModel()} className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg border border-[#334155] bg-[#161E2E] px-3 py-2 text-[11px] font-semibold text-white hover:bg-[#1E293B]"><Download className="h-3.5 w-3.5" /> Подготовить голос (≈44 МБ)</button>
            )}
          </section>

          <section className="rounded-xl border border-[#243044] bg-[#0F1623] p-4">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-semibold text-white">Память и перенос знаний</div>
              <span className="text-[9px] text-[#94A3B8]">{memory.length} заметок · {structuredMemory.characters.length} персонажей · {structuredMemory.dialogues.length} реплик</span>
            </div>
            <p className="mt-2 text-[10px] leading-relaxed text-[#94A3B8]">Сюда сохраняются подтверждённые правила, сведения о персонажах и ваши указания. Архив переносит знания и диалоги, но не изменяет веса нейросети.</p>
            <div className="mt-3 flex gap-2">
              <button type="button" onClick={exportMemory} className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-[#334155] px-2 py-2 text-[10px] text-[#CBD5E1] hover:bg-[#1E293B]"><Download className="h-3.5 w-3.5" /> Экспорт общего пакета .json</button>
              <button type="button" onClick={() => importRef.current?.click()} className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-[#334155] px-2 py-2 text-[10px] text-[#CBD5E1] hover:bg-[#1E293B]"><Upload className="h-3.5 w-3.5" /> Импорт</button>
            </div>
            {showMemory && (
              <div className="mt-3 space-y-2 border-t border-[#243044] pt-3">
                <textarea value={memoryDraft} onChange={(event) => setMemoryDraft(event.target.value)} rows={3} placeholder="Добавьте правило, факт о персонаже или исправление, которое ИИ должен учитывать…" className="w-full rounded-lg border border-[#334155] bg-[#080C12] px-3 py-2 text-xs text-white outline-none focus:border-[#3B82F6]" />
                <button type="button" onClick={() => { const saved = saveMemory(memoryDraft); if (saved) recordAgentAction('memory_note_add', 'confirmed', 'Добавлена заметка памяти', undefined, undefined, { kind: 'memory_note_add', item: saved }); setMemoryDraft(''); }} disabled={!memoryDraft.trim()} className="w-full rounded-lg bg-[#1D4ED8] px-3 py-2 text-[10px] font-semibold text-white disabled:opacity-40">Сохранить в память</button>
                <div className="rounded-lg border border-[#243044] bg-[#080C12] p-2.5">
                  <div className="mb-2 text-[10px] font-semibold text-white">Карточки персонажей ({structuredMemory.characters.length})</div>
                  <input value={characterNameDraft} onChange={(event) => setCharacterNameDraft(event.target.value)} placeholder="Имя персонажа" className="w-full rounded-md border border-[#334155] bg-[#111722] px-2 py-1.5 text-[10px] text-white" />
                  <textarea value={characterDescriptionDraft} onChange={(event) => setCharacterDescriptionDraft(event.target.value)} rows={2} placeholder="Подтверждённые признаки и заметки (не угадывать пол/голос)" className="mt-1.5 w-full rounded-md border border-[#334155] bg-[#111722] px-2 py-1.5 text-[10px] text-white" />
                  <button type="button" onClick={addCharacterManually} disabled={!characterNameDraft.trim()} className="mt-1.5 w-full rounded-md bg-[#1D4ED8] px-2 py-1.5 text-[10px] font-semibold text-white disabled:opacity-40">Добавить персонажа</button>
                  <div className="mt-2 max-h-36 space-y-1 overflow-y-auto">
                    {structuredMemory.characters.map((character) => <div key={character.id} className="rounded-md bg-[#111722] p-2 text-[10px] text-[#CBD5E1]"><div className="font-semibold text-white">{character.name}</div>{character.description && <div className="mt-0.5">{character.description}</div>}</div>)}
                  </div>
                </div>
                <div className="max-h-64 space-y-2 overflow-y-auto">
                  {memory.map((item) => <div key={item.id} className="flex items-start gap-2 rounded-lg bg-[#080C12] p-2"><p className="min-w-0 flex-1 whitespace-pre-wrap text-[10px] leading-relaxed text-[#CBD5E1]">{item.text}</p><button type="button" onClick={() => setMemory((current) => current.filter((entry) => entry.id !== item.id))} title="Удалить запись" className="text-[#64748B] hover:text-red-300"><Trash2 className="h-3.5 w-3.5" /></button></div>)}
                </div>
              </div>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
};
