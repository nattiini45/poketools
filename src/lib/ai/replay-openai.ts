import 'server-only';
import { createOpenAI } from '@ai-sdk/openai';
import { APICallError, generateText } from 'ai';
import { z } from 'zod';
import { logger } from '@/lib/logger';
import { EmptyModelResponseError, OutputCapError, RefusalError } from './errors';
import { describeAiFailure } from './failure';
import { logAiUsage, normalizeAiSdkUsage } from './usage-log';

const MAX_OUTPUT_TOKENS = 4096;
const efforts = ['low', 'medium', 'high', 'xhigh', 'max'];
const warnedEfforts = new Set<string>();

function replayEffort() {
  const effort = process.env.OPENAI_PHASE_REASONING_EFFORT?.trim().toLowerCase() || 'low';
  if (efforts.includes(effort)) return effort;
  if (!warnedEfforts.has(effort)) {
    warnedEfforts.add(effort);
    logger.warn('ai/replay-openai', `Invalid OPENAI_PHASE_REASONING_EFFORT, using low (expected ${efforts.join(', ')})`);
  }
  return 'low';
}

export class LoggedReplayFailure extends Error {}

const responseEnvelope = z.object({
  output: z.array(z.object({
    type: z.string(),
    content: z.array(z.object({ type: z.string() })).optional(),
  })),
});

const identifier = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/);
const providerError = z.object({
  error: z.object({ type: identifier.catch('unknown'), code: identifier.catch('unknown') }),
});

export function describeReplayFailure(error: unknown, model: string) {
  const fallback = { code: 'ai_analysis_failed', message: '' } as const;
  if (APICallError.isInstance(error)) {
    let body: unknown = error.data;
    if (!body && error.responseBody) {
      try {
        body = JSON.parse(error.responseBody);
      } catch {
        return `ai_analysis_failed: invalid OpenAI response (HTTP ${error.statusCode ?? '?'})`;
      }
    }
    if (error.statusCode === 200 && body) {
      const output = responseEnvelope.safeParse(body).data?.output;
      if (output?.some(item => item.type === 'message' && item.content?.some(part => part.type === 'refusal'))) {
        return describeAiFailure(new RefusalError(model), fallback).stored;
      }
      return 'ai_analysis_failed: invalid OpenAI response (HTTP 200)';
    }
    const provider = providerError.safeParse(body).data?.error;
    if (provider) return `ai_analysis_failed: upstream HTTP ${error.statusCode ?? '?'} ${provider.type} ${provider.code}`;
  }
  const stored = describeAiFailure(error, fallback).stored;
  const network = z.object({ code: identifier }).safeParse(error instanceof Error ? error.cause : undefined);
  return network.success ? `${stored} ${network.data.code}` : stored;
}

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
        reasoningEffort: replayEffort(),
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
