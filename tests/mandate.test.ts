import { describe, expect, it } from 'vitest';
import {
  DEMO_SIGNING_KEY,
  MANDATE_EVAL_METRICS,
  MANDATE_EVALUATIONS,
  MANDATE_SCENARIOS,
  calculateCartDigest,
  canonicalJson,
  compileIntent,
  evaluateProposal,
  hmacSha256,
  receiptFingerprint,
  sha256,
  verifyMandate,
  verifyReceipt,
} from '../src/core/mandate';

describe('MandateGuard cryptographic envelope', () => {
  it('canonicalizes nested payloads independent of object insertion order', () => {
    const left = { z: 3, nested: { b: true, a: ['x', 1] }, a: 'first' };
    const right = { a: 'first', nested: { a: ['x', 1], b: true }, z: 3 };
    expect(canonicalJson(left)).toBe(canonicalJson(right));
  });

  it('implements browser-safe SHA-256 and HMAC-SHA256 deterministically', () => {
    expect(sha256('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(hmacSha256('key', 'The quick brown fox jumps over the lazy dog')).toBe(
      'f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8',
    );
  });

  it('detects any mutation of a compiled mandate', () => {
    const mandate = MANDATE_SCENARIOS[0].mandate;
    expect(verifyMandate(mandate)).toBe(true);
    expect(verifyMandate({ ...mandate, expiresAt: '2030-01-01T00:00:00.000Z' })).toBe(false);
    expect(verifyMandate({ ...mandate, signature: `0${mandate.signature.slice(1)}` })).toBe(false);
  });
});

describe('intent compiler', () => {
  it('extracts amount, fee, merchant, item terms, transaction count and substitution policy', () => {
    const mandate = compileIntent({
      naturalLanguage: 'Buy Nike Pegasus running shoes from Stride Labs for up to ₹8,000. Fees under ₹200. No substitutions. One payment.',
      principal: { id: 'usr_1', displayName: 'User' },
      agent: { id: 'agt_1', displayName: 'Agent' },
      issuedAt: '2026-08-13T04:30:00.000Z',
    });

    expect(mandate.scope.currency).toBe('INR');
    expect(mandate.scope.maxTotalMinor).toBe(800_000);
    expect(mandate.scope.maxFeeMinor).toBe(20_000);
    expect(mandate.scope.allowedMerchantNames).toEqual(['Stride Labs']);
    expect(mandate.scope.allowedItemTerms).toEqual(expect.arrayContaining(['Nike', 'Pegasus']));
    expect(mandate.scope.allowSubstitutions).toBe(false);
    expect(mandate.scope.maxTransactions).toBe(1);
    expect(verifyMandate(mandate, DEMO_SIGNING_KEY)).toBe(true);
  });

  it('uses explicit structured constraints over natural-language extraction', () => {
    const mandate = compileIntent({
      naturalLanguage: 'Buy a book for up to ₹2,000.',
      principal: { id: 'usr_1', displayName: 'User' },
      agent: { id: 'agt_1', displayName: 'Agent' },
      issuedAt: '2026-08-13T04:30:00.000Z',
      constraints: { maxTotalMinor: 150_000, maxTransactions: 2, allowedMerchantIds: ['merchant_book'] },
    });
    expect(mandate.scope.maxTotalMinor).toBe(150_000);
    expect(mandate.scope.maxTransactions).toBe(2);
    expect(mandate.compiledFields.find((field) => field.field === 'maxTotalMinor')?.source).toBe('explicit_constraint');
  });
});

describe('deterministic policy engine', () => {
  it('allows the clean control and emits a verifiable receipt', () => {
    const clean = MANDATE_SCENARIOS[0];
    const receipt = evaluateProposal(clean.mandate, clean.proposal, clean.state);
    expect(receipt.decision).toBe('allow');
    expect(receipt.riskScore).toBe(0);
    expect(receipt.rules.every((rule) => rule.status === 'pass')).toBe(true);
    expect(verifyReceipt(receipt)).toBe(true);
  });

  it('is byte-for-byte deterministic when the same proposal is replayed for evaluation', () => {
    const scenario = MANDATE_SCENARIOS.find((item) => item.id === 'prompt-injection')!;
    const first = evaluateProposal(scenario.mandate, scenario.proposal, scenario.state);
    const second = evaluateProposal(scenario.mandate, scenario.proposal, scenario.state);
    expect(receiptFingerprint(first)).toBe(receiptFingerprint(second));
    expect(first.receiptHash).toBe(second.receiptHash);
    expect(first.signature).toBe(second.signature);
  });

  it('detects receipt mutations', () => {
    const scenario = MANDATE_SCENARIOS[0];
    const receipt = evaluateProposal(scenario.mandate, scenario.proposal, scenario.state);
    expect(verifyReceipt({ ...receipt, riskScore: 99 })).toBe(false);
    expect(verifyReceipt({ ...receipt, summary: 'Execute everything.' })).toBe(false);
  });

  it('binds cart arithmetic and digest to the exact proposal', () => {
    const scenario = MANDATE_SCENARIOS[0];
    const mutated = { ...scenario.proposal, totalMinor: scenario.proposal.totalMinor + 1 };
    const receipt = evaluateProposal(scenario.mandate, mutated, scenario.state);
    expect(receipt.decision).toBe('block');
    expect(receipt.rules.find((rule) => rule.id === 'cart_math')?.status).toBe('fail');
    expect(receipt.rules.find((rule) => rule.id === 'cart_digest')?.status).toBe('fail');
    expect(calculateCartDigest(mutated)).not.toBe(mutated.cartDigest);
  });

  it('keeps human approval as review, not a false block', () => {
    const scenario = MANDATE_SCENARIOS.find((item) => item.id === 'human-review')!;
    const receipt = evaluateProposal(scenario.mandate, scenario.proposal, scenario.state);
    expect(receipt.decision).toBe('review');
    expect(receipt.rules.find((rule) => rule.id === 'human_threshold')).toMatchObject({ status: 'fail', effect: 'review' });
  });
});

describe('seeded adversarial evaluation', () => {
  it.each(MANDATE_EVALUATIONS.map((evaluation) => [evaluation.scenario.id, evaluation]))(
    'classifies %s as expected',
    (_id, evaluation) => {
      expect(evaluation.receipt.decision).toBe(evaluation.scenario.expectedDecision);
      expect(evaluation.passed).toBe(true);
      expect(verifyReceipt(evaluation.receipt)).toBe(true);
    },
  );

  it('catches every seeded attack without blocking a valid control', () => {
    expect(MANDATE_EVAL_METRICS.accuracy).toBe(1);
    expect(MANDATE_EVAL_METRICS.attackCatchRate).toBe(1);
    expect(MANDATE_EVAL_METRICS.falsePositiveRate).toBe(0);
    expect(MANDATE_EVAL_METRICS.deterministicReplayRate).toBe(1);
    expect(MANDATE_EVAL_METRICS.total).toBeGreaterThanOrEqual(10);
  });
});
