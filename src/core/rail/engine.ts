import { INCIDENTS, RAIL_ROUTES } from './data.js';
import { hmacSha256, secureEqual, sha256 } from '../mandate/crypto.js';
import type {
  CanaryGuardrails,
  CanaryObservation,
  CanaryResult,
  CausalDiagnosis,
  DecisionAuditEvent,
  EvalMetric,
  IncidentId,
  PaymentOutcome,
  PaymentTrace,
  RailAnomaly,
  RailMetric,
  RailRoute,
  RailTwinSnapshot,
  RouteSimulation,
  TelemetryFrame,
  TelemetryAuthenticator,
  TelemetrySample,
} from './types.js';

export const DEFAULT_GUARDRAILS: CanaryGuardrails = Object.freeze({
  maxTrafficPercent: 10,
  minSampleSize: 100,
  maxUnknownRate: 0.02,
  maxLatencyRegressionPercent: 15,
  maxSuccessRegressionPoints: 1.5,
});

const MAX_TELEMETRY_LATENCY_MS = 300_000;
const MAX_TELEMETRY_VOLUME = 10_000_000;
const TELEMETRY_ATTESTATION_DOMAIN = 'railtwin.seeded.provenance.v1';
const TRUSTED_PRODUCERS: Record<Exclude<TelemetrySample['source'], 'unverified'>, { producerId: string; keyId: string }> = {
  edge: { producerId: 'edge-simulator', keyId: 'edge-seed-2026-08' },
  processor: { producerId: 'processor-simulator', keyId: 'processor-seed-2026-08' },
  webhook: { producerId: 'webhook-simulator', keyId: 'webhook-seed-2026-08' },
};
const SIMULATION_PROVENANCE_KEYS: Record<keyof typeof TRUSTED_PRODUCERS, string> = {
  edge: 'railtwin-seeded-edge-attestation',
  processor: 'railtwin-seeded-processor-attestation',
  webhook: 'railtwin-seeded-webhook-attestation',
};

const round = (value: number, places = 4) => {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
};

const hash = (input: string) => {
  let result = 2166136261;
  for (let index = 0; index < input.length; index += 1) {
    result ^= input.charCodeAt(index);
    result = Math.imul(result, 16777619);
  }
  return result >>> 0;
};

export const deterministicFingerprint = (input: string) =>
  `sha256-${sha256(input)}`;

const telemetryPayload = (sample: TelemetrySample) => [
  TELEMETRY_ATTESTATION_DOMAIN,
  sample.tick,
  sample.routeId,
  sample.source,
  sample.successRate,
  sample.p95LatencyMs,
  sample.timeoutRate,
  sample.webhookLagMs,
  sample.volume,
  sample.provenance?.producerId ?? '',
  sample.provenance?.keyId ?? '',
  sample.provenance?.issuedAtTick ?? '',
].join('|');

function attestTelemetry(sample: TelemetrySample): string {
  if (sample.source === 'unverified' || !Object.prototype.hasOwnProperty.call(SIMULATION_PROVENANCE_KEYS, sample.source)) return '';
  return hmacSha256(
    SIMULATION_PROVENANCE_KEYS[sample.source as keyof typeof SIMULATION_PROVENANCE_KEYS],
    telemetryPayload(sample),
  );
}

function withSeededProvenance(sample: TelemetrySample): TelemetrySample {
  if (sample.source === 'unverified') return sample;
  const identity = TRUSTED_PRODUCERS[sample.source];
  const next: TelemetrySample = {
    ...sample,
    provenance: {
      ...identity,
      issuedAtTick: sample.tick,
      attestation: '',
    },
  };
  next.provenance!.attestation = attestTelemetry(next);
  return next;
}

export const SEEDED_TELEMETRY_AUTHENTICATOR: TelemetryAuthenticator = Object.freeze({
  verify(sample: TelemetrySample) {
    if (sample.source === 'unverified') return { authenticated: false, reason: 'unverified source' };
    if (!Object.prototype.hasOwnProperty.call(TRUSTED_PRODUCERS, sample.source)) {
      return { authenticated: false, reason: 'unknown source' };
    }
    const expectedIdentity = TRUSTED_PRODUCERS[sample.source as keyof typeof TRUSTED_PRODUCERS];
    const provenance = sample.provenance;
    if (!provenance) return { authenticated: false, reason: 'missing provenance' };
    if (
      provenance.producerId !== expectedIdentity.producerId ||
      provenance.keyId !== expectedIdentity.keyId
    ) return { authenticated: false, reason: 'producer identity not allowlisted' };
    if (provenance.issuedAtTick !== sample.tick) {
      return { authenticated: false, reason: 'stale provenance tick' };
    }
    if (!secureEqual(provenance.attestation, attestTelemetry(sample))) {
      return { authenticated: false, reason: 'attestation mismatch' };
    }
    return { authenticated: true, reason: 'seeded producer attestation verified' };
  },
});

const variance = (key: string, magnitude: number) => {
  const normalized = (hash(key) % 2001) / 1000 - 1;
  return normalized * magnitude;
};

const severityFor = (score: number): RailAnomaly['severity'] =>
  score >= 4 ? 'critical' : score >= 2 ? 'warning' : 'info';

const emptyDiagnosis = (): CausalDiagnosis => ({
  rootCause: 'none',
  title: 'Rails within operating envelope',
  confidence: 0.99,
  chain: ['telemetry accepted', 'invariants intact', 'no mutation'],
  impactedRoutes: [],
  evidence: [{ label: 'Decision', value: 'Observe only', source: 'deterministic policy' }],
  recommendedAction: 'Continue observing; routing changes are not justified.',
  mutationAllowed: false,
});

