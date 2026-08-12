import cors from 'cors';
import express from 'express';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { authorizeModelExtraction, extractIntentWithModel, isModelExtractionConfigured } from './intentExtractor.js';

const app = express();
const port = Number(process.env.PORT ?? 8799);

app.disable('x-powered-by');
const allowedOrigin = process.env.APP_ORIGIN;
app.use(cors({ origin: allowedOrigin ? [allowedOrigin] : false }));
app.use(express.json({ limit: '512kb' }));

app.get('/api/health', (_request, response) => {
  response.json({
    data: { status: 'ready', engines: ['mandate-guard', 'rail-twin', 'proof-recon'] },
    meta: { engineVersion: '1.0.0', deterministic: true, durationMs: 0, traceId: randomUUID() },
  });
});

app.get('/api/mandate-extract', (_request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  response.json({ configured: isModelExtractionConfigured(), mode: 'optional-model-extractor' });
});

app.post('/api/mandate-extract', async (request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  if (!isModelExtractionConfigured()) return response.status(503).json({ error: 'Model extraction is not configured on this deployment' });
  if (!authorizeModelExtraction(request.get('authorization'))) return response.status(401).json({ error: 'Unauthorized' });
  try {
    response.json(await extractIntentWithModel(request.body?.intent));
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Intent extraction failed';
    const status = message.includes('not configured') ? 503 : message.startsWith('intent must') ? 400 : 502;
    response.status(status).json({ error: message });
  }
});

app.use('/api', (_request, response) => {
  response.status(404).json({ error: 'Unknown simulation endpoint' });
});

const dist = resolve(process.cwd(), 'dist');
if (existsSync(dist)) {
  app.use(express.static(dist, { maxAge: '1h', etag: true }));
  app.use((_request, response) => response.sendFile(resolve(dist, 'index.html')));
}

app.listen(port, () => {
  console.log(`MoneyGuard demo service listening on http://localhost:${port}`);
});
