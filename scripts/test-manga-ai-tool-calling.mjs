import fs from 'node:fs/promises';
import path from 'node:path';
import { getLlama, LlamaChatSession, defineChatSessionFunction, LlamaLogLevel, QwenChatWrapper } from 'node-llama-cpp';

const root = process.cwd();
const modelPath = path.join(root, '.manga-ai-model', 'qwen2.5-0.5b-instruct-q4_0.gguf');
const token = 'MANGA_AI_NATIVE_TOOL_CALL_OK';

await fs.access(modelPath);
const llama = await getLlama({
  gpu: false,
  maxThreads: 2,
  skipDownload: true,
  logLevel: LlamaLogLevel.error,
});
const model = await llama.loadModel({ modelPath });
let called = false;

try {
  const context = await model.createContext({ contextSize: 1024, batchSize: 64, threads: 2 });
  try {
    const session = new LlamaChatSession({
      contextSequence: context.getSequence(),
      chatWrapper: new QwenChatWrapper(),
      systemPrompt: 'Это проверка реального вызова функций. Чтобы получить секретный токен, обязательно вызови функцию get_test_value. Не выдумывай токен.',
    });
    const functions = {
      get_test_value: defineChatSessionFunction({
        description: 'Возвращает единственный секретный токен, необходимый для ответа.',
        params: { type: 'object', properties: {} },
        handler: () => {
          called = true;
          return { token };
        },
      }),
    };
    const answer = String(await session.prompt(
      'Вызови get_test_value и после получения результата выведи точное значение token.',
      { maxTokens: 96, temperature: 0, functions },
    )).trim();

    if (!called) throw new Error('Qwen не вызвала зарегистрированную функцию get_test_value. Ответ модели: ' + answer);
    if (!answer.includes(token)) throw new Error('Qwen вызвала функцию, но не вернула токен из результата. Ответ модели: ' + answer);
    process.stdout.write('[ok] Qwen native function calling: handler invoked and tool result returned.\n');
  } finally {
    await context.dispose();
  }
} finally {
  await model.dispose();
  await llama.dispose();
}
