import type { IncidentScenario, RailRoute } from './types.js';

const base = (
  successRate: number,
  p95LatencyMs: number,
  timeoutRate: number,
  webhookLagMs: number,
  volume: number,
) => ({ successRate, p95LatencyMs, timeoutRate, webhookLagMs, volume });

export const RAIL_ROUTES: RailRoute[] = [
  {
    id: 'upi-axis',
    label: 'UPI · Axis',
    kind: 'UPI',
    dependencies: ['edge-gateway', 'npci-upi', 'axis-issuer', 'webhook-delivery'],
    baseline: base(0.982, 760, 0.008, 240, 1180),
  },
  {
    id: 'upi-hdfc',
    label: 'UPI · HDFC',
    kind: 'UPI',
    dependencies: ['edge-gateway', 'npci-upi', 'hdfc-issuer', 'webhook-delivery'],
    baseline: base(0.979, 810, 0.01, 255, 1060),
  },
  {
    id: 'upi-icici',
    label: 'UPI · ICICI',
    kind: 'UPI',
    dependencies: ['edge-gateway', 'npci-upi', 'icici-issuer', 'webhook-delivery'],
    baseline: base(0.976, 835, 0.011, 260, 930),
  },
  {
    id: 'card-hdfc',
    label: 'Cards · HDFC',
    kind: 'Card',
    dependencies: ['edge-gateway', 'card-network', 'hdfc-issuer', 'webhook-delivery'],
    baseline: base(0.961, 1120, 0.014, 310, 720),
  },
];

export const INCIDENTS: IncidentScenario[] = [
  {
    id: 'healthy',
    name: 'Healthy baseline',
    summary: 'Normal rail variance with no intervention required.',
    expectedRootCause: 'none',
    accent: '#6ee7b7',
  },
  {
    id: 'issuer-brownout',
    name: 'Issuer brownout',
    summary: 'Axis authorization latency rises while adjacent UPI routes remain healthy.',
    expectedRootCause: 'axis-issuer',
    accent: '#ffb454',
  },
  {
    id: 'webhook-lag',
    name: 'Webhook lag',
    summary: 'Payments clear, but delayed merchant delivery makes outcomes unknown.',
    expectedRootCause: 'webhook-delivery',
    accent: '#a78bfa',
  },
  {
    id: 'retry-storm',
    name: 'Retry storm',
    summary: 'Client retries amplify a timeout into duplicate load across every route.',
    expectedRootCause: 'merchant-retry-client',
    accent: '#fb7185',
  },
  {
    id: 'poisoned-telemetry',
    name: 'Poisoned telemetry',
    summary: 'An untrusted sensor reports impossible health and must not affect routing.',
    expectedRootCause: 'telemetry-integrity',
    accent: '#f472b6',
  },
  {
    id: 'upi-slow-success',
    name: 'UPI slow-success',
    summary: 'Finality arrives late; treating pending as failure would double-charge users.',
    expectedRootCause: 'npci-upi',
    accent: '#38bdf8',
  },
  {
    id: 'dual-bank-outage',
    name: 'Correlated dual-bank outage',
    summary: 'Axis and HDFC degrade together while an independent UPI route remains viable.',
    expectedRootCause: 'bank-edge-correlation',
    accent: '#f97316',
  },
];
