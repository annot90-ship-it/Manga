import * as cheerio from 'cheerio';
import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import express from 'express';
import type { Request, Response } from 'express';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { executeMangaAiAgentTool, MANGA_AI_TOOL_NAMES, type MangaAiAgentContext, type MangaAiPendingAction } from './src/utils/mangaAiAgentTools.ts';

const currentFilename =
  typeof __filename !== 'undefined' ? __filename : fileURLToPath(import.meta.url);
const currentDirname =
  typeof __dirname !== 'undefined' ? __dirname : path.dirname(currentFilename);

const MODEL_DATA_DIR = process.env.MANGAREADER_DATA_DIR || currentDirname;
const SILERO_MODELS_DIR = path.join(MODEL_DATA_DIR, '.silero-models');

const MAX_CHUNK_BYTES = 8 * 1024 * 1024;

const ALLOWED_SILERO_FILES = new Set([
  'acoustic_v5_ru.onnx',
  'vocoder_v5_ru.onnx',
  'ngram_core.onnx',
  'ngrams.json',
  'exceptions.json',
]);

const SILERO_MODEL_URLS: Record<string, string> = {
  'acoustic_v5_ru.onnx':
    'https://github.com/some1-in-here/silero-tts-onnx/releases/download/v0.5.0/acoustic_v5_ru.onnx',
  'vocoder_v5_ru.onnx':
    'https://github.com/some1-in-here/silero-tts-onnx/releases/download/v0.5.0/vocoder_v5_ru.onnx',
  'ngram_core.onnx':
    'https://github.com/some1-in-here/silero-tts-onnx/releases/download/v0.5.0/ngram_core.onnx',
  'ngrams.json':
    'https://raw.githubusercontent.com/some1-in-here/silero-tts-onnx/master/silero_onnx/data/ngrams.json',
  'exceptions.json':
    'https://raw.githubusercontent.com/some1-in-here/silero-tts-onnx/master/silero_onnx/data/exceptions.json',
};

const inFlightModelDownloads = new Map<string, Promise<void>>();

const MANGA_AI_DIR = path.join(MODEL_DATA_DIR, 'manga-ai');
const MANGA_AI_MODEL_FILE = 'qwen2.5-0.5b-instruct-q4_0.gguf';
const MANGA_AI_MODEL_PATH = process.env.MANGAREADER_MANGA_AI_MODEL_PATH || (process.env.NODE_ENV === 'production' ? path.join(MANGA_AI_DIR, MANGA_AI_MODEL_FILE) : path.join(currentDirname, '.manga-ai-model', MANGA_AI_MODEL_FILE));
const MANGA_AI_MODEL_CANDIDATES = Array.from(new Set([
  MANGA_AI_MODEL_PATH,
  path.join(MANGA_AI_DIR, MANGA_AI_MODEL_FILE),
  path.join(currentDirname, '.manga-ai-model', MANGA_AI_MODEL_FILE),
  path.join(currentDirname, 'manga-ai', MANGA_AI_MODEL_FILE),
  path.join(currentDirname, 'public', 'models', MANGA_AI_MODEL_FILE),
]));
const MANGA_AI_MODEL_URL = 'https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/resolve/main/qwen2.5-0.5b-instruct-q4_0.gguf';
const MANGA_AI_MODEL_SHA256 = '7671c0c304e6ce5a7fc577bcb12aba01e2c155cc2efd29b2213c95b18edaf6ed';
const MANGA_AI_MODEL_BYTES = 429 * 1024 * 1024;
let mangaAiDownload: Promise<void> | null = null;
let mangaAiDownloadState = { downloading: false, downloadedBytes: 0, totalBytes: MANGA_AI_MODEL_BYTES, error: '' };
let mangaAiRuntime: any = null;
let mangaAiModel: any = null;
let mangaAiModelLoad: Promise<any> | null = null;
let mangaAiChatBusy = false;
let mangaAiActiveChatController: AbortController | null = null;

const STT_MODELS_DIR = path.join(MODEL_DATA_DIR, '.stt-models');
const STT_MODEL_NAME = 'vosk-model-small-ru-0.22';
const STT_MODEL_FILE = `${STT_MODEL_NAME}.tar.gz`;
const STT_MODEL_PATH = path.join(STT_MODELS_DIR, STT_MODEL_FILE);
const STT_MODEL_CANDIDATES = Array.from(new Set([
  path.join(currentDirname, 'public', 'models', STT_MODEL_FILE),
  path.join(currentDirname, 'dist', 'models', STT_MODEL_FILE),
  STT_MODEL_PATH,
  path.join(currentDirname, '.stt-models', STT_MODEL_FILE),
]));
const STT_MODEL_URL = `https://alphacephei.com/vosk/models/${STT_MODEL_NAME}.zip`;
const STT_MODEL_BYTES = 46_236_750;
let sttDownload: Promise<void> | null = null;
let sttDownloadState = {
  downloading: false,
  extracting: false,
  downloadedBytes: 0,
  totalBytes: STT_MODEL_BYTES,
  error: '',
};

const MANGA_AI_TRAINING_ROOT = path.join(MANGA_AI_DIR, 'training');
const MANGA_AI_DATASET_ROOT = path.join(MANGA_AI_TRAINING_ROOT, 'dataset');
const MANGA_AI_MANIFEST_PATH = path.join(MANGA_AI_DATASET_ROOT, 'manifest.jsonl');
const MANGA_AI_TRAINING_OUTPUT = path.join(MANGA_AI_TRAINING_ROOT, 'output');
let mangaAiTrainingProcess: ReturnType<typeof spawn> | null = null;
let mangaAiTrainingState = { running: false, startedAt: null as number | null, finishedAt: null as number | null, exitCode: null as number | null, error: '', output: '' };
function appendMangaAiTrainingOutput(value: string): void {
  mangaAiTrainingState.output = (mangaAiTrainingState.output + value).slice(-12000);
}

function formatFsDownloadError(error: unknown, defaultText: string): string {
  const err = error as NodeJS.ErrnoException | undefined;
  const code = err?.code || '';
  const msg = error instanceof Error ? error.message : String(error);
  if (code === 'EDQUOT' || /quota/i.test(msg)) {
    return 'Превышена квота дискового пространства при сохранении модели. Освободите место на диске или задайте MANGAREADER_DATA_DIR.';
  }
  if (code === 'ENOSPC' || /no space/i.test(msg)) {
    return 'Недостаточно свободного места на диске для установки модели.';
  }
  if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') {
    return 'Нет прав на запись в папку моделей. Проверьте доступ к диску или переменную MANGAREADER_DATA_DIR.';
  }
  if (code === 'ENOENT') {
    return `Не удалось найти или создать папку для модели: ${msg}`;
  }
  return msg || defaultText;
}

async function resolveExistingFile(candidates: string[], minBytes: number): Promise<string | null> {
  for (const candidate of candidates) {
    try {
      const stat = await fsp.stat(candidate);
      if (stat.isFile() && stat.size >= minBytes) return candidate;
    } catch {
      // проверяем следующий путь
    }
  }
  return null;
}

async function resolveMangaAiModelPath(): Promise<string | null> {
  return resolveExistingFile(MANGA_AI_MODEL_CANDIDATES, 100 * 1024 * 1024);
}

async function resolveSttModelPath(): Promise<string | null> {
  return resolveExistingFile(STT_MODEL_CANDIDATES, 5 * 1024 * 1024);
}

async function downloadMangaAiModel(): Promise<void> {
  const targetDir = path.dirname(MANGA_AI_MODEL_PATH);
  const tmpPath = MANGA_AI_MODEL_PATH + '.part';
  mangaAiDownloadState = { downloading: true, downloadedBytes: 0, totalBytes: MANGA_AI_MODEL_BYTES, error: '' };
  try {
    await fsp.mkdir(targetDir, { recursive: true });
    if (typeof fsp.statfs === 'function') {
      try {
        const fsInfo = await fsp.statfs(targetDir);
        const freeBytes = Number(fsInfo.bavail) * Number(fsInfo.bsize);
        if (freeBytes > 0 && freeBytes < MANGA_AI_MODEL_BYTES + 128 * 1024 * 1024) {
          throw new Error(`Недостаточно места на диске для модели (нужно ≈560 МБ, свободно ${(freeBytes / 1048576).toFixed(0)} МБ).`);
        }
      } catch (statfsErr) {
        if (statfsErr instanceof Error && statfsErr.message.includes('Недостаточно места')) throw statfsErr;
      }
    }
    const response = await fetch(MANGA_AI_MODEL_URL, { redirect: 'follow' });
    if (!response.ok || !response.body) throw new Error(`Не удалось загрузить Manga AI (HTTP ${response.status}).`);
    const total = Number(response.headers.get('content-length')) || MANGA_AI_MODEL_BYTES;
    mangaAiDownloadState.totalBytes = total;
    const hash = createHash('sha256');
    const progress = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        hash.update(chunk);
        mangaAiDownloadState.downloadedBytes += chunk.length;
        callback(null, chunk);
      },
    });
    await pipeline(
      Readable.fromWeb(response.body as unknown as import('node:stream/web').ReadableStream),
      progress,
      fs.createWriteStream(tmpPath)
    );
    const actualHash = hash.digest('hex');
    if (actualHash !== MANGA_AI_MODEL_SHA256) {
      throw new Error('Контрольная сумма модели не совпала. Файл повреждён и не будет установлен.');
    }
    await fsp.rename(tmpPath, MANGA_AI_MODEL_PATH);
    mangaAiDownloadState.downloading = false;
  } catch (error) {
    await fsp.rm(tmpPath, { force: true }).catch(() => {});
    mangaAiDownloadState.downloading = false;
    mangaAiDownloadState.error = formatFsDownloadError(error, 'Не удалось загрузить локальную модель Manga AI.');
    throw error;
  }
}

async function convertZipToTarGz(zipPath: string, tarGzPath: string): Promise<void> {
  const python = process.env.MANGAREADER_PYTHON_PATH || (process.platform === 'win32' ? 'python' : 'python3');
  const script = [
    'import io, os, sys, tarfile, zipfile',
    'zip_path, tar_path = sys.argv[1], sys.argv[2]',
    'with zipfile.ZipFile(zip_path, "r") as zf, tarfile.open(tar_path, "w:gz") as tf:',
    '    for info in zf.infolist():',
    '        name = info.filename.replace("\\\\", "/").lstrip("/")',
    '        if not name or ".." in name.split("/"):',
    '            continue',
    '        ti = tarfile.TarInfo(name=name)',
    '        ti.mtime = 0',
    '        if info.is_dir():',
    '            ti.type = tarfile.DIRTYPE',
    '            ti.mode = 0o755',
    '            tf.addfile(ti)',
    '        else:',
    '            data = zf.read(info)',
    '            ti.size = len(data)',
    '            ti.mode = 0o644',
    '            tf.addfile(ti, io.BytesIO(data))',
  ].join('\n');

  await new Promise<void>((resolve, reject) => {
    const proc = spawn(python, ['-c', script, zipPath, tarGzPath], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    proc.stderr?.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-1500);
    });
    proc.on('error', (err) => reject(new Error(`Python не найден для распаковки модели речи: ${err.message}`)));
    proc.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`Ошибка подготовки архива модели речи (код ${code}): ${stderr || 'неизвестная ошибка'}`));
    });
  });
}

async function downloadSttModel(): Promise<void> {
  const targetDir = path.dirname(STT_MODEL_PATH);
  const tmpZip = path.join(targetDir, `${STT_MODEL_NAME}.zip.part`);
  const tmpTar = STT_MODEL_PATH + '.part';
  sttDownloadState = {
    downloading: true,
    extracting: false,
    downloadedBytes: 0,
    totalBytes: STT_MODEL_BYTES,
    error: '',
  };
  try {
    await fsp.mkdir(targetDir, { recursive: true });
    if (typeof fsp.statfs === 'function') {
      try {
        const fsInfo = await fsp.statfs(targetDir);
        const freeBytes = Number(fsInfo.bavail) * Number(fsInfo.bsize);
        if (freeBytes > 0 && freeBytes < STT_MODEL_BYTES * 3 + 32 * 1024 * 1024) {
          throw new Error(`Недостаточно места на диске для модели речи (нужно ≈180 МБ, свободно ${(freeBytes / 1048576).toFixed(0)} МБ).`);
        }
      } catch (statfsErr) {
        if (statfsErr instanceof Error && statfsErr.message.includes('Недостаточно места')) throw statfsErr;
      }
    }
    const response = await fetch(STT_MODEL_URL, { redirect: 'follow' });
    if (!response.ok || !response.body) {
      throw new Error(`Не удалось загрузить модель речи Vosk RU (HTTP ${response.status}).`);
    }
    const total = Number(response.headers.get('content-length')) || STT_MODEL_BYTES;
    sttDownloadState.totalBytes = total;
    const progress = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        sttDownloadState.downloadedBytes += chunk.length;
        callback(null, chunk);
      },
    });
    await pipeline(
      Readable.fromWeb(response.body as unknown as import('node:stream/web').ReadableStream),
      progress,
      fs.createWriteStream(tmpZip)
    );
    sttDownloadState.downloading = false;
    sttDownloadState.extracting = true;
    await convertZipToTarGz(tmpZip, tmpTar);
    await fsp.rename(tmpTar, STT_MODEL_PATH);
    await fsp.rm(tmpZip, { force: true }).catch(() => {});
    sttDownloadState.extracting = false;
  } catch (error) {
    await fsp.rm(tmpZip, { force: true }).catch(() => {});
    await fsp.rm(tmpTar, { force: true }).catch(() => {});
    sttDownloadState.downloading = false;
    sttDownloadState.extracting = false;
    sttDownloadState.error = formatFsDownloadError(error, 'Не удалось установить офлайн-модель речи Vosk RU.');
    throw error;
  }
}

async function getMangaAiModel(): Promise<any> {
  if (mangaAiModel) return mangaAiModel;
  if (!mangaAiModelLoad) {
    mangaAiModelLoad = (async () => {
      const resolvedPath = await resolveMangaAiModelPath();
      if (!resolvedPath) {
        throw new Error('Локальная модель ещё не установлена.');
      }
      const { getLlama, LlamaLogLevel } = await import('node-llama-cpp');
      mangaAiRuntime = await getLlama({ gpu: false, maxThreads: 2, skipDownload: true, logLevel: LlamaLogLevel.error });
      mangaAiModel = await mangaAiRuntime.loadModel({ modelPath: resolvedPath });
      return mangaAiModel;
    })().finally(() => { mangaAiModelLoad = null; });
  }
  return mangaAiModelLoad;
}



async function ensureLocalModelFile(filePath: string): Promise<void> {
  try {
    const stat = await fsp.stat(filePath);
    if (stat.isFile() && stat.size > 100) return;
  } catch {
    // Download on demand below if missing on ephemeral disk.
  }

  const filename = path.basename(filePath);
  const remoteUrl = SILERO_MODEL_URLS[filename];
  if (!remoteUrl) {
    throw new Error(
      `Офлайн-файл озвучки отсутствует: ${filename}. Переустановите полную сборку MangaReader Studio.`
    );
  }

  let downloadTask = inFlightModelDownloads.get(filePath);
  if (!downloadTask) {
    downloadTask = (async () => {
      await fsp.mkdir(path.dirname(filePath), { recursive: true });
      const response = await fetch(remoteUrl, { redirect: 'follow' });
      if (!response.ok || !response.body) {
        throw new Error(`Не удалось загрузить файл ${filename} (HTTP ${response.status}).`);
      }
      const tmpPath = `${filePath}.tmp`;
      const out = fs.createWriteStream(tmpPath);
      const readable = Readable.fromWeb(
        response.body as unknown as import('node:stream/web').ReadableStream
      );
      await new Promise<void>((resolve, reject) => {
        readable.pipe(out);
        readable.on('error', reject);
        out.on('finish', resolve);
        out.on('error', reject);
      });
      await fsp.rename(tmpPath, filePath);
    })().finally(() => {
      inFlightModelDownloads.delete(filePath);
    });
    inFlightModelDownloads.set(filePath, downloadTask);
  }

  await downloadTask;
}