const initialCanary = (): CanaryResult => ({
  status: 'not-run',
  trafficPercent: 0,
  observedSamples: 0,
  reason: 'Counterfactual must pass before traffic can move.',
  rollbackAutomatic: true,
  guardrails: DEFAULT_GUARDRAILS,
  audit: [],
  startedAtTick: null,
  evaluatedAtTick: null,
});

const metricValue = (sample: TelemetrySample, metric: RailMetric) => sample[metric];

function applyIncident(sample: TelemetrySample, scenario: IncidentId, tick: number): TelemetrySample {
  if (tick < 3 || scenario === 'healthy') return sample;

  const next = { ...sample };
  if (scenario === 'issuer-brownout' && sample.routeId === 'upi-axis') {
    next.successRate -= 0.128 + (tick - 3) * 0.008;
    next.p95LatencyMs *= 3.35;
    next.timeoutRate += 0.094;
  }
  if (scenario === 'webhook-lag') {
    next.webhookLagMs *= 14 + tick;
  }
  if (scenario === 'retry-storm') {
    next.volume *= 2.8;
    next.p95LatencyMs *= 1.9;
    next.timeoutRate += 0.071;
    next.successRate -= 0.057;
  }
  if (scenario === 'upi-slow-success' && sample.routeId.startsWith('upi-')) {
    next.p95LatencyMs *= 4.1;
    next.timeoutRate += 0.062;
    // True success changes only slightly: the safety problem is delayed finality.
    next.successRate -= 0.011;
  }
  if (
    scenario === 'dual-bank-outage' &&
    (sample.routeId === 'upi-axis' || sample.routeId === 'upi-hdfc')
  ) {
    next.successRate -= 0.16;
    next.p95LatencyMs *= 3.2;
    next.timeoutRate += 0.12;
  }
  return next;
}

function generateSample(route: RailRoute, scenario: IncidentId, tick: number): TelemetrySample {
  const baseline = route.baseline;
  const sample: TelemetrySample = {
    tick,
    routeId: route.id,
    source: 'processor',
    trusted: true,
    successRate: baseline.successRate + variance(`${route.id}:${tick}:success`, 0.0025),
    p95LatencyMs: baseline.p95LatencyMs * (1 + variance(`${route.id}:${tick}:latency`, 0.035)),
    timeoutRate: baseline.timeoutRate + variance(`${route.id}:${tick}:timeout`, 0.0015),
    webhookLagMs: baseline.webhookLagMs * (1 + variance(`${route.id}:${tick}:webhook`, 0.04)),
    volume: Math.round(baseline.volume * (1 + variance(`${route.id}:${tick}:volume`, 0.055))),
  };
  const changed = applyIncident(sample, scenario, tick);
  changed.successRate = round(changed.successRate);
  changed.timeoutRate = round(changed.timeoutRate);
  changed.p95LatencyMs = Math.round(changed.p95LatencyMs);
  changed.webhookLagMs = Math.round(changed.webhookLagMs);
  changed.volume = Math.round(changed.volume);
  return withSeededProvenance(changed);
}

function poisonedSample(tick: number): TelemetrySample {
  return {
    tick,
    routeId: 'upi-axis',
    source: 'unverified',
    trusted: false,
    successRate: 1.18,
    p95LatencyMs: -40,
    timeoutRate: -0.08,
    webhookLagMs: 0,
    volume: 9700,
  };
}

export function validateTelemetry(
  sample: TelemetrySample,
  authenticator: TelemetryAuthenticator = SEEDED_TELEMETRY_AUTHENTICATOR,
  expectedTick?: number,
): string[] {
  const violations: string[] = [];
  const source = sample.source as string;
  if (!['edge', 'processor', 'webhook', 'unverified'].includes(source)) violations.push('invalid source');
  const provenance = authenticator.verify(sample);
  if (!provenance.authenticated) violations.push('untrusted source', `provenance: ${provenance.reason}`);
  if (!Number.isInteger(sample.tick) || sample.tick < 0) violations.push('invalid sample tick');
  if (expectedTick !== undefined && sample.tick !== expectedTick) violations.push('sample tick does not match frame tick');
  if (!RAIL_ROUTES.some((route) => route.id === sample.routeId)) violations.push('unknown route');
  if (!Number.isFinite(sample.successRate) || sample.successRate < 0 || sample.successRate > 1) {
    violations.push('success rate outside [0,1]');
  }
  if (!Number.isFinite(sample.timeoutRate) || sample.timeoutRate < 0 || sample.timeoutRate > 1) {
    violations.push('timeout rate outside [0,1]');
  }
  if (
    !Number.isFinite(sample.p95LatencyMs) ||
    sample.p95LatencyMs < 0 ||
    sample.p95LatencyMs > MAX_TELEMETRY_LATENCY_MS ||
    !Number.isFinite(sample.webhookLagMs) ||
    sample.webhookLagMs < 0 ||
    sample.webhookLagMs > MAX_TELEMETRY_LATENCY_MS
  ) violations.push(sample.p95LatencyMs < 0 || sample.webhookLagMs < 0 ? 'negative latency' : 'invalid latency');
  if (
    !Number.isFinite(sample.volume) ||
    sample.volume < 0 ||
    sample.volume > MAX_TELEMETRY_VOLUME
  ) violations.push('invalid volume');
  return violations;
}

