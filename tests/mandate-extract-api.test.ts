import { afterEach, describe, expect, it } from 'vitest';
import handler from '../api/mandate-extract.js';

function responseDouble() {
  const state = { status: 200, body: undefined as unknown, headers: {} as Record<string, string> };
  const response = {
    setHeader(name: string, value: string) { state.headers[name] = value; },
    status(code: number) { state.status = code; return response; },
    json(body: unknown) { state.body = body; return response; },
  };
  return { state, response };
}

const originalKey = process.env.OPENAI_API_KEY;
const originalToken = process.env.MODEL_EXTRACTOR_TOKEN;

afterEach(() => {
  if (originalKey === undefined) delete process.env.OPENAI_API_KEY;
  else process.env.OPENAI_API_KEY = originalKey;
  if (originalToken === undefined) delete process.env.MODEL_EXTRACTOR_TOKEN;
  else process.env.MODEL_EXTRACTOR_TOKEN = originalToken;
});

describe('Vercel model-extractor handler', () => {
  it('reports optional configuration without exposing secrets', async () => {
    delete process.env.OPENAI_API_KEY;
    delete process.env.MODEL_EXTRACTOR_TOKEN;
    const { state, response } = responseDouble();
    await handler({ method: 'GET', headers: {} }, response);
    expect(state.status).toBe(200);
    expect(state.body).toEqual({ configured: false, mode: 'optional-model-extractor' });
    expect(state.headers['Cache-Control']).toBe('no-store');
  });

  it('rejects unsupported methods', async () => {
    const { state, response } = responseDouble();
    await handler({ method: 'DELETE', headers: {} }, response);
    expect(state.status).toBe(405);
    expect(state.headers.Allow).toBe('GET, POST');
  });

  it('fails closed before auth or a paid model call when unconfigured', async () => {
    delete process.env.OPENAI_API_KEY;
    delete process.env.MODEL_EXTRACTOR_TOKEN;
    const { state, response } = responseDouble();
    await handler({ method: 'POST', headers: {}, body: { intent: 'Pay INR 100' } }, response);
    expect(state.status).toBe(503);
    expect(state.body).toEqual({ error: 'Model extraction is not configured on this deployment' });
  });

  it('rejects missing bearer auth before a model call when configured', async () => {
    process.env.OPENAI_API_KEY = 'not-used-because-auth-fails';
    process.env.MODEL_EXTRACTOR_TOKEN = 'test-token-with-adequate-entropy';
    const { state, response } = responseDouble();
    await handler({ method: 'POST', headers: {}, body: { intent: 'Pay INR 100' } }, response);
    expect(state.status).toBe(401);
    expect(state.body).toEqual({ error: 'Unauthorized' });
  });
});
