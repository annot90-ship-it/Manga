import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = process.cwd();
const NOTEBOOK_PATH = path.join(ROOT, 'training', 'MangaSegNet_Colab.ipynb');

test('Colab notebook is valid nbformat v4 and references real training scripts', () => {
  const raw = fs.readFileSync(NOTEBOOK_PATH, 'utf-8');
  const nb = JSON.parse(raw);
  assert.equal(nb.nbformat, 4);
  assert.ok(Array.isArray(nb.cells) && nb.cells.length >= 6);

  const joined = nb.cells.map((c) => (Array.isArray(c.source) ? c.source.join('') : String(c.source))).join('\n');
  assert.match(joined, /import_human_annotations\.py/);
  assert.match(joined, /train_shared_model\.py/);
  assert.match(joined, /--mode segmentation/);
  assert.match(joined, /--augment/);
  assert.match(joined, /export_onnx_and_check_parity\.py/);
  assert.match(joined, /manga-ai-seg-model\.onnx/);
  assert.match(joined, /split_group/);
  assert.match(joined, /git.*clone.*--depth.*1.*--branch.*main/s);
  assert.match(joined, /публичный репозиторий Manga без авторизации/);
  assert.doesNotMatch(joined, /getpass|GIT_ASKPASS|GITHUB_TOKEN|GitHub Token \(/);
  assert.match(joined, /manga-ai-annotation-pack/);
  assert.match(joined, /ocr-corrections\.json/);
  assert.match(joined, /data_url/);
  // Ensure no accidental tokens/secrets
  assert.doesNotMatch(joined, /(sk-|AIza|ghp_|HF_TOKEN\s*=)/);
});

test('Colab notebook Python cells are syntactically valid (excluding shell/magic lines)', () => {
  const nb = JSON.parse(fs.readFileSync(NOTEBOOK_PATH, 'utf-8'));
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'colab-syntax-'));
  try {
    const codeLines = [];
    for (const cell of nb.cells) {
      if (cell.cell_type !== 'code') continue;
      const lines = Array.isArray(cell.source) ? cell.source : String(cell.source).split('\n');
      let inShellContinuation = false;
      for (const line of lines) {
        const trimmed = line.trimStart();
        if (inShellContinuation) {
          codeLines.push('\n');
          inShellContinuation = line.trimEnd().endsWith('\\');
          continue;
        }
        if (trimmed.startsWith('!') || trimmed.startsWith('%')) {
          codeLines.push('pass\n');
          inShellContinuation = line.trimEnd().endsWith('\\');
        } else {
          codeLines.push(line.endsWith('\n') ? line : line + '\n');
        }
      }
      codeLines.push('\n');
    }
    const scriptPath = path.join(tmpDir, 'notebook_check.py');
    fs.writeFileSync(scriptPath, codeLines.join(''), 'utf-8');
    execFileSync(process.platform === 'win32' ? 'python' : 'python3', ['-m', 'py_compile', scriptPath], {
      stdio: 'pipe',
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('prefetch-models.mjs parses cleanly and logs optional visual-model.onnx status', () => {
  const prefetchPath = path.join(ROOT, 'scripts', 'prefetch-models.mjs');
  execFileSync(process.execPath, ['--check', prefetchPath], { stdio: 'pipe' });
  const source = fs.readFileSync(prefetchPath, 'utf-8');
  assert.match(source, /visual-model\.onnx/);
});