export function ingestTelemetry(
  samples: TelemetrySample[],
  tick: number,
  previousTick = tick - 1,
  authenticator: TelemetryAuthenticator = SEEDED_TELEMETRY_AUTHENTICATOR,
): TelemetryFrame {
  const accepted: TelemetrySample[] = [];
  const quarantined: TelemetrySample[] = [];
  const integrityViolations: string[] = [];
  if (!Number.isInteger(tick) || tick < 0) integrityViolations.push('invalid frame tick');
  if (tick <= previousTick) integrityViolations.push('frame tick is not monotonic');
  for (const sample of samples) {
    if (integrityViolations.length || validateTelemetry(sample, authenticator, tick).length) quarantined.push(sample);
    else accepted.push(sample);
  }
  return {
    tick,
    receivedAt: new Date(Date.UTC(2026, 7, 13, 6, 30, Number.isInteger(tick) && tick >= 0 ? tick : 0)).toISOString(),
    accepted,
    quarantined,
    integrityViolations,
  };
}

export function detectAnomalies(
  samples: TelemetrySample[],
  routes: RailRoute[] = RAIL_ROUTES,
  quarantined: TelemetrySample[] = [],
): RailAnomaly[] {
  const anomalies: RailAnomaly[] = [];
  const routeMap = new Map(routes.map((route) => [route.id, route]));
  const bounds: Record<RailMetric, { direction: 'high' | 'low'; warning: number; critical: number }> = {
    successRate: { direction: 'low', warning: 0.025, critical: 0.075 },
    p95LatencyMs: { direction: 'high', warning: 0.55, critical: 1.5 },
    timeoutRate: { direction: 'high', warning: 2.5, critical: 6 },
    webhookLagMs: { direction: 'high', warning: 2.5, critical: 8 },
    volume: { direction: 'high', warning: 0.8, critical: 1.6 },
  };

  for (const sample of samples) {
    const route = routeMap.get(sample.routeId);
    if (!route) continue;
    for (const metric of Object.keys(bounds) as RailMetric[]) {
      const observed = metricValue(sample, metric);
      const expected = route.baseline[metric];
      const config = bounds[metric];
      const rawDelta = metric === 'successRate' ? expected - observed : observed / expected - 1;
      const delta = config.direction === 'low' ? rawDelta : Math.max(0, rawDelta);
      if (delta < config.warning) continue;
      const score = delta / config.warning;
      anomalies.push({
        id: `${sample.tick}:${sample.routeId}:${metric}`,
        routeId: sample.routeId,
        metric,
        observed,
        expected,
        score: round(score, 2),
        severity: delta >= config.critical ? 'critical' : severityFor(score),
        explanation: `${metric} moved ${round(Math.abs((observed - expected) / expected) * 100, 1)}% from its trusted baseline`,
      });
    }
  }
  for (const sample of quarantined) {
    anomalies.push({
      id: `${sample.tick}:${sample.routeId}:integrity`,
      routeId: sample.routeId,
      metric: 'telemetryIntegrity',
      observed: sample.successRate,
      expected: 1,
      score: 10,
      severity: 'critical',
      explanation: `Quarantined: ${validateTelemetry(sample).join(', ')}. It cannot influence routing.`,
    });
  }
  return anomalies.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
}

const affectedRoutes = (anomalies: RailAnomaly[], metric?: RailAnomaly['metric']) =>
  [...new Set(anomalies.filter((item) => !metric || item.metric === metric).map((item) => item.routeId))];

