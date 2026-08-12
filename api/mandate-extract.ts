import { authorizeModelExtraction, extractIntentWithModel, isModelExtractionConfigured } from '../src/server/intentExtractor.js';

interface ApiRequest {
  method?: string;
  body?: { intent?: unknown };
  headers: { authorization?: string };
}

interface ApiResponse {
  setHeader(name: string, value: string): void;
  status(code: number): ApiResponse;
  json(body: unknown): ApiResponse;
}

export default async function handler(request: ApiRequest, response: ApiResponse) {
  response.setHeader('Cache-Control', 'no-store');
  if (request.method === 'GET') {
    return response.status(200).json({ configured: isModelExtractionConfigured(), mode: 'optional-model-extractor' });
  }
  if (request.method !== 'POST') {
    response.setHeader('Allow', 'GET, POST');
    return response.status(405).json({ error: 'Method not allowed' });
  }
  if (!isModelExtractionConfigured()) return response.status(503).json({ error: 'Model extraction is not configured on this deployment' });
  if (!authorizeModelExtraction(request.headers.authorization)) return response.status(401).json({ error: 'Unauthorized' });

  try {
    const result = await extractIntentWithModel(request.body?.intent);
    return response.status(200).json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Intent extraction failed';
    const status = message.includes('not configured') ? 503 : message.startsWith('intent must') ? 400 : 502;
    return response.status(status).json({ error: message });
  }
}
