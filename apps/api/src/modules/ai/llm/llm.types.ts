/**
 * Minimal LLM abstraction for the savings assistant (M2e).
 *
 * A provider is a plain text completion endpoint. The assistant never sends raw
 * transactions, identifiers, balances or secrets: only the aggregated savings
 * context that the deterministic backend already computed. Providers are
 * disabled unless explicitly configured, so a deployment without an API key
 * still works through the deterministic fallback.
 */
export const LLM_PROVIDER = 'LLM_PROVIDER';

export type LlmFallbackReason =
  | 'disabled'
  | 'not_configured'
  | 'timeout'
  | 'rate_limited'
  | 'provider_error'
  | 'invalid_response';

/**
 * `max_tokens` caps thinking and the visible answer together, and current Claude
 * models think before every answer. A cap sized for the answer alone can be used
 * up by thinking, so every call adds this allowance. It is a ceiling, not a
 * target: unused tokens are not billed.
 */
const THINKING_TOKEN_ALLOWANCE = 4_000;

/** Token cap for a call whose visible answer needs up to `answerTokens`. */
export function outputBudget(answerTokens: number): number {
  return answerTokens + THINKING_TOKEN_ALLOWANCE;
}

export interface LlmCompletionRequest {
  /** Stable instructions. Kept separate so user text can never become a system prompt. */
  system: string;
  /** JSON payload with the question and the backend-computed context. */
  user: string;
  /** Cap on thinking plus the answer; build it with `outputBudget`. */
  maxTokens: number;
}

export interface LlmCompletionResult {
  text: string;
  model: string;
}

export interface LlmProvider {
  /** `disabled` when no model is configured. */
  readonly name: string;
  readonly model: string | null;
  readonly enabled: boolean;
  complete(request: LlmCompletionRequest): Promise<LlmCompletionResult>;
}

/** Provider call failed; the assistant falls back to deterministic text. */
export class LlmUnavailableError extends Error {
  constructor(
    readonly reason: Exclude<LlmFallbackReason, 'invalid_response'>,
    message: string,
    /** Upstream HTTP status, when there was one. Never logged with user data. */
    readonly status?: number,
  ) {
    super(message);
    this.name = 'LlmUnavailableError';
  }
}

/** The provider answered, but not with usable text. */
export class LlmInvalidResponseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LlmInvalidResponseError';
  }
}

export interface LlmProviderConfig {
  provider: string;
  apiKey: string | undefined;
  model: string;
  baseUrl: string;
  timeoutMs: number;
  maxRetries: number;
  maxTokens: number;
}

export const DISABLED_LLM: LlmProvider = {
  name: 'disabled',
  model: null,
  enabled: false,
  complete: () => Promise.reject(new LlmUnavailableError('disabled', 'AI chưa được cấu hình')),
};