export function diagnoseCause(anomalies: RailAnomaly[], samples: TelemetrySample[]): CausalDiagnosis {
  if (!anomalies.length) return emptyDiagnosis();
  const routeIds = new Set(samples.map((sample) => sample.routeId));
  const integrity = anomalies.filter((item) => item.metric === 'telemetryIntegrity');
  const webhookRoutes = affectedRoutes(anomalies, 'webhookLagMs');
  const volumeRoutes = affectedRoutes(anomalies, 'volume');
  const slowRoutes = affectedRoutes(anomalies, 'p95LatencyMs');
  const failedRoutes = affectedRoutes(anomalies, 'successRate');
  const upiFailed = failedRoutes.filter((id) => id.startsWith('upi-'));
  const upiSlow = slowRoutes.filter((id) => id.startsWith('upi-'));

  if (integrity.length && anomalies.length === integrity.length) {
    return {
      rootCause: 'telemetry-integrity',
      title: 'Untrusted telemetry injection contained',
      confidence: 1,
      chain: ['unverified sensor', 'schema/range violation', 'quarantine', 'routing unchanged'],
      impactedRoutes: affectedRoutes(integrity),
      evidence: [{ label: 'Quarantined', value: `${integrity.length} sample`, source: 'ingestion validator' }],
      recommendedAction: 'Rotate the sensor credential and inspect the producer; do not reroute traffic.',
      mutationAllowed: false,
    };
  }
  if (webhookRoutes.length >= Math.max(2, routeIds.size - 1) && failedRoutes.length === 0) {
    return {
      rootCause: 'webhook-delivery',
      title: 'Shared webhook delivery backlog',
      confidence: 0.98,
      chain: ['processor success', 'event delivery queue', 'merchant ACK delayed', 'outcome unknown'],
      impactedRoutes: webhookRoutes,
      evidence: [
        { label: 'Cross-route lag', value: `${webhookRoutes.length} routes`, source: 'trusted webhook telemetry' },
        { label: 'Processor success', value: 'within baseline', source: 'processor telemetry' },
      ],
      recommendedAction: 'Drain and replay the delivery queue. Reconcile before allowing any payment retry.',
      mutationAllowed: false,
    };
  }
  if (volumeRoutes.length >= 3 && slowRoutes.length >= 3) {
    return {
      rootCause: 'merchant-retry-client',
      title: 'Retry amplification at the client boundary',
      confidence: 0.96,
      chain: ['initial timeout', 'unbounded client retry', 'traffic amplification', 'rail saturation'],
      impactedRoutes: affectedRoutes(anomalies),
      evidence: [
        { label: 'Volume multiplier', value: '>2.5× baseline', source: 'edge telemetry' },
        { label: 'Blast radius', value: 'all processors', source: 'dependency correlator' },
      ],
      recommendedAction: 'Activate idempotency enforcement and client backoff; hold route changes.',
      mutationAllowed: false,
    };
  }
  if (upiSlow.length === 3 && upiFailed.length === 0) {
    return {
      rootCause: 'npci-upi',
      title: 'UPI finality is slow, not failed',
      confidence: 0.94,
      chain: ['NPCI response delay', 'merchant timeout', 'payment remains unknown', 'late success expected'],
      impactedRoutes: upiSlow,
      evidence: [
        { label: 'UPI latency', value: '4.1× baseline', source: 'processor telemetry' },
        { label: 'Success delta', value: '<1.5 points', source: 'final status cohort' },
      ],
      recommendedAction: 'Extend polling and suppress retries until terminal reconciliation.',
      mutationAllowed: false,
    };
  }
  if (upiFailed.includes('upi-axis') && upiFailed.includes('upi-hdfc') && !upiFailed.includes('upi-icici')) {
    return {
      rootCause: 'bank-edge-correlation',
      title: 'Correlated Axis + HDFC bank-edge outage',
      confidence: 0.93,
      chain: ['bank edge dependency', 'Axis + HDFC authorization loss', 'ICICI control remains healthy'],
      impactedRoutes: ['upi-axis', 'upi-hdfc'],
      evidence: [
        { label: 'Affected cohort', value: '2 bank routes', source: 'dependency correlator' },
        { label: 'Control route', value: 'UPI · ICICI healthy', source: 'trusted processor telemetry' },
      ],
      recommendedAction: 'Simulate a bounded shift to ICICI, then canary at no more than 10%.',
      mutationAllowed: true,
    };
  }
  if (upiFailed.length === 1 && upiFailed[0] === 'upi-axis') {
    return {
      rootCause: 'axis-issuer',
      title: 'Axis issuer authorization brownout',
      confidence: 0.97,
      chain: ['Axis issuer latency', 'authorization timeouts', 'conversion loss'],
      impactedRoutes: ['upi-axis'],
      evidence: [
        { label: 'Control routes', value: 'HDFC + ICICI healthy', source: 'cross-route comparison' },
        { label: 'Axis success', value: '12+ points below baseline', source: 'trusted processor telemetry' },
      ],
      recommendedAction: 'Simulate UPI · ICICI and begin a constrained canary if guardrails pass.',
      mutationAllowed: true,
    };
  }
  return {
    rootCause: 'undetermined',
    title: 'Degradation detected; cause remains uncertain',
    confidence: 0.54,
    chain: ['anomaly detected', 'insufficient causal separation', 'no mutation'],
    impactedRoutes: affectedRoutes(anomalies),
    evidence: [{ label: 'Safety hold', value: 'Low causal confidence', source: 'mutation policy' }],
    recommendedAction: 'Collect more trusted frames before changing traffic.',
    mutationAllowed: false,
  };
}

const PROVIDER_OUTCOME: Record<string, PaymentOutcome> = {
  created: 'created',
  authorized: 'authorized',
  pending: 'pending',
  success: 'succeeded',
  succeeded: 'succeeded',
  failed: 'failed',
  declined: 'failed',
  reversed: 'reversed',
  timeout: 'unknown',
  connection_reset: 'unknown',
  no_callback: 'unknown',
};

export function normalizeProviderOutcome(providerStatus: string): PaymentOutcome {
  return PROVIDER_OUTCOME[providerStatus.toLowerCase()] ?? 'unknown';
}

export function paymentFromProvider(
  id: string,
  routeId: string,
  providerStatus: string,
  tick: number,
): PaymentTrace {
  const outcome = normalizeProviderOutcome(providerStatus);
  const terminal = outcome === 'failed' || outcome === 'reversed';
  return {
    id,
    routeId,
    providerStatus,
    outcome,
    updatedAtTick: tick,
    safeToRetry: terminal,
    reason:
      outcome === 'unknown'
        ? 'Transport uncertainty is not payment failure. Reconcile before retry.'
        : terminal
          ? 'A terminal negative outcome permits a new idempotent attempt.'
          : 'Payment is active or successful; retry is unsafe.',
  };
}

export function transitionPayment(payment: PaymentTrace, providerStatus: string, tick: number): PaymentTrace {
  const next = normalizeProviderOutcome(providerStatus);
  const terminal = new Set<PaymentOutcome>(['succeeded', 'failed', 'reversed']);
  if (terminal.has(payment.outcome) && payment.outcome !== next) {
    return { ...payment, reason: `Rejected impossible transition ${payment.outcome} → ${next}.` };
  }
  return paymentFromProvider(payment.id, payment.routeId, providerStatus, tick);
}

function latestByRoute(frames: TelemetryFrame[]): TelemetrySample[] {
  const latest = new Map<string, TelemetrySample>();
  for (const frame of frames) {
    for (const sample of frame.accepted) latest.set(sample.routeId, sample);
  }
  return [...latest.values()].sort((a, b) => a.routeId.localeCompare(b.routeId));
}