function isPrivateOrBlockedHost(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (
    lower === 'localhost' || lower === '0.0.0.0' ||
    lower.endsWith('.local') || lower.endsWith('.internal')
  ) return true;

  if (lower.startsWith('::ffff:')) {
    const mapped = lower.slice(7);
    if (net.isIP(mapped) === 4) return isPrivateOrBlockedHost(mapped);
    return true;
  }

  const ipType = net.isIP(lower);
  if (ipType === 4) {
    const p = lower.split('.').map(Number);
    if (
      p[0] === 0 || p[0] === 10 || p[0] === 127 || p[0] >= 224 ||
      (p[0] === 169 && p[1] === 254) ||
      (p[0] === 172 && p[1] >= 16 && p[1] <= 31) ||
      (p[0] === 192 && (p[1] === 168 || (p[1] === 0 && (p[2] === 0 || p[2] === 2)))) ||
      (p[0] === 100 && p[1] >= 64 && p[1] <= 127) ||
      (p[0] === 198 && (p[1] === 18 || p[1] === 19 || p[1] === 51)) ||
      (p[0] === 203 && p[1] === 0 && p[2] === 113)
    ) return true;
  } else if (ipType === 6) {
    const firstGroup = Number.parseInt(lower.split(':')[0] || '0', 16);
    if (
      firstGroup < 0x2000 || firstGroup > 0x3fff ||
      lower.startsWith('2001:db8:') || lower.startsWith('2001:0:') ||
      lower.startsWith('2002:') || lower.startsWith('3fff:')
    ) return true;
  }
  return false;
}

function validateExternalUrl(rawUrl: string): URL {
  let normalized = rawUrl.trim();
  if (!/^https?:\/\//i.test(normalized)) {
    normalized = `https://${normalized}`;
  }
  const parsed = new URL(normalized);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Поддерживаются только http:// и https:// ссылки.');
  }
  if (isPrivateOrBlockedHost(parsed.hostname)) {
    throw new Error('Локальные и внутренние адреса сети заблокированы.');
  }
  return parsed;
}

function requestPinnedAddress(
  url: URL,
  address: { address: string; family: number },
  init: RequestInit
): Promise<Awaited<ReturnType<typeof fetch>>> {
  return new Promise((resolve, reject) => {
    const headers = Object.fromEntries(new Headers(init.headers).entries());
    headers['accept-encoding'] = 'identity';
    const pinnedLookup = ((
      _hostname: string,
      options: { all?: boolean } | number | undefined,
      callback: (...args: any[]) => void
    ) => {
      if (typeof options === 'object' && options?.all) {
        callback(null, [{ address: address.address, family: address.family }]);
      } else {
        callback(null, address.address, address.family);
      }
    }) as never;
    const client = url.protocol === 'https:' ? https : http;
    const request = client.request(url, {
      method: 'GET',
      headers,
      lookup: pinnedLookup,
      signal: init.signal ?? undefined,
    }, (incoming) => {
      const responseHeaders = new Headers();
      for (const [name, value] of Object.entries(incoming.headers)) {
        if (Array.isArray(value)) value.forEach((item) => responseHeaders.append(name, item));
        else if (typeof value === 'string') responseHeaders.set(name, value);
      }
      const status = incoming.statusCode || 502;
      const body = [204, 205, 304].includes(status)
        ? null
        : Readable.toWeb(incoming) as ReadableStream;
      if (body === null) incoming.resume();
      const response = new globalThis.Response(body, {
        status,
        statusText: incoming.statusMessage,
        headers: responseHeaders,
      });
      Object.defineProperty(response, 'url', { value: url.href });
      resolve(response);
    });
    request.once('error', reject);
    request.end();
  });
}

async function fetchExternalUrl(rawUrl: string, init: RequestInit = {}): Promise<Awaited<ReturnType<typeof fetch>>> {
  let current = validateExternalUrl(rawUrl);
  for (let redirects = 0; redirects <= 5; redirects += 1) {
    const hostname = current.hostname.replace(/^\[|\]$/g, '');
    const addresses = net.isIP(hostname)
      ? [{ address: hostname, family: net.isIP(hostname) }]
      : await dns.lookup(hostname, { all: true, verbatim: true });
    if (!addresses.length || addresses.some(({ address }) => isPrivateOrBlockedHost(address))) {
      throw new Error('Адрес разрешается в локальную или зарезервированную сеть и заблокирован.');
    }

    let response: Awaited<ReturnType<typeof fetch>> | null = null;
    let connectionError: unknown = null;
    for (const address of addresses) {
      try {
        response = await requestPinnedAddress(current, address, init);
        break;
      } catch (error) {
        connectionError = error;
        if (init.signal?.aborted) throw error;
      }
    }
    if (!response) throw connectionError ?? new Error('Не удалось подключиться к внешнему адресу.');
    if (![301, 302, 303, 307, 308].includes(response.status)) return response;
    const location = response.headers.get('location');
    if (!location) return response;
    await response.body?.cancel().catch(() => undefined);
    if (redirects === 5) throw new Error('Слишком много перенаправлений при загрузке внешней страницы.');
    current = validateExternalUrl(new URL(location, current).href);
  }
  throw new Error('Не удалось безопасно загрузить внешний адрес.');
}

function toProxiedAssetUrl(
  rawUrl: string,
  baseUrl: string,
  refererUrl?: string
): string | null {
  if (!rawUrl || rawUrl.startsWith('data:') || rawUrl.startsWith('blob:') || rawUrl.startsWith('#')) {
    return null;
  }
  try {
    const abs = new URL(rawUrl, baseUrl);
    if (abs.protocol !== 'http:' && abs.protocol !== 'https:') return null;
    if (isPrivateOrBlockedHost(abs.hostname)) return null;
    const refPart = refererUrl ? `&ref=${encodeURIComponent(refererUrl)}` : '';
    return `/api/browser/asset?url=${encodeURIComponent(abs.href)}${refPart}`;
  } catch {
    return null;
  }
}

