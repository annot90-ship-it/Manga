import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

const FILES = [
  // Silero v5 RU
  {
    dest: path.join(ROOT, '.silero-models', 'acoustic_v5_ru.onnx'),
    url: 'https://github.com/some1-in-here/silero-tts-onnx/releases/download/v0.5.0/acoustic_v5_ru.onnx',
    minBytes: 31_451_793,
    sha256: '7c3132f4501982405ba948decfb17309d8eaa0169b290b154d30d82ad8853359',
  },
  {
    dest: path.join(ROOT, '.silero-models', 'vocoder_v5_ru.onnx'),
    url: 'https://github.com/some1-in-here/silero-tts-onnx/releases/download/v0.5.0/vocoder_v5_ru.onnx',
    minBytes: 58_294_380,
    sha256: 'fc75bccb0e6e3a548278aec8753c0e8d46fd1bfa16d04e172dae069220e41358',
  },
  {
    dest: path.join(ROOT, '.silero-models', 'ngram_core.onnx'),
    url: 'https://github.com/some1-in-here/silero-tts-onnx/releases/download/v0.5.0/ngram_core.onnx',
    minBytes: 8_248_515,
    sha256: 'ba02557b9e135b39dc25626c352c36af633fc94f97aba28949b52bf4dcb190d6',
  },
  {
    dest: path.join(ROOT, '.silero-models', 'ngrams.json'),
    url: 'https://raw.githubusercontent.com/some1-in-here/silero-tts-onnx/master/silero_onnx/data/ngrams.json',
    minBytes: 2_368_145,
  },
  {
    dest: path.join(ROOT, '.silero-models', 'exceptions.json'),
    url: 'https://raw.githubusercontent.com/some1-in-here/silero-tts-onnx/master/silero_onnx/data/exceptions.json',
    minBytes: 637_751,
  },
  // Manga AI starter language model (Qwen2.5-0.5B-Instruct Q4_0)
  {
    dest: path.join(ROOT, '.manga-ai-model', 'qwen2.5-0.5b-instruct-q4_0.gguf'),
    url: 'https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/resolve/main/qwen2.5-0.5b-instruct-q4_0.gguf',
    minBytes: 400_000_000,
    sha256: '7671c0c304e6ce5a7fc577bcb12aba01e2c155cc2efd29b2213c95b18edaf6ed',
  },
  // Tesseract OCR dictionaries
  {
    dest: path.join(ROOT, 'public', 'tessdata', 'rus.traineddata.gz'),
    url: 'https://cdn.jsdelivr.net/npm/@tesseract.js-data/rus/4.0.0_best_int/rus.traineddata.gz',
  },
];

async function getSha256(filePath) {
  const hash = createHash('sha256');
  for await (const chunk of fs.createReadStream(filePath)) hash.update(chunk);
  return hash.digest('hex');
}

async function isValidFile(item) {
  try {
    const stat = await fsp.stat(item.dest);
    if (stat.size < (item.minBytes ?? 501)) return false;
    if (item.sha256 && (await getSha256(item.dest)) !== item.sha256) return false;
    return true;
  } catch {
    return false;
  }
}