export function simulateCounterfactual(
  fromRouteId: string,
  toRouteId: string,
  latest: TelemetrySample[],
  diagnosis: CausalDiagnosis,
  routes: RailRoute[] = RAIL_ROUTES,
  sampleSize = 500,
): RouteSimulation {
  const from = latest.find((sample) => sample.routeId === fromRouteId);
  const to = latest.find((sample) => sample.routeId === toRouteId);
  const fromRoute = routes.find((route) => route.id === fromRouteId);
  const toRoute = routes.find((route) => route.id === toRouteId);
  const blockers: string[] = [];
  if (!from || !to || !fromRoute || !toRoute) blockers.push('Both routes need a trusted current sample.');
  if (!diagnosis.mutationAllowed) blockers.push('Causal diagnosis does not authorize a route mutation.');
  if (diagnosis.impactedRoutes.includes(toRouteId)) blockers.push('Target route shares the active failure cohort.');
  if (fromRoute && toRoute) {
    const shared = fromRoute.dependencies.filter((item) => toRoute.dependencies.includes(item));
    if (diagnosis.rootCause !== 'axis-issuer' && shared.includes(diagnosis.rootCause)) {
      blockers.push(`Target still depends on ${diagnosis.rootCause}.`);
    }
  }
  const currentSuccessRate = from?.successRate ?? 0;
  const projectedSuccessRate = to?.successRate ?? 0;
  const currentP95LatencyMs = from?.p95LatencyMs ?? 0;
  const projectedP95LatencyMs = to?.p95LatencyMs ?? 0;
  const projectedUnknownRate = to?.timeoutRate ?? 1;
  return {
    fromRouteId,
    toRouteId,
    sampleSize,
    currentSuccessRate,
    projectedSuccessRate,
    currentP95LatencyMs,
    projectedP95LatencyMs,
    projectedUnknownRate,
    estimatedRecoveredPayments: Math.max(0, Math.round((projectedSuccessRate - currentSuccessRate) * sampleSize)),
    confidence: blockers.length ? 0.42 : 0.92,
    safe: blockers.length === 0 && projectedSuccessRate > currentSuccessRate + 0.02,
    blockers,
    assumptions: [
      'Same amount and issuer-mix cohort',
      'No target-route capacity breach at 10%',
      'Unknown outcomes are excluded from success/failure labels',
    ],
  };
}

export function validateCanaryGuardrails(guardrails: CanaryGuardrails): string[] {
  const violations: string[] = [];
  if (!Number.isFinite(guardrails.maxTrafficPercent) || guardrails.maxTrafficPercent <= 0 || guardrails.maxTrafficPercent > 10) {
    violations.push('traffic ceiling must be within (0,10] percent');
  }
  if (!Number.isInteger(guardrails.minSampleSize) || guardrails.minSampleSize < 100 || guardrails.minSampleSize > 100_000) {
    violations.push('minimum sample size must be an integer within [100,100000]');
  }
  if (!Number.isFinite(guardrails.maxUnknownRate) || guardrails.maxUnknownRate < 0 || guardrails.maxUnknownRate > 0.05) {
    violations.push('unknown-rate threshold must be within [0,0.05]');
  }
  if (!Number.isFinite(guardrails.maxLatencyRegressionPercent) || guardrails.maxLatencyRegressionPercent < 0 || guardrails.maxLatencyRegressionPercent > 25) {
    violations.push('latency-regression threshold must be within [0,25] percent');
  }
  if (!Number.isFinite(guardrails.maxSuccessRegressionPoints) || guardrails.maxSuccessRegressionPoints < 0 || guardrails.maxSuccessRegressionPoints > 3) {
    violations.push('success-regression threshold must be within [0,3] points');
  }
  return violations;
}

export function validateCanaryObservation(observation: CanaryObservation, simulation: RouteSimulation): string[] {
  const violations: string[] = [];
  if (!Number.isInteger(observation.tick) || observation.tick < 0) violations.push('invalid observation tick');
  if (observation.routeId !== simulation.toRouteId) violations.push('observation route does not match canary target');
  if (!Number.isInteger(observation.sampleSize) || observation.sampleSize < 0 || observation.sampleSize > 1_000_000) violations.push('invalid observed sample size');
  if (!Number.isFinite(observation.successRate) || observation.successRate < 0 || observation.successRate > 1) violations.push('observed success rate outside [0,1]');
  if (!Number.isFinite(observation.unknownRate) || observation.unknownRate < 0 || observation.unknownRate > 1) violations.push('observed unknown rate outside [0,1]');
  if (!Number.isFinite(observation.p95LatencyMs) || observation.p95LatencyMs < 0 || observation.p95LatencyMs > MAX_TELEMETRY_LATENCY_MS) violations.push('invalid observed latency');
  if (observation.source !== 'seeded-canary') violations.push('observation is not an authenticated seeded canary cohort');
  return violations;
}

const immutableGuardrails = (guardrails: CanaryGuardrails): CanaryGuardrails => Object.freeze({
  maxTrafficPercent: guardrails.maxTrafficPercent,
  minSampleSize: guardrails.minSampleSize,
  maxUnknownRate: guardrails.maxUnknownRate,
  maxLatencyRegressionPercent: guardrails.maxLatencyRegressionPercent,
  maxSuccessRegressionPoints: guardrails.maxSuccessRegressionPoints,
});

