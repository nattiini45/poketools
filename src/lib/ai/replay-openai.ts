import 'server-only';
import { createOpenAI } from '@ai-sdk/openai';
import { generateText } from 'ai';
import { EmptyModelResponseError, OutputCapError, RefusalError } from './errors';
import { logAiUsage, normalizeAiSdkUsage } from './usage-log';

const MAX_OUTPUT_TOKENS = 4096;

export class MissingOpenAIKeyError extends Error {
  name = 'MissingOpenAIKeyError';
}

export function replayAnalysisModel() {
  return process.env.OPENAI_PHASE_MODEL?.trim() || 'gpt-6.3-astra';
}

export function createReplayModel(model: string) {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey) throw new MissingOpenAIKeyError('Missing OPENAI_API_KEY for replay analysis');
  const openai = createOpenAI({ apiKey, baseURL: 'https://api.openai.com/v1' });
  return openai.responses(model);
}

export async function completeReplayAnalysis(model: ReturnType<typeof createReplayModel>, system: string, prompt: string) {
  const started = Date.now();
  const result = await generateText({
    model,
    system,
    prompt,
    maxOutputTokens: MAX_OUTPUT_TOKENS,
    maxRetries: 0,
    abortSignal: AbortSignal.timeout(150_000),
    providerOptions: {
      openai: {
        store: false,
        reasoningEffort: process.env.OPENAI_PHASE_REASONING_EFFORT?.trim() || 'low',
      },
    },
  });
  const responseModel = result.response.modelId || model.modelId;
  if (result.finishReason === 'length') throw new OutputCapError(responseModel, MAX_OUTPUT_TOKENS);
  if (result.finishReason === 'content-filter') throw new RefusalError(responseModel);
  if (result.finishReason !== 'stop') throw new Error(`Unexpected OpenAI finish reason: ${result.finishReason}`);
  if (!result.text.trim()) throw new EmptyModelResponseError(responseModel);

  const usage = normalizeAiSdkUsage(result.usage);
  logAiUsage({
    surface: 'phase-match-analysis', requestedModel: model.modelId, responseModel,
    inputTokens: usage.promptTokens, outputTokens: usage.completionTokens,
    cacheReadTokens: usage.cacheReadTokens, cacheWriteTokens: usage.cacheWriteTokens,
    stopReason: result.finishReason, ms: Date.now() - started, fallbackUsed: false,
  });
  return {
    content: result.text, model: responseModel,
    prompt_tokens: usage.promptTokens, completion_tokens: usage.completionTokens,
  };
}
