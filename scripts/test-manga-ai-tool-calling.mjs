import fs from 'node:fs/promises';
import path from 'node:path';
import { getLlama, LlamaChatSession, LlamaLogLevel } from 'node-llama-cpp';

const modelPath = path.join(process.cwd(), '.manga-ai-model', 'qwen2.5-0.5b-instruct-q4_0.gguf');
const token = 'MANGA_AI_GRAMMAR_TOOL_ROUTE_OK';
await fs.access(modelPath);

const llama = await getLlama({ gpu: false, maxThreads: 2, skipDownload: true, logLevel: LlamaLogLevel.error });
const model = await llama.loadModel({ modelPath });
try {
  const context = await model.createContext({ contextSize: 1024, batchSize: 64, threads: 2 });
  try {
    const grammar = await llama.createGrammarForJsonSchema({
      type: 'object',
      properties: { tool: { enum: ['get_test_value', 'none'] } },
    });
    const session = new LlamaChatSession({
      contextSequence: context.getSequence(),
      systemPrompt: 'Ты — маршрутизатор инструментов. Если пользователь просит секретный токен, выбери инструмент get_test_value. Не выбирай none.',
    });
    const decisionText = await session.prompt(
      'Пользователь просит получить секретный токен. Выбери get_test_value. Верни JSON с ключом tool.',
      { grammar, maxTokens: 32, temperature: 0 },
    );
    const decision = grammar.parse(decisionText);
    if (decision.tool !== 'get_test_value') {
      throw new Error('Qwen не выбрала get_test_value. JSON: ' + decisionText);
    }
    const argsGrammar = await llama.createGrammarForJsonSchema({
      type: 'object',
      properties: { query: { type: 'string' } },
    });
    const argsText = await session.prompt(
      'Для инструмента get_test_value передай query со значением secret. Верни JSON с ключом query.',
      { grammar: argsGrammar, maxTokens: 32, temperature: 0 },
    );
    const args = argsGrammar.parse(argsText);
    if (args.query !== 'secret') throw new Error('Qwen не сформировала аргумент query=secret. JSON: ' + argsText);
    const result = (() => ({ token, query: args.query }))();
    const answer = await session.prompt(
      'Результат инструмента get_test_value: ' + JSON.stringify(result) + '. Повтори точное значение token без изменений.',
      { maxTokens: 64, temperature: 0 },
    );
    if (!String(answer).includes(token)) throw new Error('Qwen не использовала результат инструмента. Ответ: ' + answer);
    process.stdout.write('[ok] Qwen grammar-based tool routing and tool-result handoff passed.\n');
  } finally {
    await context.dispose();
  }
} finally {
  await model.dispose();
  await llama.dispose();
}