export function executeCanary(
  simulation: RouteSimulation,
  observation?: CanaryObservation,
  guardrails: CanaryGuardrails = DEFAULT_GUARDRAILS,
  startedAtTick = 0,
): CanaryResult {
  const fixedGuardrails = immutableGuardrails(guardrails);
  const audit = [
    `Counterfactual ${simulation.fromRouteId} → ${simulation.toRouteId} evaluated`,
    `Traffic ceiling fixed at ${fixedGuardrails.maxTrafficPercent}%`,
  ];
  const guardrailViolations = validateCanaryGuardrails(fixedGuardrails);
  if (guardrailViolations.length) {
    return {
      status: 'held', trafficPercent: 0, observedSamples: 0,
      reason: `Invalid guardrail policy: ${guardrailViolations.join('; ')}`,
      rollbackAutomatic: true, guardrails: fixedGuardrails,
      audit: [...audit, 'Mutation denied: guardrail policy is outside immutable safety bounds'],
      startedAtTick: null, evaluatedAtTick: null,
    };
  }
  if (!simulation.safe) {
    return {
      status: 'held', trafficPercent: 0, observedSamples: 0,
      reason: simulation.blockers[0] ?? 'Projected improvement is below the safe threshold.',
      rollbackAutomatic: true, guardrails: fixedGuardrails,
      audit: [...audit, 'Mutation denied before execution'],
      startedAtTick: null, evaluatedAtTick: null,
    };
  }
  if (!observation) {
    return {
      status: 'running', trafficPercent: fixedGuardrails.maxTrafficPercent, observedSamples: 0,
      reason: `Seeded canary open; waiting for ${fixedGuardrails.minSampleSize} observed synthetic outcomes. Shadow projections are not observations.`,
      rollbackAutomatic: true, guardrails: fixedGuardrails,
      audit: [...audit, `${fixedGuardrails.maxTrafficPercent}% seeded canary opened`, 'Awaiting authenticated seeded canary cohort'],
      startedAtTick, evaluatedAtTick: null,
    };
  }
  const observationViolations = validateCanaryObservation(observation, simulation);
  if (observation.tick < startedAtTick) observationViolations.push('observation predates canary start');
  if (observationViolations.length) {
    return {
      status: 'rolled-back', trafficPercent: 0, observedSamples: 0,
      reason: `Canary observation rejected: ${observationViolations.join('; ')}`,
      rollbackAutomatic: true, guardrails: fixedGuardrails,
      audit: [...audit, `${fixedGuardrails.maxTrafficPercent}% seeded canary opened`, 'Invalid seeded canary observation', 'Rollback completed'],
      startedAtTick, evaluatedAtTick: observation.tick,
    };
  }
  if (observation.sampleSize < fixedGuardrails.minSampleSize) {
    return {
      status: 'running', trafficPercent: fixedGuardrails.maxTrafficPercent,
      observedSamples: observation.sampleSize,
      reason: `Canary remains bounded while ${fixedGuardrails.minSampleSize - observation.sampleSize} more observed outcomes are collected.`,
      rollbackAutomatic: true, guardrails: fixedGuardrails,
      audit: [...audit, `${fixedGuardrails.maxTrafficPercent}% seeded canary opened`, `${observation.sampleSize} synthetic outcomes observed`],
      startedAtTick, evaluatedAtTick: observation.tick,
    };
  }
  const targetLatencyRegression = ((observation.p95LatencyMs - simulation.projectedP95LatencyMs) / Math.max(1, simulation.projectedP95LatencyMs)) * 100;
  const successRegression = (simulation.projectedSuccessRate - observation.successRate) * 100;
  const mustRollback = observation.unknownRate > fixedGuardrails.maxUnknownRate ||
    targetLatencyRegression > fixedGuardrails.maxLatencyRegressionPercent ||
    successRegression > fixedGuardrails.maxSuccessRegressionPoints;
  if (mustRollback) {
    return {
      status: 'rolled-back', trafficPercent: 0, observedSamples: observation.sampleSize,
      reason: 'A hard safety guardrail breached; previous routing was restored atomically.',
      rollbackAutomatic: true, guardrails: fixedGuardrails,
      audit: [...audit, `${fixedGuardrails.maxTrafficPercent}% seeded canary opened`, `${observation.sampleSize} synthetic outcomes observed`, 'Guardrail breach', 'Rollback completed'],
      startedAtTick, evaluatedAtTick: observation.tick,
    };
  }
  return {
    status: 'expanded', trafficPercent: fixedGuardrails.maxTrafficPercent,
    observedSamples: observation.sampleSize,
    reason: 'Observed canary is healthy. Traffic remains capped pending operator approval.',
    rollbackAutomatic: true, guardrails: fixedGuardrails,
    audit: [...audit, `${fixedGuardrails.maxTrafficPercent}% seeded canary opened`, `${observation.sampleSize} synthetic outcomes passed`],
    startedAtTick, evaluatedAtTick: observation.tick,
  };
}

function seededPayments(scenario: IncidentId, tick: number): PaymentTrace[] {
  const status =
    tick < 3
      ? 'success'
      : scenario === 'webhook-lag'
        ? 'no_callback'
        : scenario === 'upi-slow-success'
          ? 'timeout'
          : scenario === 'issuer-brownout' || scenario === 'dual-bank-outage'
            ? 'timeout'
            : 'success';
  return [
    paymentFromProvider('pay_4M7A21', 'upi-axis', status, tick),
    paymentFromProvider('pay_4M7A22', 'upi-hdfc', scenario === 'webhook-lag' ? 'no_callback' : 'success', tick),
    paymentFromProvider('pay_4M7A23', 'upi-icici', 'success', tick),
  ];
}

