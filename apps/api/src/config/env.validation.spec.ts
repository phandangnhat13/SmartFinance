import { validateEnv } from './env.validation';

const BASE = {
  DATABASE_URL: 'postgresql://user:pass@localhost:5432/db?schema=public',
  JWT_SECRET: 'a'.repeat(40),
};

const PRODUCTION = {
  ...BASE,
  NODE_ENV: 'production',
  COOKIE_SECURE: 'true',
  WEB_ORIGIN: 'https://smart-finance.example',
};

describe('validateEnv', () => {
  it('accepts a minimal development configuration', () => {
    expect(validateEnv({ ...BASE })).toEqual({ ...BASE });
  });

  it('requires the database URL and a long enough JWT secret', () => {
    expect(() => validateEnv({ JWT_SECRET: BASE.JWT_SECRET })).toThrow(/DATABASE_URL is required/);
    expect(() => validateEnv({ DATABASE_URL: BASE.DATABASE_URL })).toThrow(
      /JWT_SECRET is required/,
    );
    expect(() => validateEnv({ ...BASE, JWT_SECRET: 'short' })).toThrow(
      /JWT_SECRET must be at least 32 characters/,
    );
  });

  it('rejects a production configuration without secure cookies', () => {
    expect(() => validateEnv({ ...PRODUCTION, COOKIE_SECURE: 'false' })).toThrow(
      /COOKIE_SECURE must be true in production/,
    );
  });

  it('requires an explicit WEB_ORIGIN in production', () => {
    expect(() => validateEnv({ ...PRODUCTION, WEB_ORIGIN: undefined })).toThrow(
      /WEB_ORIGIN must be set in production/,
    );
    expect(() => validateEnv({ ...PRODUCTION, WEB_ORIGIN: 'not-an-origin' })).toThrow(
      /WEB_ORIGIN contains an invalid origin/,
    );
    expect(validateEnv(PRODUCTION)).toMatchObject({ NODE_ENV: 'production' });
  });

  it('accepts a comma-separated production origin allowlist', () => {
    expect(
      validateEnv({ ...PRODUCTION, WEB_ORIGIN: 'https://a.example, https://b.example' }),
    ).toMatchObject({ WEB_ORIGIN: 'https://a.example, https://b.example' });
  });

  it('fails fast when the LLM is enabled without a key', () => {
    expect(() => validateEnv({ ...BASE, LLM_PROVIDER: 'anthropic' })).toThrow(
      /LLM_API_KEY is required/,
    );
    expect(validateEnv({ ...BASE, LLM_PROVIDER: 'anthropic', LLM_API_KEY: 'key' })).toMatchObject({
      LLM_PROVIDER: 'anthropic',
    });
  });

  it('rejects unknown providers, bad URLs and out-of-range limits', () => {
    expect(() => validateEnv({ ...BASE, LLM_PROVIDER: 'openai' })).toThrow(/LLM_PROVIDER/);
    expect(() => validateEnv({ ...BASE, AI_SERVICE_URL: 'localhost:8000' })).toThrow(
      /AI_SERVICE_URL must be an http\(s\) URL/,
    );
    expect(() => validateEnv({ ...BASE, LLM_MAX_TOKENS: '9' })).toThrow(/LLM_MAX_TOKENS/);
    expect(() => validateEnv({ ...BASE, LLM_MAX_RETRIES: '4' })).toThrow(/LLM_MAX_RETRIES/);
    expect(() => validateEnv({ ...BASE, LLM_TIMEOUT_MS: '10' })).toThrow(/LLM_TIMEOUT_MS/);
  });
});
