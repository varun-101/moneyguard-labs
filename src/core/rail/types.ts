export type RailKind = 'UPI' | 'Card';
export type Severity = 'info' | 'warning' | 'critical';
export type PaymentOutcome =
  | 'created'
  | 'authorized'
  | 'pending'
  | 'unknown'
  | 'succeeded'
  | 'failed'
  | 'reversed';

export type RailMetric =
  | 'successRate'
  | 'p95LatencyMs'
  | 'timeoutRate'
  | 'webhookLagMs'
  | 'volume';

export interface RailRoute {
  id: string;
  label: string;
  kind: RailKind;
  dependencies: string[];
  baseline: Omit<TelemetrySample, 'tick' | 'routeId' | 'source' | 'trusted'>;
}

export interface TelemetrySample {
  tick: number;
  routeId: string;
  source: 'edge' | 'processor' | 'webhook' | 'unverified';
  trusted: boolean;
  successRate: number;
  p95LatencyMs: number;
  timeoutRate: number;
  webhookLagMs: number;
  volume: number;
}

export interface TelemetryFrame {
  tick: number;
  receivedAt: string;
  accepted: TelemetrySample[];
  quarantined: TelemetrySample[];
}

export interface RailAnomaly {
  id: string;
  routeId: string;
  metric: RailMetric | 'telemetryIntegrity';
  observed: number;
  expected: number;
  score: number;
  severity: Severity;
  explanation: string;
}

export interface CausalEvidence {
  label: string;
  value: string;
  source: string;
}

export interface CausalDiagnosis {
  rootCause: string;
  title: string;
  confidence: number;
  chain: string[];
  impactedRoutes: string[];
  evidence: CausalEvidence[];
  recommendedAction: string;
  mutationAllowed: boolean;
}

export interface PaymentTrace {
  id: string;
  routeId: string;
  outcome: PaymentOutcome;
  providerStatus: string;
  updatedAtTick: number;
  safeToRetry: boolean;
  reason: string;
}

export interface RouteSimulation {
  fromRouteId: string;
  toRouteId: string;
  sampleSize: number;
  currentSuccessRate: number;
  projectedSuccessRate: number;
  currentP95LatencyMs: number;
  projectedP95LatencyMs: number;
  projectedUnknownRate: number;
  estimatedRecoveredPayments: number;
  confidence: number;
  safe: boolean;
  blockers: string[];
  assumptions: string[];
}

export interface CanaryGuardrails {
  maxTrafficPercent: number;
  minSampleSize: number;
  maxUnknownRate: number;
  maxLatencyRegressionPercent: number;
  maxSuccessRegressionPoints: number;
}

export interface CanaryResult {
  status: 'not-run' | 'held' | 'running' | 'expanded' | 'rolled-back';
  trafficPercent: number;
  observedSamples: number;
  reason: string;
  rollbackAutomatic: boolean;
  guardrails: CanaryGuardrails;
  audit: string[];
}

export interface EvalMetric {
  id: string;
  label: string;
  value: number;
  unit: '%' | 'ticks';
  target: number;
  passed: boolean;
  detail: string;
}

export interface IncidentScenario {
  id: IncidentId;
  name: string;
  summary: string;
  expectedRootCause: string;
  accent: string;
}

export type IncidentId =
  | 'healthy'
  | 'issuer-brownout'
  | 'webhook-lag'
  | 'retry-storm'
  | 'poisoned-telemetry'
  | 'upi-slow-success'
  | 'dual-bank-outage';

export interface RailTwinSnapshot {
  scenario: IncidentScenario;
  tick: number;
  status: 'observing' | 'degraded' | 'contained';
  routes: RailRoute[];
  frames: TelemetryFrame[];
  latest: TelemetrySample[];
  anomalies: RailAnomaly[];
  diagnosis: CausalDiagnosis;
  payments: PaymentTrace[];
  simulation: RouteSimulation | null;
  canary: CanaryResult;
  audit: string[];
  evalMetrics: EvalMetric[];
}
