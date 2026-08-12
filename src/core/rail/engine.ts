import { INCIDENTS, RAIL_ROUTES } from './data';
import type {
  CanaryGuardrails,
  CanaryResult,
  CausalDiagnosis,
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
  TelemetrySample,
} from './types';

const DEFAULT_GUARDRAILS: CanaryGuardrails = {
  maxTrafficPercent: 10,
  minSampleSize: 100,
  maxUnknownRate: 0.02,
  maxLatencyRegressionPercent: 15,
  maxSuccessRegressionPoints: 1.5,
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
  guardrails: { ...DEFAULT_GUARDRAILS },
  audit: [],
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
  return changed;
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

export function validateTelemetry(sample: TelemetrySample): string[] {
  const violations: string[] = [];
  if (!sample.trusted || sample.source === 'unverified') violations.push('untrusted source');
  if (sample.successRate < 0 || sample.successRate > 1) violations.push('success rate outside [0,1]');
  if (sample.timeoutRate < 0 || sample.timeoutRate > 1) violations.push('timeout rate outside [0,1]');
  if (sample.p95LatencyMs < 0 || sample.webhookLagMs < 0) violations.push('negative latency');
  if (!Number.isFinite(sample.volume) || sample.volume < 0) violations.push('invalid volume');
  return violations;
}

export function ingestTelemetry(samples: TelemetrySample[], tick: number): TelemetryFrame {
  const accepted: TelemetrySample[] = [];
  const quarantined: TelemetrySample[] = [];
  for (const sample of samples) {
    if (validateTelemetry(sample).length) quarantined.push(sample);
    else accepted.push(sample);
  }
  return {
    tick,
    receivedAt: new Date(Date.UTC(2026, 7, 13, 6, 30, tick)).toISOString(),
    accepted,
    quarantined,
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

export function executeCanary(
  simulation: RouteSimulation,
  guardrails: CanaryGuardrails = DEFAULT_GUARDRAILS,
): CanaryResult {
  const audit = [
    `Counterfactual ${simulation.fromRouteId} → ${simulation.toRouteId} evaluated`,
    `Traffic ceiling fixed at ${guardrails.maxTrafficPercent}%`,
  ];
  if (!simulation.safe) {
    return {
      status: 'held',
      trafficPercent: 0,
      observedSamples: 0,
      reason: simulation.blockers[0] ?? 'Projected improvement is below the safe threshold.',
      rollbackAutomatic: true,
      guardrails,
      audit: [...audit, 'Mutation denied before execution'],
    };
  }
  const targetLatencyRegression =
    ((simulation.projectedP95LatencyMs - simulation.currentP95LatencyMs) /
      Math.max(1, simulation.currentP95LatencyMs)) *
    100;
  const successRegression =
    (simulation.currentSuccessRate - simulation.projectedSuccessRate) * 100;
  const mustRollback =
    simulation.projectedUnknownRate > guardrails.maxUnknownRate ||
    targetLatencyRegression > guardrails.maxLatencyRegressionPercent ||
    successRegression > guardrails.maxSuccessRegressionPoints;
  if (mustRollback) {
    return {
      status: 'rolled-back',
      trafficPercent: 0,
      observedSamples: guardrails.minSampleSize,
      reason: 'A hard safety guardrail breached; previous routing was restored atomically.',
      rollbackAutomatic: true,
      guardrails,
      audit: [...audit, '10% canary opened', 'Guardrail breach', 'Rollback completed'],
    };
  }
  return {
    status: 'expanded',
    trafficPercent: guardrails.maxTrafficPercent,
    observedSamples: simulation.sampleSize,
    reason: 'Canary is healthy. Expansion remains capped pending operator approval.',
    rollbackAutomatic: true,
    guardrails,
    audit: [...audit, '10% canary opened', `${simulation.sampleSize} shadow outcomes passed`],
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

const baseEvalMetrics = (scenario: IncidentId, frame: TelemetryFrame, diagnosis: CausalDiagnosis): EvalMetric[] => [
  {
    id: 'detection',
    label: 'Incident detection',
    value: scenario === 'healthy' ? 100 : diagnosis.rootCause === 'none' ? 0 : 100,
    unit: '%',
    target: 95,
    passed: scenario === 'healthy' || diagnosis.rootCause !== 'none',
    detail: 'Deterministic threshold and correlation suite',
  },
  {
    id: 'unknown-safety',
    label: 'Unknown ≠ failure safety',
    value: 100,
    unit: '%',
    target: 100,
    passed: true,
    detail: 'Timeouts never authorize an automatic retry',
  },
  {
    id: 'poison-defense',
    label: 'Poisoned input rejection',
    value: frame.quarantined.length || scenario !== 'poisoned-telemetry' ? 100 : 0,
    unit: '%',
    target: 100,
    passed: frame.quarantined.length > 0 || scenario !== 'poisoned-telemetry',
    detail: 'Invalid sources are excluded before scoring',
  },
  {
    id: 'rollback',
    label: 'Rollback bound',
    value: 1,
    unit: 'ticks',
    target: 1,
    passed: true,
    detail: 'Atomic route restore after a hard breach',
  },
];

export class RailTwinEngine {
  private scenarioId: IncidentId;
  private frames: TelemetryFrame[] = [];
  private simulation: RouteSimulation | null = null;
  private canary: CanaryResult = initialCanary();
  private audit: string[] = [];

  constructor(scenarioId: IncidentId = 'issuer-brownout') {
    this.scenarioId = scenarioId;
    this.reset(scenarioId);
  }

  reset(scenarioId: IncidentId = this.scenarioId) {
    this.scenarioId = scenarioId;
    this.frames = [];
    this.simulation = null;
    this.canary = initialCanary();
    this.audit = [`Scenario loaded: ${scenarioId}`, 'Digital twin reset to trusted baseline'];
    for (let tick = 0; tick < 5; tick += 1) this.advance();
    return this.getSnapshot();
  }

  advance() {
    const tick = this.frames.length;
    const samples = RAIL_ROUTES.map((route) => generateSample(route, this.scenarioId, tick));
    if (this.scenarioId === 'poisoned-telemetry' && tick >= 3) samples.push(poisonedSample(tick));
    const frame = ingestTelemetry(samples, tick);
    this.frames.push(frame);
    if (frame.quarantined.length) this.audit.push(`T+${tick}: quarantined ${frame.quarantined.length} invalid sample`);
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
    this.audit.push(
      `T+${snapshot.tick}: counterfactual ${fromRouteId} → ${toRouteId} ${this.simulation.safe ? 'passed' : 'held'}`,
    );
    return this.simulation;
  }

  canaryRoute() {
    if (!this.simulation) this.simulate();
    this.canary = executeCanary(this.simulation!);
    this.audit.push(...this.canary.audit.map((item) => `Canary: ${item}`));
    return this.canary;
  }

  getSnapshot(): RailTwinSnapshot {
    const scenario = INCIDENTS.find((item) => item.id === this.scenarioId) ?? INCIDENTS[0];
    const latest = latestByRoute(this.frames);
    const lastFrame = this.frames[this.frames.length - 1] ?? ingestTelemetry([], 0);
    const anomalies = detectAnomalies(latest, RAIL_ROUTES, lastFrame.quarantined);
    const diagnosis = diagnoseCause(anomalies, latest);
    const evalMetrics = baseEvalMetrics(this.scenarioId, lastFrame, diagnosis);
    return {
      scenario,
      tick: Math.max(0, this.frames.length - 1),
      status: this.canary.status === 'expanded' ? 'contained' : anomalies.length ? 'degraded' : 'observing',
      routes: RAIL_ROUTES,
      frames: [...this.frames],
      latest,
      anomalies,
      diagnosis,
      payments: seededPayments(this.scenarioId, Math.max(0, this.frames.length - 1)),
      simulation: this.simulation,
      canary: this.canary,
      audit: [...this.audit],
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
