export default function handler(_request: unknown, response: { status: (code: number) => { json: (body: unknown) => void } }) {
  response.status(200).json({
    data: { status: 'ready', service: 'demo-health', engines: ['mandate-guard', 'rail-twin', 'proof-recon'] },
    meta: { engineVersion: '1.0.0', deterministic: true, durationMs: 0, traceId: 'vercel-health' },
  });
}