function escapeHtmlText(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function extractImagesFromHtmlScripts(
  $: cheerio.CheerioAPI,
  finalUrl: string,
  seenImages: Set<string>,
  images: { url: string; proxiedUrl: string; alt: string }[]
): void {
  const urlRx = /(?:https?:)?\/\/[^"'\s<>\\)]+\.(?:jpg|jpeg|png|webp|avif)(?:\?[^"'\s<>\\)]*)?/gi;
  $('script').each((_, el) => {
    const content = $(el).html() || '';
    if (!content || content.length > 800_000) return;
    const matches = content.match(urlRx);
    if (!matches) return;
    for (const rawMatch of matches) {
      let cleaned = rawMatch
        .replace(/\\u002F/gi, '/')
        .replace(/\\\//g, '/')
        .replace(/\\/g, '');
      if (cleaned.startsWith('//')) {
        cleaned = `https:${cleaned}`;
      }
      const lower = cleaned.toLowerCase();
      if (
        lower.includes('favicon') ||
        lower.includes('sprite') ||
        lower.includes('avatar') ||
        lower.includes('logo') ||
        lower.includes('icon')
      ) {
        continue;
      }
      const proxied = toProxiedAssetUrl(cleaned, finalUrl, finalUrl);
      if (!proxied || seenImages.has(cleaned)) continue;
      seenImages.add(cleaned);
      images.push({
        url: cleaned,
        proxiedUrl: proxied,
        alt: `Кадр ${images.length + 1}`,
      });
      if (images.length >= 120) break;
    }
  });
}

const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function resolveStaticDir(publicSubdir: string): string {
  const pubPath = path.join(currentDirname, 'public', publicSubdir);
  if (fs.existsSync(pubPath)) return pubPath;
  return path.join(currentDirname, 'dist', publicSubdir);
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '25mb' }));

  // Serve bundled Russian Tesseract data, worker/core assets, and ONNX Runtime WASM
  app.use(
    '/tessdata',
    express.static(resolveStaticDir('tessdata'), {
      maxAge: '30d',
    })
  );

  const tesseractWorkerDir = fs.existsSync(resolveStaticDir('tesseract'))
    ? resolveStaticDir('tesseract')
    : path.join(currentDirname, 'node_modules/tesseract.js/dist');
  app.use(
    '/tesseract',
    express.static(tesseractWorkerDir, {
      maxAge: '30d',
    })
  );

  const tesseractCoreDir = fs.existsSync(resolveStaticDir('tesseract-core'))
    ? resolveStaticDir('tesseract-core')
    : path.join(currentDirname, 'node_modules/tesseract.js-core');
  app.use(
    '/tesseract-core',
    express.static(tesseractCoreDir, {
      maxAge: '30d',
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('.wasm')) {
          res.setHeader('Content-Type', 'application/wasm');
        }
      },
    })
  );

  const ortStaticOptions = {
    maxAge: '30d',
    setHeaders: (res: Response, filePath: string) => {
      if (filePath.endsWith('.wasm')) {
        res.setHeader('Content-Type', 'application/wasm');
      } else if (filePath.endsWith('.js') || filePath.endsWith('.mjs')) {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      }
    },
  };
  if (fs.existsSync(resolveStaticDir('ort'))) {
    app.use('/ort', express.static(resolveStaticDir('ort'), ortStaticOptions));
  }
  app.use(
    '/ort',
    express.static(path.join(currentDirname, 'node_modules/onnxruntime-web/dist'), ortStaticOptions)
  );

  // Serve bundled offline models (e.g. Vosk RU .tar.gz) without auto Content-Encoding: gzip
  // so browser fetch() receives raw compressed bytes required by vosk-browser.
  app.use(
    '/models',
    express.static(resolveStaticDir('models'), {
      maxAge: '30d',
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('.tar.gz') || filePath.endsWith('.tgz')) {
          res.setHeader('Content-Type', 'application/gzip');
          res.removeHeader('Content-Encoding');
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        } else if (filePath.endsWith('.onnx')) {
          res.setHeader('Content-Type', 'application/octet-stream');
        }
      },
    })
  );

  // Serve sample comic images for built-in browser demo page
  const sampleAssetsDir = fs.existsSync(path.join(currentDirname, 'src/assets/images'))
    ? path.join(currentDirname, 'src/assets/images')
    : path.join(currentDirname, 'dist/src/assets/images');
  if (fs.existsSync(sampleAssetsDir)) {
    app.use(
      '/sample-assets',
      express.static(sampleAssetsDir, {
        maxAge: '7d',
      })
    );
  }
  const fallbackDemoAssets: Record<string, string> = {
    'manhwa_rooftop_scene_1797402192289.jpg': path.join(currentDirname, '1.jpg'),
    'manga_dojo_duel_1797402191461.jpg': path.join(currentDirname, '1.jpg'),
    'manhua_cloud_palace_1797402192893.jpg': path.join(currentDirname, '1.jpg'),
  };
  app.get('/sample-assets/:file', (req: Request, res: Response) => {
    const fileName = String(req.params.file || '');
    const mapped = fallbackDemoAssets[fileName];
    if (mapped && fs.existsSync(mapped)) {
      res.setHeader('Content-Type', 'image/jpeg');
      res.setHeader('Cache-Control', 'public, max-age=604800');
      res.sendFile(mapped);
      return;
    }
    const rootFallback = path.join(currentDirname, '1.jpg');
    if (fs.existsSync(rootFallback)) {
      res.setHeader('Content-Type', 'image/jpeg');
      res.sendFile(rootFallback);
      return;
    }
    res.status(404).end();
  });

  // Legacy OCR corrections are read-only migration input; active user data lives in the unified Manga AI store.
  const correctionsFilePath = path.join(MODEL_DATA_DIR, 'ocr-corrections.json');
  const bundledCorrectionsFilePath = path.join(resolveStaticDir('tessdata'), '..', 'ocr-corrections.json');
  app.get('/api/corrections', async (_req: Request, res: Response) => {
    try {
      let raw: string;
      try { raw = await fsp.readFile(correctionsFilePath, 'utf-8'); }
      catch { raw = await fsp.readFile(bundledCorrectionsFilePath, 'utf-8'); }
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.send(raw);
    } catch {
      res.json({ version: 2, updatedAt: Date.now(), textRules: [], missedBubbles: [], frameTemplates: [], ignoredRegions: [], pageSnapshots: {} });
    }
  });

  app.post('/api/corrections', (_req: Request, res: Response) => {
    res.status(410).json({
      error: 'Отдельное хранилище OCR-коррекций отключено. Сохраняйте и переносите данные через общий Manga-AI-annotations.json.',
    });
  });

  // Legacy read-only custom dictionary source, used only during one-time migration to unified IndexedDB.
  const customDictFilePath = path.join(MODEL_DATA_DIR, 'custom-dictionary.txt');
  const bundledCustomDictFilePath = path.join(resolveStaticDir('tessdata'), '..', 'custom-dictionary.txt');
  app.get('/api/dictionary', async (_req: Request, res: Response) => {
    try {
      let raw: string;
      try { raw = await fsp.readFile(customDictFilePath, 'utf-8'); }
      catch { raw = await fsp.readFile(bundledCustomDictFilePath, 'utf-8'); }
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      res.send(raw);
    } catch {
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.send('');
    }
  });

  app.post('/api/dictionary', (_req: Request, res: Response) => {
    res.status(410).json({
      error: 'Отдельное серверное хранилище словаря отключено. Используйте общий пакет Manga-AI-annotations.json.',
    });
  });

  // Persistent dual Male/Female Russian voice rule catalogs (public/gender-rules.json)
  const genderRulesFilePath = path.join(MODEL_DATA_DIR, 'gender-rules.json');
  const bundledGenderRulesFilePath = path.join(resolveStaticDir('tessdata'), '..', 'gender-rules.json');
  app.get('/api/gender-rules', async (_req: Request, res: Response) => {
    try {
      let raw: string;
      try { raw = await fsp.readFile(genderRulesFilePath, 'utf-8'); }
      catch { raw = await fsp.readFile(bundledGenderRulesFilePath, 'utf-8'); }
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      res.send(raw);
    } catch {
      res.status(404).json({ error: 'Not created yet' });
    }
  });

  app.post('/api/gender-rules', async (req: Request, res: Response) => {
    try {
      const body = req.body as Record<string, unknown> | null;
      if (!body || typeof body !== 'object') {
        res.status(400).json({ error: 'Invalid JSON payload' });
        return;
      }
      const safe = {
        format: 'mangareader-gender-rules',
        version: 1,
        updatedAt: Date.now(),
        male: body.male && typeof body.male === 'object' ? body.male : {},
        female: body.female && typeof body.female === 'object' ? body.female : {},
      };
      const tmpPath = `${genderRulesFilePath}.tmp`;
      await fsp.mkdir(path.dirname(genderRulesFilePath), { recursive: true });
      await fsp.writeFile(tmpPath, JSON.stringify(safe, null, 2), 'utf-8');
      await fsp.rename(tmpPath, genderRulesFilePath);
      res.json({ ok: true, updatedAt: safe.updatedAt });
    } catch (err: unknown) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to save gender rules',
      });
    }
  });


  // Manga AI: explicit local model installation, status and offline chat.
  app.get('/api/manga-ai/status', async (_req: Request, res: Response) => {
    const existingPath = await resolveMangaAiModelPath();
    res.json({
      installed: Boolean(existingPath),
      loading: Boolean(mangaAiModelLoad),
      loaded: Boolean(mangaAiModel),
      downloading: mangaAiDownloadState.downloading,
      downloadedBytes: mangaAiDownloadState.downloadedBytes,
      totalBytes: mangaAiDownloadState.totalBytes,
      error: mangaAiDownloadState.error || undefined,
      model: 'Qwen2.5-0.5B-Instruct-Q4_0',
    });
  });

  app.post('/api/manga-ai/install', async (_req: Request, res: Response) => {
    if (mangaAiDownloadState.downloading) {
      res.json({ ok: true, message: 'Загрузка модели уже выполняется.' });
      return;
    }
    const existingPath = await resolveMangaAiModelPath();
    if (existingPath) {
      mangaAiDownloadState.error = '';
      res.json({ ok: true, message: 'Локальная модель уже установлена.' });
      return;
    }
    if (!mangaAiDownload) {
      mangaAiDownload = downloadMangaAiModel().finally(() => { mangaAiDownload = null; });
    }
    void mangaAiDownload.catch(() => {});
    res.status(202).json({ ok: true, message: 'Начата загрузка модели. Она выполняется только по вашему нажатию.' });
  });

  // Manga AI: offline Russian speech-to-text model (Vosk small RU)
  app.get('/api/manga-ai/stt/status', async (_req: Request, res: Response) => {
    const existingPath = await resolveSttModelPath();
    res.json({
      installed: Boolean(existingPath),
      downloading: sttDownloadState.downloading,
      extracting: sttDownloadState.extracting,
      downloadedBytes: sttDownloadState.downloadedBytes,
      totalBytes: sttDownloadState.totalBytes,
      error: sttDownloadState.error || undefined,
      model: STT_MODEL_NAME,
    });
  });

  app.post('/api/manga-ai/stt/install', async (_req: Request, res: Response) => {
    if (sttDownloadState.downloading || sttDownloadState.extracting) {
      res.json({ ok: true, message: 'Подготовка офлайн-модели речи уже выполняется.' });
      return;
    }
    const existingPath = await resolveSttModelPath();
    if (existingPath) {
      sttDownloadState.error = '';
      res.json({ ok: true, message: 'Офлайн-модель речи уже установлена.' });
      return;
    }
    if (!sttDownload) {
      sttDownload = downloadSttModel().finally(() => { sttDownload = null; });
    }
    void sttDownload.catch(() => {});
    res.status(202).json({ ok: true, message: 'Начата загрузка офлайн-модели речи (≈44 МБ).' });
  });

  app.get('/api/manga-ai/stt/model', async (_req: Request, res: Response) => {
    const existingPath = await resolveSttModelPath();
    if (!existingPath) {
      res.status(404).json({ error: 'Офлайн-модель речи не установлена.' });
      return;
    }
    try {
      const stat = await fsp.stat(existingPath);
      res.setHeader('Content-Type', 'application/gzip');
      res.removeHeader('Content-Encoding');
      res.setHeader('Content-Length', String(stat.size));
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      fs.createReadStream(existingPath).pipe(res);
    } catch (error) {
      res.status(500).json({ error: formatFsDownloadError(error, 'Не удалось прочитать модель речи.') });
    }
  });

  app.post('/api/manga-ai/unload', async (_req: Request, res: Response) => {
    if (mangaAiChatBusy || mangaAiModelLoad) {
      res.status(409).json({ error: 'Нельзя освободить память, пока Manga AI выполняет запрос.' });
      return;
    }
    try {
      if (mangaAiModel) await mangaAiModel.dispose();
      if (mangaAiRuntime) await mangaAiRuntime.dispose();
      mangaAiModel = null;
      mangaAiRuntime = null;
      res.json({ ok: true });
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : 'Не удалось освободить память модели.' });
    }
  });

  app.post('/api/manga-ai/chat/stop', (_req: Request, res: Response) => {
    const wasActive = Boolean(mangaAiActiveChatController);
    if (mangaAiActiveChatController) {
      mangaAiActiveChatController.abort();
    }
    res.json({ ok: true, stopped: wasActive });
  });

  app.post('/api/manga-ai/chat', async (req: Request, res: Response) => {
    const body = req.body as {
      message?: unknown;
      history?: Array<{ role?: unknown; text?: unknown }>;
      memory?: unknown[];
      structuredMemory?: {
        characters?: Array<{ id: string; name: string; aliases?: string[]; description?: string; confirmed?: boolean }>;
        dialogues?: Array<{ id: string; text: string; pageTitle?: string; speakerId?: string | null; confirmed?: boolean }>;
        confirmedExamples?: Array<{ id: string; sampleId: string; pageId: string; status: string; createdAt: number }>;
      };
      ocrCorrections?: { textRules?: unknown[]; frameTemplates?: unknown[]; missedBubbles?: unknown[]; ignoredRegions?: unknown[] };
      agentSettings?: { temperature?: unknown; maxTokens?: unknown; maxToolCalls?: unknown; memoryItems?: unknown };
      context?: {
        series?: {
          id?: string; title?: string; direction?: string; pageCount?: number;
          pages?: Array<{ id?: string; index?: number; title?: string; caption?: string; bubbles?: Array<{ speaker?: string; text?: string }> }>;
        } | null;
        currentPage?: { id?: string; index?: number; title?: string; caption?: string; bubbles?: Array<{ speaker?: string; text?: string }> } | null;
        readerSnapshot?: { seriesId?: string; seriesTitle?: string; pageId?: string; pageTitle?: string; blocks?: Array<{ id?: number; text?: string; frameKind?: string; confidence?: number; bbox?: { x0: number; y0: number; x1: number; y1: number } }> } | null;
        settings?: Record<string, unknown>;
      };
    };
    const message = typeof body?.message === 'string' ? body.message.trim().slice(0, 2000) : '';
    if (!message) {
      res.status(400).json({ error: 'Введите сообщение.' });
      return;
    }
    if (mangaAiChatBusy) {
      res.status(409).json({ error: 'Manga AI уже формирует ответ. Дождитесь завершения или нажмите «Остановить».' });
      return;
    }
    const abortController = new AbortController();
    const isAborted = () => abortController.signal.aborted;
    const onResponseClose = () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    };
    res.on('close', onResponseClose);
    try {
      const resolvedPath = await resolveMangaAiModelPath();
      if (!resolvedPath) {
        res.status(409).json({ error: 'Локальная модель ещё не установлена. Откройте Manga AI и нажмите «Установить модель».' });
        return;
      }
      mangaAiChatBusy = true;
      mangaAiActiveChatController = abortController;
      const model = await getMangaAiModel();
      if (isAborted()) {
        if (!res.writableEnded) res.status(200).json({ aborted: true });
        return;
      }
      const context = await model.createContext({ contextSize: 2048, batchSize: 128, threads: 2 });
      try {
        const { LlamaChatSession } = await import('node-llama-cpp');
        const agentSettings = body.agentSettings || {};
        const temperature = typeof agentSettings.temperature === 'number' ? Math.max(0.05, Math.min(0.8, agentSettings.temperature)) : 0.15;
        const maxTokens = typeof agentSettings.maxTokens === 'number' ? Math.round(Math.max(120, Math.min(400, agentSettings.maxTokens))) : 300;
        const maxToolCalls = typeof agentSettings.maxToolCalls === 'number' ? Math.round(Math.max(1, Math.min(5, agentSettings.maxToolCalls))) : 3;
        const memoryItems = typeof agentSettings.memoryItems === 'number' ? Math.round(Math.max(4, Math.min(20, agentSettings.memoryItems))) : 12;
        const memory = Array.isArray(body.memory)
          ? body.memory.filter((item): item is string => typeof item === 'string').slice(-memoryItems).map((item) => item.slice(0, 240))
          : [];
        const history = Array.isArray(body.history)
          ? body.history.slice(-4).filter((item) =>
              item && (item.role === 'user' || item.role === 'assistant') && typeof item.text === 'string'
            ).map((item) => `${item.role === 'user' ? 'Пользователь' : 'Manga AI'}: ${String(item.text).slice(0, 700)}`).join('\n')
          : '';
        const safeContext = (body.context && typeof body.context === 'object' ? body.context : {}) as MangaAiAgentContext;
        let pendingAction: MangaAiPendingAction | null = null;
        const toolsUsed: string[] = [];
        const toolResults: Array<{ tool: string; result: unknown }> = [];
        const writeTools = new Set([
          'propose_character', 'propose_dialogue', 'propose_missed_bubble',
          'propose_run_ocr', 'propose_agent_settings', 'propose_navigate_page',
          'propose_memory_note', 'propose_text_correction',
        ]);
        const toolDescriptions: Record<string, string> = {
          get_current_page_context: 'Прочитать фактический контекст текущей страницы и её OCR-блоки.',
          get_current_settings: 'Прочитать текущие настройки приложения и OCR.',
          get_ocr_corrections: 'Прочитать сохранённые OCR-правила, шаблоны рамок, пропущенные облачка и игнорируемые области.',
          get_training_examples: 'Прочитать подтверждённые обучающие примеры.',
          get_visual_training_annotations: 'Прочитать подтверждённые визуальные области текущей страницы: облачка, контуры букв, лица и игнорируемые участки.',
          get_manga_overview: 'Получить обзор текущей манги и список страниц.',
          search_manga_pages: 'Найти страницы текущей манги по фразе или описанию.',
          search_ocr_text: 'Найти фразу в OCR-блоках текущей страницы.',
          get_user_memory: 'Прочитать сохранённые заметки пользователя.',
          get_character_memory: 'Прочитать подтверждённые карточки персонажей и реплики.',
          search_character_dialogues: 'Найти подтверждённые реплики по тексту и/или ID персонажа.',
          propose_character: 'Предложить создать карточку персонажа; требуется подтверждение.',
          propose_dialogue: 'Предложить сохранить реплику страницы; требуется подтверждение.',
          propose_missed_bubble: 'Предложить сохранить пропущенное облачко; требуется подтверждение.',
          propose_run_ocr: 'Предложить повторное OCR текущей страницы; требуется подтверждение.',
          propose_agent_settings: 'Предложить изменить настройки агента; требуется подтверждение.',
          propose_navigate_page: 'Предложить перейти на страницу; требуется подтверждение.',
          propose_memory_note: 'Предложить сохранить заметку в память; требуется подтверждение.',
          propose_text_correction: 'Предложить правило исправления OCR; требуется подтверждение.',
        };
        const noArgsSchema = { type: 'object', properties: {} };
        const toolArgsSchemas: Record<string, any> = {
          get_current_page_context: noArgsSchema,
          get_current_settings: noArgsSchema,
          get_ocr_corrections: noArgsSchema,
          get_training_examples: noArgsSchema,
          get_visual_training_annotations: noArgsSchema,
          get_manga_overview: noArgsSchema,
          search_manga_pages: { type: 'object', properties: { query: { type: 'string' } } },
          search_ocr_text: { type: 'object', properties: { query: { type: 'string' } } },
          get_user_memory: noArgsSchema,
          get_character_memory: noArgsSchema,
          search_character_dialogues: { type: 'object', properties: {
            query: { oneOf: [{ type: 'string' }, { type: 'null' }] },
            characterId: { oneOf: [{ type: 'string' }, { type: 'null' }] },
          } },
          propose_character: { type: 'object', properties: { name: { type: 'string' }, description: { type: 'string' } } },
          propose_dialogue: { type: 'object', properties: {
            text: { type: 'string' }, speakerId: { oneOf: [{ type: 'string' }, { type: 'null' }] },
          } },
          propose_missed_bubble: { type: 'object', properties: {
            text: { type: 'string' }, gender: { enum: ['female', 'male', 'neutral'] },
          } },
          propose_run_ocr: noArgsSchema,
          propose_agent_settings: { type: 'object', properties: {
            temperature: { oneOf: [{ type: 'number' }, { type: 'null' }] },
            maxTokens: { oneOf: [{ type: 'number' }, { type: 'null' }] },
            maxToolCalls: { oneOf: [{ type: 'number' }, { type: 'null' }] },
            memoryItems: { oneOf: [{ type: 'number' }, { type: 'null' }] },
          } },
          propose_navigate_page: { type: 'object', properties: { pageId: { type: 'string' } } },
          propose_memory_note: { type: 'object', properties: { text: { type: 'string' } } },
          propose_text_correction: { type: 'object', properties: { from: { type: 'string' }, to: { type: 'string' } } },
        };
        if (MANGA_AI_TOOL_NAMES.some((name) => !toolDescriptions[name] || !toolArgsSchemas[name])) {
          throw new Error('Не все инструменты Manga AI имеют описание и JSON-схему параметров.');
        }
        const toolDecisionGrammar = await mangaAiRuntime.createGrammarForJsonSchema({
          type: 'object',
          properties: { tool: { enum: [...MANGA_AI_TOOL_NAMES, 'none'] } },
        } as any);
        const roleRu = (r: unknown) =>
          r === 'neutral' ? 'Рассказчик' : r === 'male' ? 'Мужской' : r === 'female' ? 'Женский' : 'Авто М/Ж';
        const learnedRulesSummary = Array.isArray(body.ocrCorrections?.textRules)
          ? (body.ocrCorrections!.textRules as Array<{ from?: string; to?: string }>).slice(-12).map((r) => `«${String(r.from || '').slice(0, 40)}»→«${String(r.to || '').slice(0, 40)}»`).filter(Boolean)
          : [];
        const learnedTemplatesSummary = Array.isArray(body.ocrCorrections?.frameTemplates)
          ? (body.ocrCorrections!.frameTemplates as Array<{ label?: string; role?: string; shape?: string }>).slice(-10).map((t) => `${String(t.label || t.shape || 'окно').slice(0, 40)} [${roleRu(t.role)}]`)
          : [];
        const confirmedCharsSummary = Array.isArray(body.structuredMemory?.characters)
          ? body.structuredMemory!.characters.filter((c) => c.confirmed).slice(-12).map((c) => c.name.slice(0, 40))
          : [];
        const manualAnnCount = Array.isArray((safeContext as { visualAnnotations?: unknown[] }).visualAnnotations)
          ? (safeContext as { visualAnnotations?: unknown[] }).visualAnnotations!.length
          : 0;
        const learnedBlock = [
          learnedRulesSummary.length ? `Выученные исправления OCR (${body.ocrCorrections?.textRules?.length || learnedRulesSummary.length}): ${learnedRulesSummary.join('; ')}` : '',
          learnedTemplatesSummary.length ? `Выученные правила окон (${body.ocrCorrections?.frameTemplates?.length || learnedTemplatesSummary.length}): ${learnedTemplatesSummary.join('; ')}` : '',
          confirmedCharsSummary.length ? `Подтверждённые персонажи: ${confirmedCharsSummary.join(', ')}` : '',
          manualAnnCount > 0 ? `Сохранено ручных разметок областей: ${manualAnnCount}` : '',
        ].filter(Boolean).join('\n');
        const normalizedMsg = message.toLocaleLowerCase('ru').replace(/[.,!?…]+/g, ' ').replace(/\s+/g, ' ').trim();
        const isSimpleGreeting = /^(привет|приветик|здравствуй|здравствуйте|добрый день|добрый вечер|доброе утро|хай|ку|алло|как дела|что ты умеешь|кто ты|спасибо|благодарю|пока|до свидания|ок|окей|понял|понятно|хорошо|ладно|ясно)$/.test(normalizedMsg);

        const plannerSystemPrompt = [
          'Ты — внутренний планировщик инструментов Manga AI.',
          'Выбирай инструмент ТОЛЬКО если запрос требует фактических данных из программы, поиска по страницам, чтения правил или предложения действия.',
          'Для приветствий, общих вопросов и разговора всегда выбирай none.',
        ].join('\n');
        const plannerSession = new LlamaChatSession({
          contextSequence: context.getSequence(),
          systemPrompt: plannerSystemPrompt,
        });
        const plannerDescriptions = MANGA_AI_TOOL_NAMES.map((name) => `- ${name}: ${toolDescriptions[name]}`).join('\n');

        if (!isSimpleGreeting) {
          for (let callIndex = 0; callIndex < maxToolCalls; callIndex += 1) {
            if (isAborted()) break;
            const plannerPrompt = [
              'Внутренний шаг планирования. Выбери ровно один инструмент из списка или none.',
              'Не повторяй уже вызванный инструмент. Если данных уже достаточно или инструмент не нужен, выбери none.',
              'Доступные инструменты:\n' + plannerDescriptions,
              'Уже вызвано: ' + (toolsUsed.join(', ') || 'ничего'),
              history ? 'ПРЕДЫДУЩИЙ ДИАЛОГ:\n' + history : '',
              toolResults.length ? 'Результаты уже вызванных инструментов:\n' + toolResults.map((item) => item.tool + ': ' + JSON.stringify(item.result).slice(0, 2200)).join('\n') : '',
              'Запрос пользователя: ' + message,
              'Верни только JSON с ключом tool. Для отсутствия необходимости в инструменте используй none.',
            ].filter(Boolean).join('\n\n');
            const decisionText = await plannerSession.prompt(plannerPrompt, {
              grammar: toolDecisionGrammar,
              maxTokens: 48,
              temperature: 0,
              signal: abortController.signal,
              stopOnAbortSignal: false,
            });
            if (isAborted()) break;
            const decision = toolDecisionGrammar.parse(decisionText) as { tool?: string };
            const toolName = typeof decision?.tool === 'string' ? decision.tool : 'none';
            if (toolName === 'none') break;
            if (!MANGA_AI_TOOL_NAMES.includes(toolName as typeof MANGA_AI_TOOL_NAMES[number]) || toolsUsed.includes(toolName)) break;
            if (pendingAction && writeTools.has(toolName)) break;
            let args: Record<string, unknown> = {};
            if (Object.keys(toolArgsSchemas[toolName].properties || {}).length > 0) {
              const argsGrammar = await mangaAiRuntime.createGrammarForJsonSchema(toolArgsSchemas[toolName]);
              const argsPrompt = [
                'Сформируй параметры для выбранного инструмента ' + toolName + '.',
                'Назначение: ' + toolDescriptions[toolName],
                'Запрос пользователя: ' + message,
                toolResults.length ? 'Ранее полученные результаты:\n' + toolResults.map((item) => item.tool + ': ' + JSON.stringify(item.result).slice(0, 1800)).join('\n') : '',
                'Верни только JSON-объект параметров. Если значение необязательно, используй null.',
              ].filter(Boolean).join('\n\n');
              const argsText = await plannerSession.prompt(argsPrompt, {
                grammar: argsGrammar,
                maxTokens: 120,
                temperature: 0,
                signal: abortController.signal,
                stopOnAbortSignal: false,
              });
              if (isAborted()) break;
              const parsedArgs = argsGrammar.parse(argsText);
              args = parsedArgs && typeof parsedArgs === 'object' ? parsedArgs as Record<string, unknown> : {};
            }
            const execution = executeMangaAiAgentTool(toolName, args, safeContext, memory, body.structuredMemory, body.ocrCorrections);
            toolsUsed.push(toolName);
            toolResults.push({ tool: toolName, result: execution.result });
            if (execution.pendingAction) {
              pendingAction = execution.pendingAction;
              break;
            }
          }
        }
        await context.dispose();
        if (isAborted()) {
          if (!res.writableEnded) res.status(200).json({ aborted: true });
          return;
        }

        // Отдельная чистая сессия для живого ответа на русском (без JSON-истории планировщика в KV-кэше!)
        const answerContext = await model.createContext({ contextSize: 2048, batchSize: 128, threads: 2 });
        try {
          const answerSystemPrompt = [
            'Ты — Manga AI, дружелюбный локальный помощник внутри программы Manga-Озвучка. Всегда отвечай только живым понятным русским языком.',
            'Строго запрещено выводить JSON, фигурные скобки, служебные поля вроде {"tool":...} или технические теги.',
            'Опирайся только на фактические данные ниже. Если чего-то нет — так и скажи прямо, не выдумывай.',
            'Твои знания о правилах окон, исправлениях текста и ролях (Рассказчик / Мужской / Женский) обновляются сразу из базы правил и памяти ниже; веса самого файла GGUF не переписываются.',
            safeContext.series?.title ? `Открытая манга: «${safeContext.series.title}» (${safeContext.series.pageCount || 0} стр.).` : '',
            safeContext.currentPage?.title ? `Текущая страница: «${safeContext.currentPage.title}».` : '',
            learnedBlock ? 'ВЫУЧЕННЫЕ ПРАВИЛА ПОЛЬЗОВАТЕЛЯ (уже применяются):\n' + learnedBlock : '',
            memory.length ? 'ПАМЯТЬ ПОЛЬЗОВАТЕЛЯ:\n' + memory.map((item, index) => `${index + 1}. ${item}`).join('\n') : '',
          ].filter(Boolean).join('\n\n');
          const answerSession = new LlamaChatSession({
            contextSequence: answerContext.getSequence(),
            systemPrompt: answerSystemPrompt,
          });
          const finalPrompt = [
            history ? 'Предыдущий диалог:\n' + history : '',
            toolResults.length
              ? 'Данные из программы:\n' + toolResults.map((item) => item.tool + ': ' + JSON.stringify(item.result).slice(0, 2200)).join('\n')
              : '',
            pendingAction ? 'Предложено действие (ещё НЕ выполнено, ждёт подтверждения пользователя): ' + JSON.stringify(pendingAction) : '',
            'Сообщение пользователя: ' + message,
            'Ответь кратко и по-русски обычным текстом.',
          ].filter(Boolean).join('\n\n');
          let answer = String(await answerSession.prompt(finalPrompt, {
            maxTokens,
            temperature,
            signal: abortController.signal,
            stopOnAbortSignal: false,
          })).trim();
          if (isAborted()) {
            if (!res.writableEnded) res.status(200).json({ aborted: true });
            return;
          }
          // Защита от случайного JSON в ответе компактной модели 0.5B
          if (/^\s*\{\s*"tool"\s*:/.test(answer)) {
            if (isSimpleGreeting) {
              answer = 'Привет! Я Manga AI — твой локальный офлайн-помощник. Чем могу помочь с мангой, озвучкой или обучением правил?';
            } else if (toolResults.length > 0) {
              answer = `Я проверил данные (${toolsUsed.join(', ')}), но не смог красиво сформулировать ответ. Спроси чуть конкретнее — например: «какие правила окон сохранены?» или «какие исправления OCR есть?».`;
            } else {
              answer = 'Привет! Повтори, пожалуйста, вопрос чуть подробнее — я отвечу обычным текстом.';
            }
          }
          if (!res.writableEnded) {
            res.json({ answer: answer.slice(0, 6000), toolsUsed, pendingAction });
          }
        } finally {
          await answerContext.dispose().catch(() => {});
        }
      } catch (innerError) {
        await context.dispose().catch(() => {});
        throw innerError;
      }
    } catch (error) {
      if (isAborted() || (error instanceof Error && error.name === 'AbortError')) {
        if (!res.writableEnded) {
          res.status(200).json({ aborted: true });
        }
        return;
      }
      if (!res.writableEnded) {
        const messageText = error instanceof Error ? error.message : 'Не удалось выполнить локальный запрос.';
        res.status(500).json({ error: messageText });
      }
    } finally {
      res.off('close', onResponseClose);
      if (mangaAiActiveChatController === abortController) {
        mangaAiActiveChatController = null;
      }
      mangaAiChatBusy = false;
    }
  });

  app.post('/api/manga-ai/semantic-check', async (req: Request, res: Response) => {
    const body = req.body as {
      blocks?: Array<{ id?: unknown; text?: unknown; frameKind?: unknown; gender?: unknown }>;
    };
    const rawBlocks = Array.isArray(body?.blocks) ? body.blocks.slice(0, 15) : [];
    const blocks = rawBlocks
      .filter((b) => b && typeof b.id === 'number' && typeof b.text === 'string' && b.text.trim().length > 0)
      .map((b) => ({
        id: b.id as number,
        text: (b.text as string).replace(/\s+/g, ' ').trim().slice(0, 260),
        frameKind: typeof b.frameKind === 'string' ? b.frameKind.slice(0, 32) : 'speech',
        gender: typeof b.gender === 'string' ? b.gender.slice(0, 16) : 'male',
      }));
    if (blocks.length === 0) {
      res.json({ ok: true, suggestions: [] });
      return;
    }
    if (mangaAiChatBusy) {
      res.status(409).json({ error: 'Локальный ИИ сейчас занят другим запросом.' });
      return;
    }
    const existingPath = await resolveMangaAiModelPath();
    if (!existingPath) {
      res.status(409).json({
        modelMissing: true,
        error: 'Локальная ИИ-модель не установлена.',
      });
      return;
    }

    const abortController = new AbortController();
    const onClose = () => {
      if (!res.writableEnded) abortController.abort();
    };
    res.on('close', onClose);
    mangaAiChatBusy = true;
    mangaAiActiveChatController = abortController;
    try {
      const model = await getMangaAiModel();
      if (abortController.signal.aborted) {
        if (!res.writableEnded) res.status(200).json({ ok: false, aborted: true, suggestions: [] });
        return;
      }
      const context = await model.createContext({ contextSize: 2048, batchSize: 128, threads: 2 });
      try {
        const { LlamaChatSession } = await import('node-llama-cpp');
        const session = new LlamaChatSession({
          contextSequence: context.getSequence(),
          systemPrompt: [
            'Ты корректор русских реплик манги/манхвы перед озвучкой.',
            'Проверь список реплик по смыслу предложения и верни ТОЛЬКО JSON-массив без пояснений:',
            '[{"id":number,"suggestedText":string,"issues":["typo"|"truncated"|"sfx_or_noise"|"watermark"|"repetition"|"role_mismatch"],"skipRecommended":boolean,"suggestedRole":"character"|"narrator"|"system"|null,"reason":string}]',
            'Включай в массив ТОЛЬКО реплики с реальной проблемой (опечатка OCR, оборванная фраза, звук/шум/SFX, водяной знак, неверная роль озвучки). Если реплика нормальная — не добавляй её.',
            'Не выдумывай сюжет, меняй минимум букв при исправлении OCR-ошибок.',
          ].join('\n'),
        });
        const promptLines = blocks.map((b) => `#${b.id} [${b.frameKind}|${b.gender}]: ${b.text}`).join('\n');
        const rawReply = await session.prompt(
          `Проверь реплики и верни только JSON-массив:\n${promptLines}`,
          {
            temperature: 0.1,
            maxTokens: 380,
            signal: abortController.signal,
          }
        );
        const startIdx = rawReply.indexOf('[');
        const endIdx = rawReply.lastIndexOf(']');
        let parsed: unknown[] = [];
        if (startIdx >= 0 && endIdx > startIdx) {
          try {
            const candidate = JSON.parse(rawReply.slice(startIdx, endIdx + 1));
            if (Array.isArray(candidate)) parsed = candidate;
          } catch {
            parsed = [];
          }
        }
        const allowedIds = new Set(blocks.map((b) => b.id));
        const suggestions = parsed
          .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
          .filter((item) => typeof item.id === 'number' && allowedIds.has(item.id))
          .map((item) => ({
            id: item.id as number,
            suggestedText: typeof item.suggestedText === 'string' ? item.suggestedText.trim().slice(0, 320) : '',
            issues: Array.isArray(item.issues) ? item.issues.filter((k) => typeof k === 'string') : [],
            skipRecommended: Boolean(item.skipRecommended),
            suggestedRole: typeof item.suggestedRole === 'string' ? item.suggestedRole : undefined,
            reason: typeof item.reason === 'string' ? item.reason.trim().slice(0, 180) : '',
          }));
        if (!res.writableEnded) {
          res.json({ ok: true, suggestions });
        }
      } finally {
        await context.dispose().catch(() => {});
      }
    } catch (error) {
      if (!res.writableEnded) {
        const message = error instanceof Error ? error.message : 'Ошибка смысловой проверки.';
        res.status(500).json({ error: message });
      }
    } finally {
      res.off('close', onClose);
      if (mangaAiActiveChatController === abortController) {
        mangaAiActiveChatController = null;
      }
      mangaAiChatBusy = false;
    }
  });

  const VISUAL_MODELS_DIR = path.join(MANGA_AI_DIR, 'visual-models');
  const VISUAL_MODEL_FILE = path.join(VISUAL_MODELS_DIR, 'visual-model.onnx');
  const VISUAL_MODEL_META = path.join(VISUAL_MODELS_DIR, 'visual-model.meta.json');
  const BUNDLED_VISUAL_MODEL_PATHS = [
    path.join(currentDirname, 'public', 'models', 'visual-model.onnx'),
    path.join(currentDirname, 'dist', 'models', 'visual-model.onnx'),
  ];
  const VISUAL_SEG_CLASSES = [
    'background',
    'speech_bubble',
    'spiky_bubble',
    'narrator_panel',
    'system_panel',
    'free_text',
    'text_glyphs',
    'face',
    'ignore_region',
    'unknown',
  ];

  async function resolveVisualModel(): Promise<{
    available: boolean;
    source: 'imported' | 'bundled' | 'none';
    filePath: string | null;
    filename: string | null;
    sizeBytes: number;
    sizeMb: number;
    sha256: string | null;
    inputSize: number;
    updatedAt: number | null;
    originalName: string | null;
  }> {
    const readMeta = async () => {
      try {
        const raw = await fsp.readFile(VISUAL_MODEL_META, 'utf-8');
        return JSON.parse(raw) as {
          originalName?: string;
          sha256?: string;
          inputSize?: number;
          updatedAt?: number;
        };
      } catch {
        return {};
      }
    };
    try {
      const stat = await fsp.stat(VISUAL_MODEL_FILE);
      if (stat.isFile() && stat.size > 1024) {
        const meta = await readMeta();
        return {
          available: true,
          source: 'imported',
          filePath: VISUAL_MODEL_FILE,
          filename: 'visual-model.onnx',
          sizeBytes: stat.size,
          sizeMb: Number((stat.size / (1024 * 1024)).toFixed(2)),
          sha256: typeof meta.sha256 === 'string' ? meta.sha256 : null,
          inputSize:
            typeof meta.inputSize === 'number' && meta.inputSize >= 64 && meta.inputSize % 16 === 0
              ? meta.inputSize
              : 256,
          updatedAt: typeof meta.updatedAt === 'number' ? meta.updatedAt : stat.mtimeMs,
          originalName: typeof meta.originalName === 'string' ? meta.originalName : 'visual-model.onnx',
        };
      }
    } catch {
      /* not imported yet */
    }
    for (const candidate of BUNDLED_VISUAL_MODEL_PATHS) {
      try {
        const stat = await fsp.stat(candidate);
        if (stat.isFile() && stat.size > 1024) {
          return {
            available: true,
            source: 'bundled',
            filePath: candidate,
            filename: path.basename(candidate),
            sizeBytes: stat.size,
            sizeMb: Number((stat.size / (1024 * 1024)).toFixed(2)),
            sha256: null,
            inputSize: 256,
            updatedAt: stat.mtimeMs,
            originalName: path.basename(candidate),
          };
        }
      } catch {
        /* continue */
      }
    }
    return {
      available: false,
      source: 'none',
      filePath: null,
      filename: null,
      sizeBytes: 0,
      sizeMb: 0,
      sha256: null,
      inputSize: 256,
      updatedAt: null,
      originalName: null,
    };
  }

  app.get('/api/visual-model/status', async (_req: Request, res: Response) => {
    const info = await resolveVisualModel();
    res.json({
      available: info.available,
      source: info.source,
      filename: info.filename,
      originalName: info.originalName,
      sizeBytes: info.sizeBytes,
      sizeMb: info.sizeMb,
      sha256: info.sha256,
      inputSize: info.inputSize,
      updatedAt: info.updatedAt,
      classLabels: VISUAL_SEG_CLASSES,
    });
  });

  app.get('/api/visual-model/file', async (_req: Request, res: Response) => {
    const info = await resolveVisualModel();
    if (!info.available || !info.filePath) {
      res.status(404).json({ error: 'Локальная визуальная модель (.onnx) ещё не импортирована.' });
      return;
    }
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Length', String(info.sizeBytes));
    fs.createReadStream(info.filePath).pipe(res);
  });

  app.post(
    '/api/visual-model/import',
    express.raw({
      type: ['application/octet-stream', 'application/x-onnx'],
      limit: '80mb',
    }),
    async (req: Request, res: Response) => {
      try {
        const buffer = req.body;
        if (!Buffer.isBuffer(buffer) || buffer.length < 1024) {
          res.status(400).json({ error: 'Файл пустой или слишком мал для модели ONNX (минимум 1 КБ).' });
          return;
        }
        if (buffer.length > 80 * 1024 * 1024) {
          res.status(413).json({ error: 'Файл модели превышает допустимый лимит (80 МБ).' });
          return;
        }
        const rawName = typeof req.headers['x-model-filename'] === 'string'
          ? decodeURIComponent(req.headers['x-model-filename'])
          : 'visual-model.onnx';
        const safeName = path.basename(rawName).replace(/[^a-zA-Zа-яА-ЯёЁ0-9._-]/g, '_').slice(0, 120) || 'visual-model.onnx';
        if (!safeName.toLowerCase().endsWith('.onnx')) {
          res.status(400).json({ error: 'Поддерживаются только файлы с расширением .onnx.' });
          return;
        }
        const rawSize = Number(req.headers['x-model-input-size']);
        const inputSize =
          Number.isFinite(rawSize) && [128, 192, 256, 320, 384, 512].includes(Math.round(rawSize))
            ? Math.round(rawSize)
            : 256;

        // Basic protobuf wire sanity check (ONNX ModelProto starts with ir_version field 0x08)
        if (buffer[0] !== 0x08) {
          res.status(400).json({ error: 'Файл не похож на корректную ONNX-модель (ожидается заголовок protobuf ModelProto).' });
          return;
        }

        const sha256 = createHash('sha256').update(buffer).digest('hex');
        await fsp.mkdir(VISUAL_MODELS_DIR, { recursive: true });
        const tmpFile = `${VISUAL_MODEL_FILE}.tmp`;
        const tmpMeta = `${VISUAL_MODEL_META}.tmp`;
        const updatedAt = Date.now();
        await fsp.writeFile(tmpFile, buffer);
        await fsp.rename(tmpFile, VISUAL_MODEL_FILE);
        await fsp.writeFile(
          tmpMeta,
          JSON.stringify(
            {
              originalName: safeName,
              sha256,
              inputSize,
              sizeBytes: buffer.length,
              updatedAt,
            },
            null,
            2
          ),
          'utf-8'
        );
        await fsp.rename(tmpMeta, VISUAL_MODEL_META);

        res.json({
          ok: true,
          available: true,
          source: 'imported',
          filename: 'visual-model.onnx',
          originalName: safeName,
          sizeBytes: buffer.length,
          sizeMb: Number((buffer.length / (1024 * 1024)).toFixed(2)),
          sha256,
          inputSize,
          updatedAt,
        });
      } catch (err: unknown) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Не удалось сохранить файл модели ONNX.',
        });
      }
    }
  );

  app.delete('/api/visual-model', async (_req: Request, res: Response) => {
    try {
      await fsp.rm(VISUAL_MODEL_FILE, { force: true });
      await fsp.rm(VISUAL_MODEL_META, { force: true });
      const info = await resolveVisualModel();
      res.json({
        ok: true,
        available: info.available,
        source: info.source,
      });
    } catch (err: unknown) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Не удалось удалить файл модели.',
      });
    }
  });

  const runProcessCapture = (
    command: string,
    args: string[],
    timeoutMs = 180000
  ): Promise<{ code: number | null; stdout: string; stderr: string; spawnError?: string }> =>
    new Promise((resolve) => {
      let stdout = '';
      let stderr = '';
      let settled = false;
      const append = (cur: string, chunk: Buffer) => (cur + chunk.toString('utf8')).slice(-32000);
      let child: ReturnType<typeof spawn>;
      try {
        child = spawn(command, args, {
          cwd: currentDirname,
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe'],
        });
      } catch (err) {
        resolve({
          code: null,
          stdout: '',
          stderr: '',
          spawnError: err instanceof Error ? err.message : String(err),
        });
        return;
      }
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          try { child.kill(); } catch { /* ignore */ }
          resolve({ code: null, stdout, stderr, spawnError: `Превышено время ожидания (${Math.round(timeoutMs / 1000)} с).` });
        }
      }, timeoutMs);
      child.stdout?.on('data', (chunk: Buffer) => { stdout = append(stdout, chunk); });
      child.stderr?.on('data', (chunk: Buffer) => { stderr = append(stderr, chunk); });
      child.on('error', (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({ code: null, stdout, stderr, spawnError: err.message });
      });
      child.on('close', (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({ code, stdout, stderr });
      });
    });

  const readJsonIfExists = async (filePath: string): Promise<Record<string, unknown> | null> => {
    try {
      const raw = await fsp.readFile(filePath, 'utf-8');
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  };

  async function inspectDatasetSummary() {
    let manifestExists = false;
    let rowCount = 0;
    let confirmedCount = 0;
    let needsReviewCount = 0;
    let predictionsCount = 0;
    const pages = new Set<string>();
    const allGroups = new Set<string>();
    const confirmedGroups = new Set<string>();
    const classCounts: Record<string, number> = {};
    try {
      const stat = await fsp.stat(MANGA_AI_MANIFEST_PATH);
      if (stat.isFile()) {
        manifestExists = true;
        const content = await fsp.readFile(MANGA_AI_MANIFEST_PATH, 'utf-8');
        for (const rawLine of content.split(/\r?\n/)) {
          const line = rawLine.trim();
          if (!line || line.startsWith('#')) continue;
          let row: Record<string, unknown>;
          try {
            row = JSON.parse(line) as Record<string, unknown>;
          } catch {
            continue;
          }
          rowCount += 1;
          const pageId = typeof row.page_id === 'string' ? row.page_id : '';
          const splitGroup = typeof row.split_group === 'string' ? row.split_group.trim() : '';
          if (pageId) pages.add(pageId);
          if (splitGroup) allGroups.add(splitGroup);
          const region = row.region && typeof row.region === 'object' ? (row.region as Record<string, unknown>) : {};
          const kind = typeof region.kind === 'string' ? region.kind : 'unknown';
          classCounts[kind] = (classCounts[kind] || 0) + 1;
          const transcript = row.transcript && typeof row.transcript === 'object' ? (row.transcript as Record<string, unknown>) : {};
          const source = row.source && typeof row.source === 'object' ? (row.source as Record<string, unknown>) : {};
          const status = typeof transcript.status === 'string' ? transcript.status : '';
          const text = typeof transcript.text === 'string' ? transcript.text.trim() : '';
          const isUserConfirmed =
            status === 'confirmed' &&
            source.confirmed_by_user === true &&
            source.kind !== 'teacher_proposal' &&
            (Boolean(text) || kind === 'face' || kind === 'ignore_region');
          if (isUserConfirmed) {
            confirmedCount += 1;
            if (splitGroup) confirmedGroups.add(splitGroup);
          } else if (status === 'needs_review') {
            needsReviewCount += 1;
          } else if (status === 'prediction') {
            predictionsCount += 1;
          }
        }
      }
    } catch {
      manifestExists = false;
    }
    const splitGroupsList = [...confirmedGroups].sort();
    return {
      manifestExists,
      rowCount,
      confirmedCount,
      needsReviewCount,
      predictionsCount,
      pagesCount: pages.size,
      allSplitGroupsCount: allGroups.size,
      splitGroupCount: splitGroupsList.length,
      splitGroups: splitGroupsList.slice(0, 50),
      minimumSplitGroups: 3,
      classCounts,
      readyForTraining: confirmedCount > 0 && splitGroupsList.length >= 3,
    };
  }

  app.get('/api/manga-ai/training/status', async (_req: Request, res: Response) => {
    let checkpointExists = false, segCheckpointExists = false;
    const segCheckpointPath = path.join(MANGA_AI_TRAINING_OUTPUT, 'manga-ai-seg-checkpoint.pt');
    const sharedCheckpointPath = path.join(MANGA_AI_TRAINING_OUTPUT, 'manga-ai-checkpoint.pt');
    try { checkpointExists = (await fsp.stat(sharedCheckpointPath)).isFile(); } catch { /* no checkpoint */ }
    try { segCheckpointExists = (await fsp.stat(segCheckpointPath)).isFile(); } catch { /* no seg checkpoint */ }
    const [dataset, segReport, sharedReport, parityReport] = await Promise.all([
      inspectDatasetSummary(),
      readJsonIfExists(path.join(MANGA_AI_TRAINING_OUTPUT, 'segmentation-report.json')),
      readJsonIfExists(path.join(MANGA_AI_TRAINING_OUTPUT, 'training-report.json')),
      readJsonIfExists(path.join(VISUAL_MODELS_DIR, 'visual-model.parity.json')),
    ]);
    res.json({
      ...mangaAiTrainingState,
      manifestExists: dataset.manifestExists,
      dataset,
      checkpointExists,
      segCheckpointExists,
      segReport,
      sharedReport,
      parityReport,
      manifestPath: MANGA_AI_MANIFEST_PATH,
      checkpointPath: sharedCheckpointPath,
      segCheckpointPath,
    });
  });

  app.get('/api/manga-ai/training/colab-notebook', async (_req: Request, res: Response) => {
    const notebookPath = path.join(currentDirname, 'training', 'MangaSegNet_Colab.ipynb');
    try {
      const stat = await fsp.stat(notebookPath);
      if (!stat.isFile()) {
        res.status(404).json({ error: 'Блокнот Google Colab не найден.' });
        return;
      }
      res.setHeader('Content-Type', 'application/x-ipynb+json; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="MangaSegNet_Colab.ipynb"');
      res.setHeader('Cache-Control', 'no-store');
      fs.createReadStream(notebookPath).pipe(res);
    } catch {
      res.status(404).json({ error: 'Блокнот Google Colab не найден.' });
    }
  });

  app.post(
    '/api/manga-ai/training/import-pack',
    express.raw({ type: ['application/octet-stream'], limit: '150mb' }),
    async (req: Request, res: Response) => {
      if (mangaAiTrainingState.running) {
        res.status(409).json({ error: 'Нельзя импортировать датасет во время активного обучения.' });
        return;
      }
      const modeHeader = typeof req.headers['x-import-mode'] === 'string' ? req.headers['x-import-mode'].toLowerCase() : 'merge';
      const mergeMode = modeHeader !== 'replace';
      let rawText = '';
      if (Buffer.isBuffer(req.body)) {
        rawText = req.body.toString('utf-8');
      } else if (req.body && typeof req.body === 'object') {
        rawText = JSON.stringify(req.body);
      }
      if (!rawText.trim()) {
        res.status(400).json({ error: 'Передан пустой файл пакета разметки.' });
        return;
      }
      let parsed: Record<string, unknown>;
      try {
        const value = JSON.parse(rawText);
        if (!value || typeof value !== 'object' || Array.isArray(value)) {
          throw new Error('Ожидается JSON-объект.');
        }
        parsed = value as Record<string, unknown>;
      } catch (err) {
        res.status(400).json({
          error: 'Файл не является корректным JSON: ' + (err instanceof Error ? err.message : String(err)),
        });
        return;
      }
      if (!Array.isArray(parsed.images) || !Array.isArray(parsed.annotations)) {
        res.status(400).json({ error: 'Пакет разметки должен содержать массивы images[] и annotations[].' });
        return;
      }
      if (parsed.images.length === 0 || parsed.annotations.length === 0) {
        res.status(400).json({ error: 'В пакете разметки нет изображений или подтверждённых областей.' });
        return;
      }

      const python = process.env.MANGAREADER_PYTHON_PATH || (process.platform === 'win32' ? 'python' : 'python3');
      await fsp.mkdir(MANGA_AI_TRAINING_ROOT, { recursive: true });
      const tmpDir = await fsp.mkdtemp(path.join(MANGA_AI_TRAINING_ROOT, '.manga-ai-pack-'));
      const tmpPackPath = path.join(tmpDir, 'pack.json');
      const tmpManifestPath = path.join(tmpDir, 'imported.jsonl');
      const tmpImageRoot = path.join(tmpDir, 'dataset');
      try {
        await fsp.writeFile(tmpPackPath, rawText, 'utf-8');
        await fsp.mkdir(tmpImageRoot, { recursive: true });
        if (mergeMode) {
          try {
            await fsp.cp(MANGA_AI_DATASET_ROOT, tmpImageRoot, { recursive: true, force: true });
          } catch (copyError) {
            if ((copyError as NodeJS.ErrnoException).code !== 'ENOENT') throw copyError;
          }
        }
        const importRes = await runProcessCapture(
          python,
          [
            path.join(currentDirname, 'training', 'import_human_annotations.py'),
            '--input', tmpPackPath,
            '--output', tmpManifestPath,
            '--image-root', tmpImageRoot,
          ],
          180000
        );
        if (importRes.spawnError) {
          res.status(500).json({ error: `Не удалось запустить Python (${python}): ${importRes.spawnError}` });
          return;
        }
        if (importRes.code !== 0) {
          const combined = (importRes.stderr || importRes.stdout || '').trim();
          const missingPil = /No module named ['"]PIL['"]/i.test(combined);
          res.status(missingPil ? 500 : 400).json({
            error: missingPil
              ? 'Для строгой проверки изображений при импорте требуется Python-пакет Pillow (установите: pip install pillow).'
              : (combined || `Импортёр завершился с кодом ${importRes.code}.`).slice(0, 1200),
            details: combined.slice(-4000),
          });
          return;
        }

        let importerSummary: Record<string, unknown> | null = null;
        try {
          importerSummary = JSON.parse(importRes.stdout.trim()) as Record<string, unknown>;
        } catch {
          importerSummary = null;
        }

        // Merge with existing manifest rows by sample_id so separate manga packs accumulate split_groups
        const mergedRows = new Map<string, string>();
        if (mergeMode) {
          try {
            const existingRaw = await fsp.readFile(MANGA_AI_MANIFEST_PATH, 'utf-8');
            for (const line of existingRaw.split(/\r?\n/)) {
              const trimmed = line.trim();
              if (!trimmed || trimmed.startsWith('#')) continue;
              try {
                const parsedRow = JSON.parse(trimmed) as { sample_id?: unknown };
                if (typeof parsedRow.sample_id === 'string' && parsedRow.sample_id) {
                  mergedRows.set(parsedRow.sample_id, trimmed);
                }
              } catch {
                /* skip malformed old line */
              }
            }
          } catch {
            /* no existing manifest yet */
          }
        }
        const importedRaw = await fsp.readFile(tmpManifestPath, 'utf-8');
        let addedRows = 0;
        for (const line of importedRaw.split(/\r?\n/)) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          try {
            const parsedRow = JSON.parse(trimmed) as { sample_id?: unknown };
            if (typeof parsedRow.sample_id === 'string' && parsedRow.sample_id) {
              if (!mergedRows.has(parsedRow.sample_id)) addedRows += 1;
              mergedRows.set(parsedRow.sample_id, trimmed);
            }
          } catch {
            /* ignore */
          }
        }
        const stagedManifestPath = path.join(tmpImageRoot, 'manifest.jsonl');
        const tmpFinal = `${stagedManifestPath}.tmp`;
        await fsp.writeFile(tmpFinal, [...mergedRows.values()].join('\n') + '\n', 'utf-8');
        await fsp.rename(tmpFinal, stagedManifestPath);

        const valRes = await runProcessCapture(
          process.execPath,
          [
            path.join(currentDirname, 'scripts', 'validate-manga-ai-dataset.mjs'),
            stagedManifestPath,
            tmpImageRoot,
          ],
          60000
        );
        let validatorSummary: Record<string, unknown> | null = null;
        try {
          validatorSummary = JSON.parse(valRes.stdout.trim()) as Record<string, unknown>;
        } catch {
          validatorSummary = null;
        }
        if (valRes.code !== 0 && valRes.code !== 3) {
          res.status(400).json({
            error: 'Импорт выполнен, но проверка схемы датасета нашла ошибки.',
            importer: importerSummary,
            validatorExitCode: valRes.code,
            validatorError: (valRes.stderr || valRes.stdout).trim().slice(0, 2000),
          });
          return;
        }

        const backupDatasetRoot = `${MANGA_AI_DATASET_ROOT}.backup-${Date.now()}`;
        let hadPreviousDataset = false;
        try {
          await fsp.rename(MANGA_AI_DATASET_ROOT, backupDatasetRoot);
          hadPreviousDataset = true;
        } catch (renameError) {
          if ((renameError as NodeJS.ErrnoException).code !== 'ENOENT') throw renameError;
        }
        try {
          await fsp.rename(tmpImageRoot, MANGA_AI_DATASET_ROOT);
        } catch (commitError) {
          if (hadPreviousDataset) {
            try {
              await fsp.rename(backupDatasetRoot, MANGA_AI_DATASET_ROOT);
            } catch (rollbackError) {
              throw new Error(`Не удалось применить новый датасет или восстановить прежний. Резервная копия: ${backupDatasetRoot}. Причина отката: ${rollbackError instanceof Error ? rollbackError.message : String(rollbackError)}`);
            }
          }
          throw commitError;
        }

        let dataset: Awaited<ReturnType<typeof inspectDatasetSummary>>;
        try {
          dataset = await inspectDatasetSummary();
        } catch (summaryError) {
          await fsp.rm(MANGA_AI_DATASET_ROOT, { recursive: true, force: true }).catch(() => {});
          if (hadPreviousDataset) {
            try {
              await fsp.rename(backupDatasetRoot, MANGA_AI_DATASET_ROOT);
            } catch (rollbackError) {
              throw new Error(`Не удалось проверить новый датасет и восстановить прежний. Резервная копия: ${backupDatasetRoot}. Причина отката: ${rollbackError instanceof Error ? rollbackError.message : String(rollbackError)}`);
            }
          }
          throw summaryError;
        }
        if (hadPreviousDataset) await fsp.rm(backupDatasetRoot, { recursive: true, force: true }).catch(() => {});
        res.json({
          ok: true,
          mode: mergeMode ? 'merge' : 'replace',
          addedRows,
          totalRows: mergedRows.size,
          importer: importerSummary,
          validatorExitCode: valRes.code,
          validatorSummary,
          validatorWarning: valRes.code === 3 ? (valRes.stderr || '').trim() : '',
          dataset,
        });
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Ошибка импорта пакета разметки.',
        });
      } finally {
        await fsp.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
      }
    }
  );

  app.post('/api/manga-ai/training/export-onnx', async (req: Request, res: Response) => {
    if (mangaAiTrainingState.running) {
      res.status(409).json({ error: 'Дождитесь завершения обучения перед экспортом в ONNX.' });
      return;
    }
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const segCheckpointPath = path.join(MANGA_AI_TRAINING_OUTPUT, 'manga-ai-seg-checkpoint.pt');
    const sharedCheckpointPath = path.join(MANGA_AI_TRAINING_OUTPUT, 'manga-ai-checkpoint.pt');
    const hasSeg = await fsp.stat(segCheckpointPath).then((s) => s.isFile()).catch(() => false);
    const hasShared = await fsp.stat(sharedCheckpointPath).then((s) => s.isFile()).catch(() => false);

    let target: 'segmentation' | 'shared';
    if (body.target === 'shared') {
      target = 'shared';
    } else if (body.target === 'segmentation') {
      target = 'segmentation';
    } else {
      target = hasSeg ? 'segmentation' : hasShared ? 'shared' : 'segmentation';
    }

    const checkpointPath = target === 'segmentation' ? segCheckpointPath : sharedCheckpointPath;
    const exists = target === 'segmentation' ? hasSeg : hasShared;
    if (!exists) {
      res.status(400).json({
        error:
          target === 'segmentation'
            ? 'Чекпоинт сегментации (manga-ai-seg-checkpoint.pt) не найден. Сначала обучите модель.'
            : 'Чекпоинт shared-модели (manga-ai-checkpoint.pt) не найден. Сначала обучите модель.',
      });
      return;
    }

    const python = process.env.MANGAREADER_PYTHON_PATH || (process.platform === 'win32' ? 'python' : 'python3');
    const onnxOutputPath = path.join(
      MANGA_AI_TRAINING_OUTPUT,
      target === 'segmentation' ? 'manga-ai-seg-model.onnx' : 'manga-ai-model.onnx'
    );
    const exportRes = await runProcessCapture(
      python,
      [
        path.join(currentDirname, 'training', 'export_onnx_and_check_parity.py'),
        '--checkpoint', checkpointPath,
        '--output', onnxOutputPath,
      ],
      300000
    );
    if (exportRes.spawnError) {
      res.status(500).json({ error: `Не удалось запустить Python (${python}): ${exportRes.spawnError}` });
      return;
    }
    if (exportRes.code !== 0) {
      const combined = (exportRes.stderr || exportRes.stdout || '').trim();
      const missingDep = /No module named ['"](torch|onnx|onnxruntime)['"]/i.test(combined);
      res.status(500).json({
        error: missingDep
          ? 'Для экспорта и проверки parity нужны Python-пакеты torch, onnx и onnxruntime (pip install torch onnx onnxruntime).'
          : (combined || `Экспорт ONNX завершился с кодом ${exportRes.code}.`).slice(0, 1200),
        details: combined.slice(-4000),
      });
      return;
    }

    const parityPath = onnxOutputPath.replace(/\.onnx$/i, '.parity.json');
    const parity = await readJsonIfExists(parityPath);
    let installedToReader = false;

    if (target === 'segmentation') {
      try {
        const buffer = await fsp.readFile(onnxOutputPath);
        const sha256 = createHash('sha256').update(buffer).digest('hex');
        const rawInputSize = Number(parity?.image_size);
        const inputSize =
          Number.isFinite(rawInputSize) && rawInputSize >= 64 && rawInputSize % 16 === 0
            ? Math.round(rawInputSize)
            : 256;
        await fsp.mkdir(VISUAL_MODELS_DIR, { recursive: true });
        const tmpFile = `${VISUAL_MODEL_FILE}.tmp`;
        const tmpMeta = `${VISUAL_MODEL_META}.tmp`;
        await fsp.writeFile(tmpFile, buffer);
        await fsp.rename(tmpFile, VISUAL_MODEL_FILE);
        await fsp.writeFile(
          tmpMeta,
          JSON.stringify(
            {
              originalName: 'manga-ai-seg-model.onnx',
              sha256,
              inputSize,
              sizeBytes: buffer.length,
              updatedAt: Date.now(),
              source: 'exported',
            },
            null,
            2
          ),
          'utf-8'
        );
        await fsp.rename(tmpMeta, VISUAL_MODEL_META);
        if (parity) {
          await fsp.writeFile(
            path.join(VISUAL_MODELS_DIR, 'visual-model.parity.json'),
            JSON.stringify(parity, null, 2),
            'utf-8'
          );
        }
        installedToReader = true;
      } catch (err) {
        res.status(500).json({
          error: 'Экспорт ONNX прошёл, но не удалось скопировать модель в каталог читалки: ' + (err instanceof Error ? err.message : String(err)),
          onnxPath: onnxOutputPath,
          parity,
        });
        return;
      }
    }

    const visualModel = await resolveVisualModel();
    res.json({
      ok: true,
      target,
      onnxPath: onnxOutputPath,
      parityPath,
      parity,
      installedToReader,
      visualModel: {
        available: visualModel.available,
        source: visualModel.source,
        filename: visualModel.filename,
        originalName: visualModel.originalName,
        sizeMb: visualModel.sizeMb,
        inputSize: visualModel.inputSize,
        sha256: visualModel.sha256,
      },
    });
  });
  app.post('/api/manga-ai/training/start', async (req: Request, res: Response) => {
    if (mangaAiTrainingState.running) { res.status(409).json({ error: 'Обучение уже выполняется.' }); return; }
    let stat;
    try { stat = await fsp.stat(MANGA_AI_MANIFEST_PATH); } catch { /* checked below */ }
    if (!stat?.isFile() || !stat.size) { res.status(400).json({ error: 'Подтверждённый набор данных не найден. Сначала импортируйте annotation pack в training/dataset.' }); return; }
    const body = req.body && typeof req.body === 'object' ? req.body as Record<string, unknown> : {};
    const bounded = (key: string, fallback: number, min: number, max: number) => {
      const n = Number(body[key]); return Number.isFinite(n) ? Math.round(Math.max(min, Math.min(max, n))) : fallback;
    };
    const epochs = bounded('epochs', 10, 1, 100), batchSize = bounded('batchSize', 1, 1, 4);
    const imageSize = [128, 192, 256].includes(Number(body.imageSize)) ? Number(body.imageSize) : 128;
    const mode = body.mode === 'segmentation' ? 'segmentation' : 'shared';
    const augment = body.augment !== false;
    const python = process.env.MANGAREADER_PYTHON_PATH || (process.platform === 'win32' ? 'python' : 'python3');
    await fsp.mkdir(MANGA_AI_TRAINING_OUTPUT, { recursive: true });
    mangaAiTrainingState = { running: true, startedAt: Date.now(), finishedAt: null, exitCode: null, error: '', output: '' };
    const spawnArgs = [
      path.join(currentDirname, 'training', 'train_shared_model.py'),
      '--manifest', MANGA_AI_MANIFEST_PATH,
      '--root', MANGA_AI_DATASET_ROOT,
      '--output', MANGA_AI_TRAINING_OUTPUT,
      '--mode', mode,
      '--epochs', String(epochs),
      '--batch-size', String(batchSize),
      '--size', String(imageSize),
    ];
    if (augment) spawnArgs.push('--augment');
    try {
      const child = spawn(python, spawnArgs, { cwd: currentDirname, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      mangaAiTrainingProcess = child;
      child.stdout?.on('data', (chunk: Buffer) => appendMangaAiTrainingOutput(chunk.toString('utf8')));
      child.stderr?.on('data', (chunk: Buffer) => appendMangaAiTrainingOutput(chunk.toString('utf8')));
      child.on('error', error => { mangaAiTrainingState.running = false; mangaAiTrainingState.finishedAt = Date.now(); mangaAiTrainingState.error = error.message; appendMangaAiTrainingOutput('\n' + error.message); mangaAiTrainingProcess = null; });
      child.on('close', code => { mangaAiTrainingState.running = false; mangaAiTrainingState.finishedAt = Date.now(); mangaAiTrainingState.exitCode = code; if (code !== 0) mangaAiTrainingState.error = 'Процесс обучения завершился с ошибкой (код ' + code + ').'; appendMangaAiTrainingOutput('\nПроцесс обучения завершён. Код: ' + code + '\n'); mangaAiTrainingProcess = null; });
      res.status(202).json({ ok: true, mode, augment, epochs, batchSize, imageSize });
    } catch (error) {
      mangaAiTrainingState.running = false; mangaAiTrainingState.finishedAt = Date.now(); mangaAiTrainingState.error = error instanceof Error ? error.message : String(error); res.status(500).json({ error: mangaAiTrainingState.error });
    }
  });
  app.post('/api/manga-ai/training/stop', (_req: Request, res: Response) => {
    if (!mangaAiTrainingState.running || !mangaAiTrainingProcess) { res.status(409).json({ error: 'Сейчас обучение не выполняется.' }); return; }
    mangaAiTrainingProcess.kill(); res.json({ ok: true, message: 'Команда остановки отправлена.' });
  });

  // Model readiness endpoint showing pre-installed voices, OCR dictionaries & offline visual ONNX model
  app.get('/api/models/status', async (_req: Request, res: Response) => {
    const checkFile = async (dir: string, file: string, label: string, group: string) => {
      const fullPath = path.join(dir, file);
      try {
        const stat = await fsp.stat(fullPath);
        return {
          id: file,
          label,
          group,
          ready: stat.size > 100,
          sizeMb: Number((stat.size / (1024 * 1024)).toFixed(1)),
        };
      } catch {
        return {
          id: file,
          label,
          group,
          ready: false,
          sizeMb: 0,
        };
      }
    };

    const tessDir = resolveStaticDir('tessdata');
    const ortDir = resolveStaticDir('ort');
    const visualInfo = await resolveVisualModel();

    const items = await Promise.all([
      checkFile(SILERO_MODELS_DIR, 'acoustic_v5_ru.onnx', 'Silero v5 RU (акустическая сеть)', 'Озвучка (Silero)'),
      checkFile(SILERO_MODELS_DIR, 'vocoder_v5_ru.onnx', 'Silero v5 RU (вокодер 48 кГц)', 'Озвучка (Silero)'),
      checkFile(SILERO_MODELS_DIR, 'ngram_core.onnx', 'Silero ударения (ngram_core)', 'Озвучка (Silero)'),
      checkFile(SILERO_MODELS_DIR, 'ngrams.json', 'Silero словарь ударений', 'Озвучка (Silero)'),
      checkFile(SILERO_MODELS_DIR, 'exceptions.json', 'Silero исключения', 'Озвучка (Silero)'),
      checkFile(tessDir, 'rus.traineddata.gz', 'Tesseract OCR — Русский', 'Распознавание (OCR)'),
      checkFile(ortDir, 'ort.wasm.min.mjs', 'ONNX Runtime Web (офлайн WASM)', 'Визуальная модель (ONNX)'),
    ]);

    items.push({
      id: 'visual-model.onnx',
      label:
        visualInfo.source === 'imported'
          ? `Визуальная модель (${visualInfo.originalName || 'импортирована'})`
          : visualInfo.source === 'bundled'
            ? 'Визуальная модель (встроенная)'
            : 'Визуальная модель сегментации (.onnx)',
      group: 'Визуальная модель (ONNX)',
      ready: visualInfo.available,
      sizeMb: visualInfo.sizeMb,
    });

    res.json({ items });
  });

  // Silero model endpoints
  app.get('/api/silero-model/:file/meta', async (req: Request, res: Response) => {
    const filename = String(req.params.file || '');
    if (!ALLOWED_SILERO_FILES.has(filename)) {
      res.status(404).json({ error: 'Запрошенный файл Silero не найден.' });
      return;
    }
    const localFile = path.join(SILERO_MODELS_DIR, filename);
    try {
      await ensureLocalModelFile(localFile);
      const stat = await fsp.stat(localFile);
      res.json({
        filename,
        totalBytes: stat.size,
        chunkSize: MAX_CHUNK_BYTES,
        chunkCount: Math.ceil(stat.size / MAX_CHUNK_BYTES),
      });
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : 'Ошибка доступа к локальной модели Silero.';
      res.status(502).json({ error: message });
    }
  });

  app.get('/api/silero-model/:file', async (req: Request, res: Response) => {
    const filename = String(req.params.file || '');
    if (!ALLOWED_SILERO_FILES.has(filename)) {
      res.status(404).json({ error: 'Запрошенный файл Silero не найден.' });
      return;
    }
    const localFile = path.join(SILERO_MODELS_DIR, filename);
    const isJson = filename.endsWith('.json');
    try {
      await ensureLocalModelFile(localFile);
      const stat = await fsp.stat(localFile);
      if (isJson) {
        res.setHeader('Content-Length', String(stat.size));
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        fs.createReadStream(localFile).pipe(res);
        return;
      }

      const offsetParam = req.query.offset;
      const lengthParam = req.query.length;
      if (offsetParam !== undefined) {
        const start = Math.max(0, Number(offsetParam) || 0);
        if (start >= stat.size) {
          res.status(416).json({ error: 'Смещение выходит за пределы файла Silero.' });
          return;
        }
        const reqLen = Math.min(
          MAX_CHUNK_BYTES,
          Math.max(1, Number(lengthParam) || MAX_CHUNK_BYTES)
        );
        const end = Math.min(stat.size - 1, start + reqLen - 1);
        const chunkBytes = end - start + 1;
        res.setHeader('Content-Length', String(chunkBytes));
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('X-Total-Bytes', String(stat.size));
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        fs.createReadStream(localFile, { start, end }).pipe(res);
        return;
      }

      const rangeHeader = req.headers.range;
      if (rangeHeader) {
        const match = /bytes=(\d+)-(\d*)/.exec(rangeHeader);
        if (match) {
          const start = Number(match[1]);
          const requestedEnd = match[2] ? Number(match[2]) : start + MAX_CHUNK_BYTES - 1;
          const end = Math.min(stat.size - 1, start + MAX_CHUNK_BYTES - 1, requestedEnd);
          const chunkBytes = end - start + 1;
          res.status(206);
          res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`);
          res.setHeader('Accept-Ranges', 'bytes');
          res.setHeader('Content-Length', String(chunkBytes));
          res.setHeader('Content-Type', 'application/octet-stream');
          fs.createReadStream(localFile, { start, end }).pipe(res);
          return;
        }
      }

      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Content-Length', String(stat.size));
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      fs.createReadStream(localFile).pipe(res);
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : 'Ошибка доступа к локальной модели Silero.';
      res.status(502).json({ error: message });
    }
  });

  // Built-in interactive Demo Manga webpage for instant offline testing inside Browser Mode
  app.get('/api/browser/demo-manga', (_req: Request, res: Response) => {
    const html = `<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8" />
  <title>Веб-манхва — Демо-глава 14 (1.jpg)</title>
  <style>
    body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: #0B0F17; color: #F1F5F9; }
    .topbar { padding: 12px 20px; border-bottom: 1px solid #1E293B; display: flex; justify-content: space-between; align-items: center; gap: 12px; background: #111722; position: sticky; top: 0; z-index: 10; }
    .topbar h1 { margin: 0; font-size: 14px; font-weight: 600; color: #F8FAFC; }
    .topbar span { font-size: 11px; color: #94A3B8; }
    .reader-strip { max-width: 720px; margin: 16px auto; padding: 0 12px 48px; display: flex; flex-direction: column; gap: 16px; }
    .panel-card { background: #161E2E; border: 1px solid #243044; border-radius: 10px; overflow: hidden; }
    .panel-card img { display: block; width: 100%; height: auto; background: #fff; }
    .panel-caption { padding: 9px 14px; font-size: 11px; color: #94A3B8; border-top: 1px solid #243044; }
  </style>
</head>
<body>
  <div class="topbar">
    <h1>Демо-портал веб-манги · Глава 14</h1>
    <span>Нажмите на любую картинку или выделите область для захвата и озвучки</span>
  </div>
  <main class="reader-strip">
    <article class="panel-card">
      <div class="panel-caption">Веб-глава · Прокрутите ниже для чтения фреймов и распознавания диалогов</div>
      <img src="/sample-assets/manhwa_rooftop_scene_1797402192289.jpg" alt="Загруженная веб-манхва — Глава 14" />
    </article>
  </main>
  <script>
    (function() {
      var captureMode = false;
      var hovered = null;
      window.addEventListener('message', function(e) {
        if (!e.data || typeof e.data !== 'object') return;
        if (e.data.type === 'MANGAREADER_SET_PICKER') {
          captureMode = Boolean(e.data.enabled);
          document.body.style.cursor = captureMode ? 'crosshair' : '';
          if (!captureMode && hovered) { hovered.style.outline = ''; hovered = null; }
        } else if (e.data.type === 'MANGAREADER_HIT_TEST') {
          var rect = e.data.rect;
          var cx = rect.x + rect.w / 2;
          var cy = rect.y + rect.h / 2;
          var el = document.elementFromPoint(cx, cy);
          var img = el && (el.tagName === 'IMG' ? el : el.querySelector && el.querySelector('img'));
          if (!img) {
            var imgs = Array.from(document.querySelectorAll('img'));
            for (var i = 0; i < imgs.length; i++) {
              var b = imgs[i].getBoundingClientRect();
              if (b.right >= rect.x && b.left <= rect.x + rect.w && b.bottom >= rect.y && b.top <= rect.y + rect.h) {
                img = imgs[i];
                break;
              }
            }
          }
          if (img) {
            var ib = img.getBoundingClientRect();
            var nx = Math.max(0, (rect.x - ib.left) / Math.max(1, ib.width));
            var ny = Math.max(0, (rect.y - ib.top) / Math.max(1, ib.height));
            var nw = Math.min(1 - nx, rect.w / Math.max(1, ib.width));
            var nh = Math.min(1 - ny, rect.h / Math.max(1, ib.height));
            window.parent.postMessage({
              type: 'MANGAREADER_HIT_RESULT',
              requestId: e.data.requestId,
              src: img.currentSrc || img.src,
              alt: img.alt || 'Фрагмент манги',
              crop: { x: nx, y: ny, w: Math.max(0.05, nw), h: Math.max(0.05, nh) }
            }, '*');
          } else {
            window.parent.postMessage({ type: 'MANGAREADER_HIT_RESULT', requestId: e.data.requestId, src: null }, '*');
          }
        }
      });
      document.addEventListener('mouseover', function(e) {
        if (!captureMode) return;
        var t = e.target;
        if (t && t.tagName === 'IMG') {
          if (hovered && hovered !== t) hovered.style.outline = '';
          hovered = t;
          t.style.outline = '3px solid #2563EB';
        }
      });
      document.addEventListener('click', function(e) {
        if (!captureMode) return;
        var t = e.target;
        if (t && t.tagName === 'IMG') {
          e.preventDefault();
          e.stopPropagation();
          window.parent.postMessage({
            type: 'MANGAREADER_CAPTURE_IMAGE',
            src: t.currentSrc || t.src,
            alt: t.alt || 'Страница манги'
          }, '*');
        }
      }, true);
    })();
  </script>
</body>
</html>`;
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(html);
  });

  // Extract structured manga images & videos from any public webpage
  app.get('/api/browser/fetch', async (req: Request, res: Response) => {
    const rawUrl = String(req.query.url || '').trim();
    if (!rawUrl) {
      res.status(400).json({ error: 'Укажите URL страницы.' });
      return;
    }

    if (rawUrl === 'demo://manga' || rawUrl.endsWith('/api/browser/demo-manga')) {
      res.json({
        title: 'Демо-портал веб-манги · Глава 14',
        finalUrl: '/api/browser/demo-manga',
        images: [
          {
            url: '/sample-assets/manhwa_rooftop_scene_1797402192289.jpg',
            proxiedUrl: '/sample-assets/manhwa_rooftop_scene_1797402192289.jpg',
            alt: 'Пепел Сеула — Крыша Каннама',
          },
          {
            url: '/sample-assets/manga_dojo_duel_1797402191461.jpg',
            proxiedUrl: '/sample-assets/manga_dojo_duel_1797402191461.jpg',
            alt: 'Клинок пустого ветра — Поединок',
          },
          {
            url: '/sample-assets/manhua_cloud_palace_1797402192893.jpg',
            proxiedUrl: '/sample-assets/manhua_cloud_palace_1797402192893.jpg',
            alt: 'Хроники Нефритового Пика — Облачный дворец',
          },
        ],
        videos: [],
      });
      return;
    }

    let parsed: URL;
    try {
      parsed = validateExternalUrl(rawUrl);
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Некорректный URL.',
      });
      return;
    }

    try {
      const response = await fetchExternalUrl(parsed.href, {
        headers: {
          'User-Agent': BROWSER_USER_AGENT,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7',
        },
      });

      const finalUrl = response.url || parsed.href;
      const contentType = response.headers.get('content-type') || '';

      // Direct image URL
      if (contentType.startsWith('image/')) {
        const proxied = `/api/browser/asset?url=${encodeURIComponent(finalUrl)}`;
        res.json({
          title: path.basename(new URL(finalUrl).pathname) || 'Изображение манги',
          finalUrl,
          images: [{ url: finalUrl, proxiedUrl: proxied, alt: 'Изображение' }],
          videos: [],
        });
        return;
      }

      // Direct video URL
      if (contentType.startsWith('video/')) {
        const proxied = `/api/browser/asset?url=${encodeURIComponent(finalUrl)}`;
        res.json({
          title: path.basename(new URL(finalUrl).pathname) || 'Видео-манга',
          finalUrl,
          images: [],
          videos: [{ url: finalUrl, proxiedUrl: proxied }],
        });
        return;
      }

      if (!response.ok) {
        res.status(502).json({ error: `Сайт вернул статус HTTP ${response.status}` });
        return;
      }

      const html = await response.text();
      const $ = cheerio.load(html);
      const title = $('title').first().text().trim() || new URL(finalUrl).hostname;

      const seenImages = new Set<string>();
      const images: { url: string; proxiedUrl: string; alt: string }[] = [];

      $('img').each((_, el) => {
        const node = $(el);
        const rawSrc =
          node.attr('data-src') ||
          node.attr('data-original') ||
          node.attr('data-lazy-src') ||
          node.attr('data-url') ||
          node.attr('src') ||
          '';
        const trimmed = rawSrc.trim();
        if (!trimmed || trimmed.startsWith('data:image/svg')) return;
        const w = Number(node.attr('width') || 0);
        const h = Number(node.attr('height') || 0);
        if ((w > 0 && w < 64) || (h > 0 && h < 64)) return;
        const lower = trimmed.toLowerCase();
        if (lower.includes('favicon') || lower.includes('sprite') || lower.includes('logo')) {
          return;
        }
        const proxied = toProxiedAssetUrl(trimmed, finalUrl, finalUrl);
        if (!proxied) return;
        const absUrl = new URL(trimmed, finalUrl).href;
        if (seenImages.has(absUrl)) return;
        seenImages.add(absUrl);
        images.push({
          url: absUrl,
          proxiedUrl: proxied,
          alt: (node.attr('alt') || `Кадр ${images.length + 1}`).trim(),
        });
      });

      extractImagesFromHtmlScripts($, finalUrl, seenImages, images);

      const seenVideos = new Set<string>();
      const videos: { url: string; proxiedUrl: string }[] = [];
      $('video, video source').each((_, el) => {
        const rawSrc = $(el).attr('src') || $(el).attr('data-src') || '';
        const proxied = toProxiedAssetUrl(rawSrc.trim(), finalUrl, finalUrl);
        if (!proxied) return;
        const absUrl = new URL(rawSrc.trim(), finalUrl).href;
        if (seenVideos.has(absUrl)) return;
        seenVideos.add(absUrl);
        videos.push({ url: absUrl, proxiedUrl: proxied });
      });

      res.json({ title, finalUrl, images, videos });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Не удалось загрузить страницу.';
      res.status(502).json({ error: msg });
    }
  });

  // Proxied interactive HTML page for Browser Mode iframe
  app.get('/api/browser/proxy', async (req: Request, res: Response) => {
    const rawUrl = String(req.query.url || '').trim();
    if (!rawUrl || rawUrl === 'demo://manga') {
      res.redirect('/api/browser/demo-manga');
      return;
    }

    const renderFallbackNotice = (title: string, subtitle: string, openUrl?: string) => {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.send(`<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8" />
  <style>
    body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: #080C12; color: #F8FAFC; display: flex; align-items: center; justify-content: center; min-height: 100vh; padding: 24px; box-sizing: border-box; }
    .card { max-width: 560px; background: #161E2E; border: 1px solid #243044; border-radius: 14px; padding: 24px; }
    h2 { margin: 0 0 8px; font-size: 18px; color: #FFFFFF; }
    p { margin: 0 0 18px; font-size: 13px; line-height: 1.55; color: #94A3B8; }
    .actions { display: flex; flex-wrap: wrap; gap: 10px; }
    button, a { cursor: pointer; font-size: 12px; font-weight: 600; border-radius: 8px; padding: 9px 14px; text-decoration: none; border: none; }
    .primary { background: #2563EB; color: #fff; }
    .secondary { background: #0B0F17; color: #E2E8F0; border: 1px solid #243044; }
  </style>
</head>
<body>
  <div class="card">
    <h2>${escapeHtmlText(title)}</h2>
    <p>${escapeHtmlText(subtitle)}</p>
    <div class="actions">
      <button class="primary" onclick="window.parent.postMessage({type:'MANGAREADER_START_SCREEN_CAPTURE'},'*')">Захват вкладки / экрана</button>
      <button class="secondary" onclick="window.parent.postMessage({type:'MANGAREADER_SWITCH_IMAGES'},'*')">Лента картинок</button>
      ${openUrl ? `<a class="secondary" href="${escapeHtmlText(openUrl)}" target="_blank" rel="noopener noreferrer">Открыть сайт в новой вкладке</a>` : ''}
    </div>
  </div>
</body>
</html>`);
    };

    let parsed: URL;
    try {
      parsed = validateExternalUrl(rawUrl);
    } catch (err: unknown) {
      renderFallbackNotice(
        'Некорректный адрес страницы',
        err instanceof Error ? err.message : 'Укажите полную ссылку вида https://...'
      );
      return;
    }

    try {
      const response = await fetchExternalUrl(parsed.href, {
        signal: AbortSignal.timeout(15000),
        headers: {
          'User-Agent': BROWSER_USER_AGENT,
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'ru-RU,ru;q=0.9,en-US;q=0.8,en;q=0.7',
        },
      });
      const finalUrl = response.url || parsed.href;
      const contentType = response.headers.get('content-type') || '';

      if (contentType.startsWith('image/')) {
        const proxied = `/api/browser/asset?url=${encodeURIComponent(finalUrl)}&ref=${encodeURIComponent(finalUrl)}`;
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.send(`<!doctype html><html><body style="margin:0;background:#111;display:flex;justify-content:center;padding:16px;"><img src="${proxied}" style="max-width:100%;height:auto;cursor:crosshair;" /><script>document.querySelector('img').addEventListener('click',function(){window.parent.postMessage({type:'MANGAREADER_CAPTURE_IMAGE',src:this.src,alt:'Изображение манги'},'*');});</script></body></html>`);
        return;
      }

      if (!response.ok) {
        renderFallbackNotice(
          `Сайт ограничил прямой доступ (HTTP ${response.status})`,
          'Многие порталы манги защищены от встроенных фреймов (Cloudflare или проверка сессии). Откройте главу в обычной вкладке браузера и нажмите «Захват вкладки / экрана» — вы сможете моментально захватить и озвучить любой кадр.',
          finalUrl
        );
        return;
      }

      const html = await response.text();
      const $ = cheerio.load(html);
      const docTitle = $('title').first().text().trim() || new URL(finalUrl).hostname;

      const scriptImages: { url: string; proxiedUrl: string; alt: string }[] = [];
      const seenScriptImgs = new Set<string>();
      extractImagesFromHtmlScripts($, finalUrl, seenScriptImgs, scriptImages);

      // Harvest real lazy images tucked inside <noscript> tags before stripping <noscript> warnings
      $('noscript').each((_, nsEl) => {
        const innerHtml = $(nsEl).html() || '';
        if (!innerHtml || !/<img/i.test(innerHtml)) return;
        const $ns = cheerio.load(innerHtml);
        $ns('img').each((__, imgEl) => {
          const rawSrc =
            $ns(imgEl).attr('data-src') ||
            $ns(imgEl).attr('data-original') ||
            $ns(imgEl).attr('src') ||
            '';
          const trimmed = rawSrc.trim();
          if (!trimmed || trimmed.startsWith('data:image/svg')) return;
          const lower = trimmed.toLowerCase();
          if (lower.includes('favicon') || lower.includes('sprite') || lower.includes('logo')) return;
          const proxied = toProxiedAssetUrl(trimmed, finalUrl, finalUrl);
          if (!proxied) return;
          try {
            const abs = new URL(trimmed, finalUrl).href;
            if (!seenScriptImgs.has(abs)) {
              seenScriptImgs.add(abs);
              scriptImages.push({
                url: abs,
                proxiedUrl: proxied,
                alt: ($ns(imgEl).attr('alt') || `Кадр ${scriptImages.length + 1}`).trim(),
              });
            }
          } catch {
            // ignore malformed url
          }
          $(nsEl).before($ns(imgEl).clone());
        });
      });

      // Strip CSP / frame-blocking meta tags, <noscript> JS-disabled notices, and scripts
      $('meta[http-equiv="Content-Security-Policy"]').remove();
      $('meta[http-equiv="X-Frame-Options"]').remove();
      $('noscript').remove();
      $('script').remove();

      // Inject <base> + force lazy images/containers visible so no preloader or JS-banner covers page
      if ($('head').length > 0) {
        $('head').prepend(`<base href="${escapeHtmlText(finalUrl)}">`);
        $('head').append(
          `<style>.preloader,#preloader,[class*="preloader"],[id*="preloader"],.no-js,.js-required{display:none!important;}img{opacity:1!important;visibility:visible!important;}body{min-height:100vh!important;}</style>`
        );
      }

      // Rewrite images, pictures, stylesheets, background-images, and videos through local asset proxy
      $('picture source[srcset]').each((_, el) => {
        const srcset = $(el).attr('srcset');
        if (srcset) {
          const firstUrl = srcset.split(',')[0]?.trim().split(/\s+/)[0];
          if (firstUrl) {
            const proxied = toProxiedAssetUrl(firstUrl, finalUrl, finalUrl);
            if (proxied) $(el).attr('srcset', proxied);
          }
        }
      });

      $('img').each((_, el) => {
        const node = $(el);
        const bestSrc =
          node.attr('data-src') ||
          node.attr('data-original') ||
          node.attr('data-lazy-src') ||
          node.attr('data-url') ||
          node.attr('src');
        if (bestSrc && !bestSrc.trim().startsWith('data:image/svg')) {
          const proxied = toProxiedAssetUrl(bestSrc.trim(), finalUrl, finalUrl);
          if (proxied) node.attr('src', proxied);
        }
        node.removeAttr('srcset');
        node.removeAttr('loading');
      });

      $('link[rel="stylesheet"]').each((_, el) => {
        const href = $(el).attr('href');
        if (href) {
          const proxied = toProxiedAssetUrl(href.trim(), finalUrl, finalUrl);
          if (proxied) $(el).attr('href', proxied);
        }
      });

      $('video, video source').each((_, el) => {
        const src = $(el).attr('src');
        if (src) {
          const proxied = toProxiedAssetUrl(src.trim(), finalUrl, finalUrl);
          if (proxied) $(el).attr('src', proxied);
        }
      });

      $('a[href]').each((_, el) => {
        const href = $(el).attr('href');
        if (!href || href.startsWith('#') || href.startsWith('javascript:')) return;
        try {
          const abs = new URL(href, finalUrl).href;
          $(el).attr('data-mr-href', abs);
          $(el).attr('href', '#');
        } catch {
          // ignore invalid link
        }
      });

      // Detect empty SPA shells / JS-disabled screens / Cloudflare challenges that render blank or blocked
      const bodyText = $('body').text().replace(/\s+/g, ' ').trim();
      const visibleImgCount = $('body img').length;
      const isCloudflare =
        /just a moment|checking your browser|enable javascript|javascript is disabled|cf-browser-verification|ddos-guard|отключ[её]н\s+javascript|включите\s+javascript|требуется\s+javascript/i.test(
          `${docTitle} ${bodyText}`
        );
      const isEmptySpaShell =
        visibleImgCount === 0 && (bodyText.length < 360 || scriptImages.length > 0);

      if (isCloudflare || isEmptySpaShell) {
        const cardsHtml = scriptImages
          .slice(0, 60)
          .map(
            (img) =>
              `<div class="panel"><img src="${escapeHtmlText(img.proxiedUrl)}" alt="${escapeHtmlText(img.alt)}" /></div>`
          )
          .join('');
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.send(`<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8" />
  <style>
    body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: #080C12; color: #F8FAFC; }
    .banner { padding: 16px 20px; background: #161E2E; border-bottom: 1px solid #243044; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; }
    .banner h3 { margin: 0; font-size: 14px; color: #FFFFFF; }
    .banner p { margin: 4px 0 0; font-size: 12px; color: #94A3B8; }
    .actions { display: flex; flex-wrap: wrap; gap: 8px; }
    button, a { cursor: pointer; font-size: 12px; font-weight: 600; border-radius: 8px; padding: 8px 12px; text-decoration: none; border: none; }
    .primary { background: #2563EB; color: #fff; }
    .secondary { background: #0B0F17; color: #E2E8F0; border: 1px solid #243044; }
    .strip { max-width: 780px; margin: 18px auto; padding: 0 16px; display: flex; flex-direction: column; gap: 14px; }
    .panel img { width: 100%; height: auto; display: block; border-radius: 10px; cursor: crosshair; }
    .empty { max-width: 540px; margin: 64px auto; padding: 24px; text-align: center; background: #161E2E; border: 1px solid #243044; border-radius: 14px; }
  </style>
</head>
<body>
  <div class="banner">
    <div>
      <h3>${escapeHtmlText(docTitle)}</h3>
      <p>${
        scriptImages.length > 0
          ? `Страница использует SPA-загрузку: извлечено ${scriptImages.length} кадров. Нажмите на картинку для распознавания и озвучки.`
          : 'Этот сайт полностью строится через JavaScript браузера или защиту Cloudflare. Откройте его в отдельной вкладке и захватите экран для мгновенного чтения.'
      }</p>
    </div>
    <div class="actions">
      <button class="primary" onclick="window.parent.postMessage({type:'MANGAREADER_START_SCREEN_CAPTURE'},'*')">Захват вкладки / экрана</button>
      <a class="secondary" href="${escapeHtmlText(finalUrl)}" target="_blank" rel="noopener noreferrer">Открыть в новой вкладке</a>
    </div>
  </div>
  ${
    scriptImages.length > 0
      ? `<div class="strip">${cardsHtml}</div>`
      : `<div class="empty"><h3>Прямая предзагрузка ограничена сайтом</h3><p style="font-size:12px;color:#A6ACB8;margin-top:8px;">Нажмите «Открыть в новой вкладке», затем в этом приложении нажмите «Захват вкладки / экрана» и выберите открытую вкладку с мангой.</p></div>`
  }
  <script>
    document.addEventListener('click', function(e) {
      var t = e.target;
      if (t && t.tagName === 'IMG') {
        e.preventDefault();
        window.parent.postMessage({ type: 'MANGAREADER_CAPTURE_IMAGE', src: t.currentSrc || t.src, alt: t.alt || 'Кадр манги' }, '*');
      }
    }, true);
  </script>
</body>
</html>`);
        return;
      }

      const bridgeScript = `
<script>
(function() {
  var captureMode = false;
  var hovered = null;
  window.addEventListener('message', function(e) {
    if (!e.data || typeof e.data !== 'object') return;
    if (e.data.type === 'MANGAREADER_SET_PICKER') {
      captureMode = Boolean(e.data.enabled);
      document.body.style.cursor = captureMode ? 'crosshair' : '';
      if (!captureMode && hovered) { hovered.style.outline = ''; hovered = null; }
    } else if (e.data.type === 'MANGAREADER_HIT_TEST') {
      var rect = e.data.rect;
      var cx = rect.x + rect.w / 2;
      var cy = rect.y + rect.h / 2;
      var el = document.elementFromPoint(cx, cy);
      var img = el && (el.tagName === 'IMG' ? el : el.querySelector && el.querySelector('img'));
      if (!img) {
        var imgs = Array.from(document.querySelectorAll('img'));
        for (var i = 0; i < imgs.length; i++) {
          var b = imgs[i].getBoundingClientRect();
          if (b.right >= rect.x && b.left <= rect.x + rect.w && b.bottom >= rect.y && b.top <= rect.y + rect.h) {
            img = imgs[i];
            break;
          }
        }
      }
      if (img) {
        var ib = img.getBoundingClientRect();
        var nx = Math.max(0, (rect.x - ib.left) / Math.max(1, ib.width));
        var ny = Math.max(0, (rect.y - ib.top) / Math.max(1, ib.height));
        var nw = Math.min(1 - nx, rect.w / Math.max(1, ib.width));
        var nh = Math.min(1 - ny, rect.h / Math.max(1, ib.height));
        window.parent.postMessage({
          type: 'MANGAREADER_HIT_RESULT',
          requestId: e.data.requestId,
          src: img.currentSrc || img.src,
          alt: img.alt || 'Фрагмент манги',
          crop: { x: nx, y: ny, w: Math.max(0.05, nw), h: Math.max(0.05, nh) }
        }, '*');
      } else {
        window.parent.postMessage({ type: 'MANGAREADER_HIT_RESULT', requestId: e.data.requestId, src: null }, '*');
      }
    }
  });
  document.addEventListener('mouseover', function(e) {
    if (!captureMode) return;
    var t = e.target;
    if (t && (t.tagName === 'IMG' || t.tagName === 'VIDEO')) {
      if (hovered && hovered !== t) hovered.style.outline = '';
      hovered = t;
      t.style.outline = '3px solid #2563EB';
    }
  });
  document.addEventListener('click', function(e) {
    var link = e.target && e.target.closest ? e.target.closest('a[data-mr-href]') : null;
    if (captureMode) {
      var t = e.target;
      if (t && t.tagName === 'IMG') {
        e.preventDefault();
        e.stopPropagation();
        window.parent.postMessage({
          type: 'MANGAREADER_CAPTURE_IMAGE',
          src: t.currentSrc || t.src,
          alt: t.alt || 'Страница манги'
        }, '*');
        return;
      }
    }
    if (link) {
      e.preventDefault();
      var targetUrl = link.getAttribute('data-mr-href');
      if (targetUrl) {
        window.parent.postMessage({ type: 'MANGAREADER_NAVIGATE', url: targetUrl }, '*');
      }
    }
  }, true);
})();
</script>`;

      if ($('body').length > 0) {
        $('body').append(bridgeScript);
      } else {
        $.root().append(bridgeScript);
      }
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.send($.html());
    } catch (err: unknown) {
      renderFallbackNotice(
        'Не удалось загрузить страницу',
        err instanceof Error ? err.message : 'Сервер не отвечает или заблокировал прокси-соединение.',
        parsed.href
      );
    }
  });

  // Same-origin proxied image/CSS/video asset stream (allows CORS-free canvas cropping)
  app.get('/api/browser/asset', async (req: Request, res: Response) => {
    const rawUrl = String(req.query.url || '').trim();
    const rawRef = String(req.query.ref || '').trim();
    if (!rawUrl) {
      res.status(400).end();
      return;
    }

    let parsed: URL;
    try {
      parsed = validateExternalUrl(rawUrl);
    } catch {
      res.status(400).end();
      return;
    }

    let refererHeader = `${parsed.origin}/`;
    if (rawRef) {
      try {
        refererHeader = validateExternalUrl(rawRef).href;
      } catch {
        // fallback to asset origin
      }
    }

    try {
      const response = await fetchExternalUrl(parsed.href, {
        headers: {
          'User-Agent': BROWSER_USER_AGENT,
          Referer: refererHeader,
        },
      });
      if (!response.ok || !response.body) {
        res.status(response.status || 502).end();
        return;
      }
      const ct = response.headers.get('content-type') || 'application/octet-stream';
      res.setHeader('Content-Type', ct);
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Cache-Control', 'public, max-age=3600');

      const readable = Readable.fromWeb(
        response.body as unknown as import('node:stream/web').ReadableStream
      );
      readable.pipe(res);
    } catch {
      res.status(502).end();
    }
  });

  // Compact YouTube-standard MP4 (H.264 + AAC, +faststart) encoder for recorded manga sessions
  app.post('/api/video/to-mp4', async (req: Request, res: Response) => {
    const tmpId = `mangareader-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const contentType = String(req.headers['content-type'] || '').toLowerCase();
    const inExt = contentType.includes('mp4') ? 'mp4' : 'webm';
    const inputPath = path.join(os.tmpdir(), `${tmpId}.${inExt}`);
    const outputPath = path.join(os.tmpdir(), `${tmpId}.out.mp4`);
    const MAX_UPLOAD_BYTES = 300 * 1024 * 1024;

    const cleanup = async () => {
      await fsp.unlink(inputPath).catch(() => {});
      await fsp.unlink(outputPath).catch(() => {});
    };

    try {
      let received = 0;
      let tooLarge = false;
      const ws = fs.createWriteStream(inputPath);
      await new Promise<void>((resolve, reject) => {
        req.on('data', (chunk: Buffer) => {
          received += chunk.length;
          if (received > MAX_UPLOAD_BYTES) {
            tooLarge = true;
            req.destroy();
            ws.destroy();
            reject(new Error('Файл записи слишком большой (максимум 300 МБ).'));
            return;
          }
          ws.write(chunk);
        });
        req.on('end', () => ws.end(() => resolve()));
        req.on('error', reject);
        ws.on('error', reject);
      });

      if (tooLarge || received < 64) {
        await cleanup();
        res.status(tooLarge ? 413 : 400).json({ error: 'Пустой или слишком большой видеофайл.' });
        return;
      }

      await new Promise<void>((resolve, reject) => {
        const args = [
          '-y',
          '-i', inputPath,
          '-c:v', 'libx264',
          '-preset', 'veryfast',
          '-crf', '23',
          '-pix_fmt', 'yuv420p',
          '-c:a', 'aac',
          '-b:a', '128k',
          '-ar', '48000',
          '-movflags', '+faststart',
          outputPath,
        ];
        const proc = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] });
        let stderr = '';
        const timer = setTimeout(() => {
          proc.kill('SIGKILL');
          reject(new Error('Таймаут конвертации видео в MP4.'));
        }, 180_000);
        proc.stderr?.on('data', (d: Buffer) => {
          stderr = (stderr + d.toString()).slice(-2000);
        });
        proc.on('error', (err) => {
          clearTimeout(timer);
          reject(err);
        });
        proc.on('close', (code) => {
          clearTimeout(timer);
          if (code === 0) resolve();
          else reject(new Error(`ffmpeg завершился с кодом ${code}: ${stderr.slice(-300)}`));
        });
      });

      const stat = await fsp.stat(outputPath);
      res.setHeader('Content-Type', 'video/mp4');
      res.setHeader('Content-Length', String(stat.size));
      res.setHeader('Cache-Control', 'no-store');
      const rs = fs.createReadStream(outputPath);
      rs.on('close', () => void cleanup());
      rs.on('error', () => void cleanup());
      rs.pipe(res);
    } catch (err) {
      await cleanup();
      if (!res.headersSent) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Ошибка кодирования MP4.',
        });
      }
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(currentDirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  const host = process.env.HOST || '0.0.0.0';
  app.listen(port, host, () => {
    console.log(`MangaReader Studio server listening on http://${host}:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