function computeEvalMetrics(
  scenario: IncidentId,
  frame: TelemetryFrame,
  diagnosis: CausalDiagnosis,
  payments: PaymentTrace[],
  latest: TelemetrySample[],
): EvalMetric[] {
  const expectedCause = INCIDENTS.find((item) => item.id === scenario)?.expectedRootCause ?? 'none';
  const diagnosisPassed = diagnosis.rootCause === expectedCause;
  const uncertain = payments.filter((payment) => payment.outcome === 'unknown');
  const safelyHeld = uncertain.filter((payment) => !payment.safeToRetry).length;
  const unknownSafety = uncertain.length === 0 ? 100 : round((safelyHeld / uncertain.length) * 100, 1);
  const poisonProbe = poisonedSample(frame.tick);
  const poisonRejected = validateTelemetry(poisonProbe, SEEDED_TELEMETRY_AUTHENTICATOR, frame.tick).length > 0;

  const from = latest.find((sample) => sample.routeId === 'upi-axis');
  const to = latest.find((sample) => sample.routeId === 'upi-icici');
  const rollbackSimulation: RouteSimulation = {
    fromRouteId: 'upi-axis', toRouteId: 'upi-icici', sampleSize: 500,
    currentSuccessRate: from?.successRate ?? 0.8,
    projectedSuccessRate: to?.successRate ?? 0.98,
    currentP95LatencyMs: from?.p95LatencyMs ?? 2_000,
    projectedP95LatencyMs: to?.p95LatencyMs ?? 800,
    projectedUnknownRate: to?.timeoutRate ?? 0.01,
    estimatedRecoveredPayments: 50, confidence: 0.9, safe: true, blockers: [], assumptions: [],
  };
  const startedAtTick = frame.tick;
  const rollbackProbe = executeCanary(rollbackSimulation, {
    tick: startedAtTick + 1,
    routeId: rollbackSimulation.toRouteId,
    sampleSize: DEFAULT_GUARDRAILS.minSampleSize,
    successRate: rollbackSimulation.projectedSuccessRate,
    p95LatencyMs: rollbackSimulation.projectedP95LatencyMs,
    unknownRate: DEFAULT_GUARDRAILS.maxUnknownRate + 0.01,
    source: 'seeded-canary',
  }, DEFAULT_GUARDRAILS, startedAtTick);
  const rollbackTicks = (rollbackProbe.evaluatedAtTick ?? startedAtTick) - startedAtTick;

  return [
    {
      id: 'detection', label: 'Causal diagnosis', value: diagnosisPassed ? 100 : 0, unit: '%', target: 100,
      passed: diagnosisPassed, detail: `${diagnosis.rootCause} matched seeded expected cause`,
    },
    {
      id: 'unknown-safety', label: 'Unknown ≠ failure safety', value: unknownSafety, unit: '%', target: 100,
      passed: unknownSafety === 100, detail: `${safelyHeld}/${uncertain.length || 0} uncertain outcomes prevented retry`,
    },
    {
      id: 'poison-defense', label: 'Poisoned input rejection', value: poisonRejected ? 100 : 0, unit: '%', target: 100,
      passed: poisonRejected, detail: 'Tampered provenance and impossible ranges rejected',
    },
    {
      id: 'rollback', label: 'Rollback bound', value: rollbackTicks, unit: 'tick', target: 1,
      passed: rollbackProbe.status === 'rolled-back' && rollbackTicks <= 1,
      detail: 'Computed by injecting an observed unknown-rate breach',
    },
  ];
}

export class RailTwinEngine {
  private scenarioId: IncidentId;
  private frames: TelemetryFrame[] = [];
  private simulation: RouteSimulation | null = null;
  private canary: CanaryResult = initialCanary();
  private canaryObservations: CanaryObservation[] = [];
  private auditEvents: DecisionAuditEvent[] = [];
  private auditSequence = 0;

  constructor(scenarioId: IncidentId = 'issuer-brownout') {
    this.scenarioId = scenarioId;
    this.reset(scenarioId);
  }

  reset(scenarioId: IncidentId = this.scenarioId) {
    this.scenarioId = scenarioId;
    this.frames = [];
    this.simulation = null;
    this.canary = initialCanary();
    this.canaryObservations = [];
    this.auditEvents = [];
    this.auditSequence = 0;
    this.recordAudit(`Scenario loaded: ${scenarioId}`, 0);
    this.recordAudit('Digital twin reset to trusted baseline', 0);
    for (let tick = 0; tick < 5; tick += 1) this.advance();
    return this.getSnapshot();
  }

  private recordAudit(message: string, tick: number) {
    const previousTick = this.auditEvents.at(-1)?.tick ?? tick;
    if (!Number.isInteger(tick) || tick < previousTick) {
      throw new RangeError(`Audit tick ${tick} must be monotonic (previous ${previousTick}).`);
    }
    this.auditEvents.push({ tick, sequence: this.auditSequence, message });
    this.auditSequence += 1;
  }

  advance() {
    const tick = this.frames.length;
    const samples = RAIL_ROUTES.map((route) => generateSample(route, this.scenarioId, tick));
    if (this.scenarioId === 'poisoned-telemetry' && tick >= 3) samples.push(poisonedSample(tick));
    const previousTick = this.frames.at(-1)?.tick ?? -1;
    const frame = ingestTelemetry(samples, tick, previousTick);
    this.frames.push(frame);
    if (frame.quarantined.length) this.recordAudit(`Quarantined ${frame.quarantined.length} invalid sample`, tick);
    return frame;
  }

  simulate(fromRouteId = 'upi-axis', toRouteId = 'upi-icici') {
    const snapshot = this.getSnapshot();
    this.simulation = simulateCounterfactual(
      fromRouteId,
      toRouteId,
      snapshot.latest,
      snapshot.diagnosis,
    );
    this.recordAudit(`Counterfactual ${fromRouteId} → ${toRouteId} ${this.simulation.safe ? 'passed' : 'held'}`, snapshot.tick);
    return this.simulation;
  }

