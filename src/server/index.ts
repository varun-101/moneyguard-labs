import cors from 'cors';
import express from 'express';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';

const app = express();
const port = Number(process.env.PORT ?? 8799);

app.disable('x-powered-by');
app.use(cors({ origin: true }));
app.use(express.json({ limit: '512kb' }));

app.get('/api/health', (_request, response) => {
  response.json({
    data: { status: 'ready', engines: ['mandate-guard', 'rail-twin', 'proof-recon'] },
    meta: { engineVersion: '1.0.0', deterministic: true, durationMs: 0, traceId: randomUUID() },
  });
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
  console.log(`MoneyGuard simulation API listening on http://localhost:${port}`);
});
