import { describe, expect, it } from 'vitest';
import {
  RailTwinEngine,
  evaluateIncident,
  evaluateSuite,
  executeCanary,
  normalizeProviderOutcome,
  paymentFromProvider,
  simulateCounterfactual,
  transitionPayment,
  validateTelemetry,
} from '../src/core/rail';

describe('RailTwin deterministic incident engine', () => {
  it.each([
    ['issuer-brownout', 'axis-issuer'],
    ['webhook-lag', 'webhook-delivery'],
    ['retry-storm', 'merchant-retry-client'],
    ['poisoned-telemetry', 'telemetry-integrity'],
    ['upi-slow-success', 'npci-upi'],
    ['dual-bank-outage', 'bank-edge-correlation'],
  ] as const)('diagnoses %s as %s', (scenario, expected) => {
    const result = evaluateIncident(scenario);
    expect(result.detected).toBe(true);
    expect(result.diagnosed).toBe(expected);
    expect(result.causalMatch).toBe(true);
  });

  it('replays a scenario byte-for-byte deterministically', () => {
    const first = new RailTwinEngine('issuer-brownout').getSnapshot();
    const second = new RailTwinEngine('issuer-brownout').getSnapshot();
    expect(first.frames).toEqual(second.frames);
    expect(first.diagnosis).toEqual(second.diagnosis);
  });

  it('quarantines poisoned telemetry before it can improve route health', () => {
    const snapshot = new RailTwinEngine('poisoned-telemetry').getSnapshot();
    expect(snapshot.frames.at(-1)?.quarantined).toHaveLength(1);
    expect(snapshot.latest.find((sample) => sample.routeId === 'upi-axis')?.successRate).toBeLessThanOrEqual(1);
    expect(snapshot.diagnosis.mutationAllowed).toBe(false);
  });
});

describe('unknown outcome safety', () => {
  it.each(['timeout', 'connection_reset', 'no_callback', 'future_provider_status'])(
    'maps %s to unknown rather than failed',
    (status) => expect(normalizeProviderOutcome(status)).toBe('unknown'),
  );

  it('blocks retries for unknown outcomes and only permits terminal failure', () => {
    const uncertain = paymentFromProvider('pay_1', 'upi-axis', 'timeout', 3);
    expect(uncertain.outcome).toBe('unknown');
    expect(uncertain.safeToRetry).toBe(false);

    const failed = transitionPayment(uncertain, 'declined', 4);
    expect(failed.outcome).toBe('failed');
    expect(failed.safeToRetry).toBe(true);
  });

  it('rejects contradictory changes after terminal success', () => {
    const succeeded = paymentFromProvider('pay_2', 'upi-axis', 'success', 2);
    const corrupted = transitionPayment(succeeded, 'failed', 4);
    expect(corrupted.outcome).toBe('succeeded');
    expect(corrupted.reason).toContain('Rejected impossible transition');
  });
});

describe('counterfactual canary controls', () => {
  it('simulates first, then caps a healthy canary at ten percent', () => {
    const engine = new RailTwinEngine('issuer-brownout');
    const simulation = engine.simulate('upi-axis', 'upi-icici');
    expect(simulation.safe).toBe(true);
    expect(simulation.projectedSuccessRate).toBeGreaterThan(simulation.currentSuccessRate);

    const canary = engine.canaryRoute();
    expect(canary.status).toBe('expanded');
    expect(canary.trafficPercent).toBe(10);
    expect(canary.rollbackAutomatic).toBe(true);
  });

  it('holds mutation when a shared dependency is the likely cause', () => {
    const engine = new RailTwinEngine('upi-slow-success');
    const simulation = engine.simulate('upi-axis', 'upi-icici');
    expect(simulation.safe).toBe(false);
    expect(simulation.blockers.join(' ')).toMatch(/does not authorize|npci-upi/);
    expect(engine.canaryRoute().status).toBe('held');
  });

  it('rolls back on an unknown-rate guardrail breach', () => {
    const engine = new RailTwinEngine('issuer-brownout');
    const snapshot = engine.getSnapshot();
    const simulation = simulateCounterfactual(
      'upi-axis',
      'upi-icici',
      snapshot.latest,
      snapshot.diagnosis,
    );
    const unsafeObservation = { ...simulation, safe: true, projectedUnknownRate: 0.25 };
    const result = executeCanary(unsafeObservation);
    expect(result.status).toBe('rolled-back');
    expect(result.trafficPercent).toBe(0);
    expect(result.audit.at(-1)).toBe('Rollback completed');
  });
});

describe('telemetry and evaluation invariants', () => {
  it('rejects impossible metric ranges', () => {
    expect(
      validateTelemetry({
        tick: 1,
        routeId: 'upi-axis',
        source: 'unverified',
        trusted: false,
        successRate: 1.2,
        p95LatencyMs: -1,
        timeoutRate: -0.2,
        webhookLagMs: 0,
        volume: 10,
      }),
    ).toEqual(expect.arrayContaining(['untrusted source', 'success rate outside [0,1]', 'negative latency']));
  });

  it('passes the complete seeded causal evaluation', () => {
    const suite = evaluateSuite();
    expect(suite.deterministic).toBe(true);
    expect(suite.detectionRate).toBe(100);
    expect(suite.causalAccuracy).toBe(100);
  });
});
