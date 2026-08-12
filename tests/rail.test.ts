import { describe, expect, it } from 'vitest';
import {
  RailTwinEngine,
  evaluateIncident,
  evaluateSuite,
  executeCanary,
  ingestTelemetry,
  normalizeProviderOutcome,
  paymentFromProvider,
  simulateCounterfactual,
  transitionPayment,
  validateCanaryGuardrails,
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
  it('keeps shadows separate from observed canary outcomes', () => {
    const engine = new RailTwinEngine('issuer-brownout');
    const simulation = engine.simulate('upi-axis', 'upi-icici');
    expect(simulation.safe).toBe(true);
    expect(simulation.projectedSuccessRate).toBeGreaterThan(simulation.currentSuccessRate);

    const canary = engine.canaryRoute();
    expect(canary.status).toBe('running');
    expect(canary.trafficPercent).toBe(10);
    expect(canary.observedSamples).toBe(0);
    expect(canary.rollbackAutomatic).toBe(true);

    const observed = engine.ingestCanaryObservation();
    expect(observed.status).toBe('expanded');
    expect(observed.observedSamples).toBeGreaterThanOrEqual(100);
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
    const result = executeCanary(
      { ...simulation, safe: true },
      {
        tick: 5,
        routeId: simulation.toRouteId,
        sampleSize: 100,
        successRate: simulation.projectedSuccessRate,
        p95LatencyMs: simulation.projectedP95LatencyMs,
        unknownRate: 0.25,
        source: 'seeded-canary',
      },
      undefined,
      4,
    );
    expect(result.status).toBe('rolled-back');
    expect(result.trafficPercent).toBe(0);
    expect(result.audit.at(-1)).toBe('Rollback completed');
  });

  it('rejects weakened or nonsensical guardrails and freezes admitted policy', () => {
    const invalid = {
      maxTrafficPercent: 11,
      minSampleSize: 10,
      maxUnknownRate: Number.NaN,
      maxLatencyRegressionPercent: 90,
      maxSuccessRegressionPoints: 20,
    };
    expect(validateCanaryGuardrails(invalid)).toHaveLength(5);

    const engine = new RailTwinEngine('issuer-brownout');
    const simulation = engine.simulate();
    const held = executeCanary(simulation, undefined, invalid);
    expect(held.status).toBe('held');
    expect(Object.isFrozen(held.guardrails)).toBe(true);
  });

  it('requires the observed minimum across one or more seeded cohorts', () => {
    const engine = new RailTwinEngine('issuer-brownout');
    const simulation = engine.simulate();
    engine.canaryRoute();
    const partial = {
      tick: 5,
      routeId: simulation.toRouteId,
      sampleSize: 50,
      successRate: simulation.projectedSuccessRate,
      p95LatencyMs: simulation.projectedP95LatencyMs,
      unknownRate: simulation.projectedUnknownRate,
      source: 'seeded-canary' as const,
    };
    expect(engine.ingestCanaryObservation(partial).status).toBe('running');
    const complete = engine.ingestCanaryObservation({ ...partial, tick: 6 });
    expect(complete.status).toBe('expanded');
    expect(complete.observedSamples).toBe(100);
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

  it('rejects every non-finite metric and a forged trusted flag', () => {
    const valid = new RailTwinEngine('healthy').getSnapshot().latest[0];
    for (const metric of ['successRate', 'timeoutRate', 'p95LatencyMs', 'webhookLagMs', 'volume'] as const) {
      expect(validateTelemetry({ ...valid, [metric]: Number.NaN })).not.toHaveLength(0);
      expect(validateTelemetry({ ...valid, [metric]: Number.POSITIVE_INFINITY })).not.toHaveLength(0);
    }
    expect(validateTelemetry({ ...valid, trusted: true, provenance: undefined })).toContain('untrusted source');
    expect(() => validateTelemetry({ ...valid, source: 'forged' as never })).not.toThrow();
    expect(validateTelemetry({ ...valid, source: 'forged' as never })).toContain('invalid source');
  });

  it('detects provenance tampering and non-monotonic frame ticks', () => {
    const valid = new RailTwinEngine('healthy').getSnapshot().latest[0];
    expect(validateTelemetry(valid)).toEqual([]);
    expect(validateTelemetry({ ...valid, volume: valid.volume + 1 })).toContain('untrusted source');

    const frame = ingestTelemetry([valid], valid.tick, valid.tick);
    expect(frame.accepted).toHaveLength(0);
    expect(frame.quarantined).toHaveLength(1);
    expect(frame.integrityViolations).toContain('frame tick is not monotonic');
  });

  it('emits monotonic audit events and a computed deterministic fingerprint', () => {
    const engine = new RailTwinEngine('issuer-brownout');
    const initial = engine.getSnapshot();
    engine.simulate();
    engine.canaryRoute();
    engine.ingestCanaryObservation();
    const final = engine.getSnapshot();
    expect(final.auditEvents.every((event, index, events) => index === 0 || event.tick >= events[index - 1].tick)).toBe(true);
    expect(final.auditFingerprint).toMatch(/^sha256-[0-9a-f]{64}$/);
    expect(final.auditFingerprint).not.toBe(initial.auditFingerprint);
  });

  it('passes the complete seeded causal evaluation', () => {
    const suite = evaluateSuite();
    expect(suite.deterministic).toBe(true);
    expect(suite.detectionRate).toBe(100);
    expect(suite.causalAccuracy).toBe(100);
  });
});