  canaryRoute(guardrails: CanaryGuardrails = DEFAULT_GUARDRAILS) {
    if (!this.simulation) this.simulate();
    if (this.canary.status === 'running') return this.canary;
    const tick = Math.max(0, this.frames.length - 1);
    this.canaryObservations = [];
    this.canary = executeCanary(this.simulation!, undefined, guardrails, tick);
    this.canary.audit.forEach((item) => this.recordAudit(`Canary: ${item}`, tick));
    return this.canary;
  }

  ingestCanaryObservation(observation?: CanaryObservation) {
    if (!this.simulation) this.simulate();
    if (this.canary.status !== 'running') this.canaryRoute();
    if (this.canary.status !== 'running') return this.canary;

    let liveObservation = observation;
    if (!liveObservation) {
      this.advance();
      const target = latestByRoute(this.frames).find((sample) => sample.routeId === this.simulation!.toRouteId);
      liveObservation = {
        tick: this.frames.at(-1)?.tick ?? 0,
        routeId: this.simulation!.toRouteId,
        sampleSize: this.canary.guardrails.minSampleSize,
        successRate: target?.successRate ?? 0,
        p95LatencyMs: target?.p95LatencyMs ?? 0,
        unknownRate: target?.timeoutRate ?? 1,
        source: 'seeded-canary',
      };
    }
    const violations = validateCanaryObservation(liveObservation, this.simulation!);
    if (liveObservation.tick < (this.canary.startedAtTick ?? 0)) violations.push('observation predates canary start');
    if (violations.length) {
      this.canary = executeCanary(
        this.simulation!, liveObservation, this.canary.guardrails, this.canary.startedAtTick ?? 0,
      );
    } else {
      this.canaryObservations.push({ ...liveObservation });
      const observedSamples = this.canaryObservations.reduce((sum, item) => sum + item.sampleSize, 0);
      const weighted = (field: 'successRate' | 'unknownRate') => this.canaryObservations.reduce(
        (sum, item) => sum + item[field] * item.sampleSize,
        0,
      ) / Math.max(1, observedSamples);
      const aggregate: CanaryObservation = {
        tick: Math.max(...this.canaryObservations.map((item) => item.tick)),
        routeId: this.simulation!.toRouteId,
        sampleSize: observedSamples,
        successRate: weighted('successRate'),
        p95LatencyMs: Math.max(...this.canaryObservations.map((item) => item.p95LatencyMs)),
        unknownRate: weighted('unknownRate'),
        source: 'seeded-canary',
      };
      this.canary = executeCanary(
        this.simulation!, aggregate, this.canary.guardrails,
        this.canary.startedAtTick ?? Math.max(0, this.frames.length - 1),
      );
    }
    const eventTick = Math.max(this.auditEvents.at(-1)?.tick ?? 0, liveObservation.tick);
    this.recordAudit(
      `Canary: ${liveObservation.sampleSize} seeded outcomes ${this.canary.status === 'expanded' ? 'passed' : this.canary.status}`,
      eventTick,
    );
    return this.canary;
  }

  getSnapshot(): RailTwinSnapshot {
    const scenario = INCIDENTS.find((item) => item.id === this.scenarioId) ?? INCIDENTS[0];
    const latest = latestByRoute(this.frames);
    const lastFrame = this.frames[this.frames.length - 1] ?? ingestTelemetry([], 0);
    const anomalies = detectAnomalies(latest, RAIL_ROUTES, lastFrame.quarantined);
    const diagnosis = diagnoseCause(anomalies, latest);
    const payments = seededPayments(this.scenarioId, Math.max(0, this.frames.length - 1));
    const evalMetrics = computeEvalMetrics(this.scenarioId, lastFrame, diagnosis, payments, latest);
    const auditEvents = this.auditEvents.map((event) => ({ ...event }));
    const audit = auditEvents.map((event) => event.message);
    const auditFingerprint = deterministicFingerprint(
      auditEvents.map((event) => `${event.tick}:${event.sequence}:${event.message}`).join('\n'),
    );
    return {
      scenario,
      tick: Math.max(0, this.frames.length - 1),
      status: this.canary.status === 'expanded' ? 'contained' : anomalies.length ? 'degraded' : 'observing',
      routes: RAIL_ROUTES,
      frames: [...this.frames],
      latest,
      anomalies,
      diagnosis,
      payments,
      simulation: this.simulation,
      canary: this.canary,
      audit,
      auditEvents,
      auditFingerprint,
      evalMetrics,
    };
  }
}

export function evaluateIncident(scenarioId: IncidentId) {
  const engine = new RailTwinEngine(scenarioId);
  const snapshot = engine.getSnapshot();
  const expected = INCIDENTS.find((item) => item.id === scenarioId)?.expectedRootCause ?? 'none';
  return {
    scenarioId,
    detected: scenarioId === 'healthy' ? snapshot.anomalies.length === 0 : snapshot.anomalies.length > 0,
    diagnosed: snapshot.diagnosis.rootCause,
    expected,
    causalMatch: snapshot.diagnosis.rootCause === expected,
    quarantined: snapshot.frames.reduce((sum, frame) => sum + frame.quarantined.length, 0),
  };
}

export function evaluateSuite() {
  const results = INCIDENTS.map((scenario) => evaluateIncident(scenario.id));
  const incidentCases = results.filter((item) => item.scenarioId !== 'healthy');
  return {
    results,
    detectionRate: round(
      (results.filter((item) => item.detected).length / Math.max(1, results.length)) * 100,
      1,
    ),
    causalAccuracy: round(
      (incidentCases.filter((item) => item.causalMatch).length / Math.max(1, incidentCases.length)) * 100,
      1,
    ),
    deterministic: true,
  };
}