async function downloadIfMissing(item) {
  const { dest, url } = item;
  if (await isValidFile(item)) {
    const stat = await fsp.stat(dest);
    console.log(`[ok] ${path.relative(ROOT, dest)} (${(stat.size / 1024 / 1024).toFixed(1)} MB)`);
    return;
  }

  console.log(`[downloading] ${path.relative(ROOT, dest)}...`);
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  await fsp.rm(dest, { force: true });
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status} downloading ${url}`);

  const tmp = `${dest}.tmp`;
  const out = fs.createWriteStream(tmp);
  const readable = Readable.fromWeb(res.body);
  await new Promise((resolve, reject) => {
    readable.pipe(out);
    readable.on('error', reject);
    out.on('finish', resolve);
    out.on('error', reject);
  });
  await fsp.rename(tmp, dest);
  if (!(await isValidFile(item))) {
    await fsp.rm(dest, { force: true });
    throw new Error(`Integrity check failed for ${path.relative(ROOT, dest)}`);
  }
  const stat = await fsp.stat(dest);
  console.log(`[saved] ${path.relative(ROOT, dest)} (${(stat.size / 1024 / 1024).toFixed(1)} MB)`);
}

for (const item of FILES) {
  await downloadIfMissing(item);
}

const tesseractWorker = path.join(ROOT, 'node_modules', 'tesseract.js', 'dist', 'worker.min.js');
const tesseractCoreDir = path.join(ROOT, 'node_modules', 'tesseract.js-core');
if (!fs.existsSync(tesseractWorker) || !fs.existsSync(tesseractCoreDir)) {
  throw new Error('Tesseract.js worker/core assets are missing from node_modules.');
}
await fsp.mkdir(path.join(ROOT, 'public', 'tesseract'), { recursive: true });
await fsp.copyFile(tesseractWorker, path.join(ROOT, 'public', 'tesseract', 'worker.min.js'));
await fsp.cp(tesseractCoreDir, path.join(ROOT, 'public', 'tesseract-core'), { recursive: true });
console.log('[ok] Tesseract worker and OCR core assets synced for offline use.');

const ortDistDir = path.join(ROOT, 'node_modules', 'onnxruntime-web', 'dist');
const ortPublicDir = path.join(ROOT, 'public', 'ort');
const ortFiles = [
  'ort.wasm.min.mjs',
  'ort.wasm.bundle.min.mjs',
  'ort-wasm-simd-threaded.mjs',
  'ort-wasm-simd-threaded.wasm',
];
if (fs.existsSync(ortDistDir)) {
  await fsp.mkdir(ortPublicDir, { recursive: true });
  for (const file of ortFiles) {
    const src = path.join(ortDistDir, file);
    const dest = path.join(ortPublicDir, file);
    if (fs.existsSync(src)) {
      await fsp.copyFile(src, dest);
    }
  }
  console.log('[ok] public/ort WASM runtime assets synced.');
}

const bundledVisualModel = path.join(ROOT, 'public', 'models', 'visual-model.onnx');
if (fs.existsSync(bundledVisualModel)) {
  const stat = await fsp.stat(bundledVisualModel);
  const hash = await getSha256(bundledVisualModel);
  console.log(`[ok] public/models/visual-model.onnx (${(stat.size / 1024 / 1024).toFixed(2)} MB, sha256=${hash.slice(0, 12)}...)`);
} else {
  console.log('[info] public/models/visual-model.onnx not bundled yet (optional — can be imported offline in UI after training).');
}

// Offline Russian Speech-to-Text model (Vosk small RU) bundled into public/models
const bundledSttModel = path.join(ROOT, 'public', 'models', 'vosk-model-small-ru-0.22.tar.gz');
if (fs.existsSync(bundledSttModel) && (await fsp.stat(bundledSttModel)).size > 5 * 1024 * 1024) {
  const stat = await fsp.stat(bundledSttModel);
  console.log(`[ok] public/models/vosk-model-small-ru-0.22.tar.gz (${(stat.size / 1024 / 1024).toFixed(1)} MB)`);
} else {
  console.log('[downloading] public/models/vosk-model-small-ru-0.22.tar.gz...');
  await fsp.mkdir(path.dirname(bundledSttModel), { recursive: true });
  const tmpZip = `${bundledSttModel}.zip.tmp`;
  const tmpTar = `${bundledSttModel}.tmp`;
  const sttUrl = 'https://alphacephei.com/vosk/models/vosk-model-small-ru-0.22.zip';
  const res = await fetch(sttUrl, { redirect: 'follow' });
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status} downloading ${sttUrl}`);
  const out = fs.createWriteStream(tmpZip);
  const readable = Readable.fromWeb(res.body);
  await new Promise((resolve, reject) => {
    readable.pipe(out);
    readable.on('error', reject);
    out.on('finish', resolve);
    out.on('error', reject);
  });
  const { spawn } = await import('node:child_process');
  const python = process.env.MANGAREADER_PYTHON_PATH || (process.platform === 'win32' ? 'python' : 'python3');
  const pyScript = [
    'import io, sys, tarfile, zipfile',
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
  await new Promise((resolve, reject) => {
    const proc = spawn(python, ['-c', pyScript, tmpZip, tmpTar], { stdio: ['ignore', 'inherit', 'inherit'] });
    proc.on('error', reject);
    proc.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`Python exited with code ${code}`))));
  });
  await fsp.rename(tmpTar, bundledSttModel);
  await fsp.rm(tmpZip, { force: true });
  const stat = await fsp.stat(bundledSttModel);
  console.log(`[saved] public/models/vosk-model-small-ru-0.22.tar.gz (${(stat.size / 1024 / 1024).toFixed(1)} MB)`);
}

console.log('Russian Silero TTS, rus OCR, offline Vosk RU STT and Manga AI starter language model are bundled and ready.');
