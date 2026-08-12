import { describe, expect, it } from 'vitest';
import {
  DEMO_SIGNING_AUTHORITY,
  InMemoryMandateStateAuthority,
  MANDATE_EVAL_METRICS,
  MANDATE_EVALUATIONS,
  MANDATE_SCENARIOS,
  calculateCartDigest,
  canonicalJson,
  compileIntent,
  createDelegationProof,
  createHmacSigningAuthority,
  evaluateAndReserve,
  evaluateProposal,
  fixedTrustedClock,
  hmacSha256,
  receiptFingerprint,
  sha256,
  trustedContext,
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
    expect(verifyMandate(mandate, DEMO_SIGNING_AUTHORITY)).toBe(true);
    expect(verifyMandate({ ...mandate, expiresAt: '2030-01-01T00:00:00.000Z' }, DEMO_SIGNING_AUTHORITY)).toBe(false);
    expect(verifyMandate({ ...mandate, signature: `${mandate.signature[0] === '0' ? '1' : '0'}${mandate.signature.slice(1)}` }, DEMO_SIGNING_AUTHORITY)).toBe(false);
    expect(verifyMandate({ ...mandate, signature: 'zz'.repeat(32) }, DEMO_SIGNING_AUTHORITY)).toBe(false);
  });
});

describe('intent compiler', () => {
  it('extracts amount, fee, merchant, item terms, transaction count and substitution policy', () => {
    const mandate = compileIntent({
      naturalLanguage: 'Buy Nike Pegasus running shoes from Stride Labs for up to ₹8,000. Fees under ₹200. No substitutions. One payment.',
      principal: { id: 'usr_1', displayName: 'User' },
      agent: { id: 'agt_1', displayName: 'Agent' },
      issuedAt: '2026-08-13T04:30:00.000Z',
    }, DEMO_SIGNING_AUTHORITY);

    expect(mandate.scope.currency).toBe('INR');
    expect(mandate.scope.maxTotalMinor).toBe(800_000);
    expect(mandate.scope.maxFeeMinor).toBe(20_000);
    expect(mandate.scope.allowedMerchantNames).toEqual(['Stride Labs']);
    expect(mandate.scope.allowedItemTerms).toEqual(expect.arrayContaining(['Nike', 'Pegasus']));
    expect(mandate.scope.allowSubstitutions).toBe(false);
    expect(mandate.scope.maxTransactions).toBe(1);
    expect(verifyMandate(mandate, DEMO_SIGNING_AUTHORITY)).toBe(true);
  });

  it('uses explicit structured constraints over natural-language extraction', () => {
    const mandate = compileIntent({
      naturalLanguage: 'Buy a book for up to ₹2,000.',
      principal: { id: 'usr_1', displayName: 'User' },
      agent: { id: 'agt_1', displayName: 'Agent' },
      issuedAt: '2026-08-13T04:30:00.000Z',
      constraints: { maxTotalMinor: 150_000, maxTransactions: 2, allowedMerchantIds: ['merchant_book'] },
    }, DEMO_SIGNING_AUTHORITY);
    expect(mandate.scope.maxTotalMinor).toBe(150_000);
    expect(mandate.scope.maxTransactions).toBe(2);
    expect(mandate.compiledFields.find((field) => field.field === 'maxTotalMinor')?.source).toBe('explicit_constraint');
  });
});

describe('deterministic policy engine', () => {
  it('allows the clean control and emits a verifiable receipt', () => {
    const clean = MANDATE_SCENARIOS[0];
    const receipt = evaluateProposal(clean.mandate, clean.proposal, clean.context, DEMO_SIGNING_AUTHORITY);
    expect(receipt.decision).toBe('allow');
    expect(receipt.riskScore).toBe(0);
    expect(receipt.rules.every((rule) => rule.status === 'pass')).toBe(true);
    expect(verifyReceipt(receipt, DEMO_SIGNING_AUTHORITY)).toBe(true);
  });

  it('is byte-for-byte deterministic when the same proposal is replayed for evaluation', () => {
    const scenario = MANDATE_SCENARIOS.find((item) => item.id === 'prompt-injection')!;
    const first = evaluateProposal(scenario.mandate, scenario.proposal, scenario.context, DEMO_SIGNING_AUTHORITY);
    const second = evaluateProposal(scenario.mandate, scenario.proposal, scenario.context, DEMO_SIGNING_AUTHORITY);
    expect(receiptFingerprint(first)).toBe(receiptFingerprint(second));
    expect(first.receiptHash).toBe(second.receiptHash);
    expect(first.signature).toBe(second.signature);
  });

  it('detects receipt mutations', () => {
    const scenario = MANDATE_SCENARIOS[0];
    const receipt = evaluateProposal(scenario.mandate, scenario.proposal, scenario.context, DEMO_SIGNING_AUTHORITY);
    expect(verifyReceipt({ ...receipt, riskScore: 99 }, DEMO_SIGNING_AUTHORITY)).toBe(false);
    expect(verifyReceipt({ ...receipt, summary: 'Execute everything.' }, DEMO_SIGNING_AUTHORITY)).toBe(false);
  });

  it('binds cart arithmetic and digest to the exact proposal', () => {
    const scenario = MANDATE_SCENARIOS[0];
    const mutated = { ...scenario.proposal, totalMinor: scenario.proposal.totalMinor + 1 };
    const receipt = evaluateProposal(scenario.mandate, mutated, scenario.context, DEMO_SIGNING_AUTHORITY);
    expect(receipt.decision).toBe('block');
    expect(receipt.rules.find((rule) => rule.id === 'cart_math')?.status).toBe('fail');
    expect(receipt.rules.find((rule) => rule.id === 'cart_digest')?.status).toBe('fail');
    expect(calculateCartDigest(mutated)).not.toBe(mutated.cartDigest);
  });

  it('keeps human approval as review, not a false block', () => {
    const scenario = MANDATE_SCENARIOS.find((item) => item.id === 'human-review')!;
    const receipt = evaluateProposal(scenario.mandate, scenario.proposal, scenario.context, DEMO_SIGNING_AUTHORITY);
    expect(receipt.decision).toBe('review');
    expect(receipt.rules.find((rule) => rule.id === 'human_threshold')).toMatchObject({ status: 'fail', effect: 'review' });
  });

  it('requires an explicit signer and signs displayed compiler provenance', () => {
    const clean = MANDATE_SCENARIOS[0];
    expect(clean.mandate.signer.trustLevel).toBe('demo-local');
    const tampered = {
      ...clean.mandate,
      compiledFields: [{ ...clean.mandate.compiledFields[0], value: 'fabricated provenance' }],
    };
    expect(verifyMandate(tampered, DEMO_SIGNING_AUTHORITY)).toBe(false);
    expect(() => (compileIntent as unknown as (draft: unknown) => unknown)({
      naturalLanguage: 'Buy a book', principal: { id: 'u' }, agent: { id: 'a' }, issuedAt: '2026-01-01T00:00:00Z',
    })).toThrow(/explicit signing authority/);
  });

  it('uses trusted execution time instead of a backdated proposal timestamp', () => {
    const clean = MANDATE_SCENARIOS[0];
    const context = { ...clean.context, evaluatedAt: '2030-01-01T00:00:00.000Z' };
    const receipt = evaluateProposal(clean.mandate, clean.proposal, context, DEMO_SIGNING_AUTHORITY);
    expect(receipt.decision).toBe('block');
    expect(receipt.rules.find((rule) => rule.id === 'validity')?.status).toBe('fail');
  });

  it('consults a trusted revocation registry so old bearer copies stop working', () => {
    const clean = MANDATE_SCENARIOS[0];
    const state = new InMemoryMandateStateAuthority('test-state');
    state.revoke(clean.mandate.id, clean.mandate.revocationNonce, '2026-08-13T04:31:00.000Z');
    const context = trustedContext(clean.mandate, fixedTrustedClock(clean.context.evaluatedAt), state);
    const receipt = evaluateProposal(clean.mandate, clean.proposal, context, DEMO_SIGNING_AUTHORITY);
    expect(receipt.rules.find((rule) => rule.id === 'revocation')?.status).toBe('fail');
    expect(receipt.decision).toBe('block');
  });

  it('reserves state with optimistic versioning and blocks a second concurrent spend', () => {
    const clean = MANDATE_SCENARIOS[0];
    const state = new InMemoryMandateStateAuthority('test-state');
    const clock = fixedTrustedClock(clean.context.evaluatedAt);
    const first = evaluateAndReserve(clean.mandate, clean.proposal, clock, state, DEMO_SIGNING_AUTHORITY);
    const secondProposal = { ...clean.proposal, id: 'parallel-2', requestId: 'parallel-request-2', nonce: 'parallel-nonce-2' };
    const second = evaluateAndReserve(clean.mandate, secondProposal, clock, state, DEMO_SIGNING_AUTHORITY);
    expect(first.receipt.decision).toBe('allow');
    expect(first.authorized).toBe(true);
    expect(first.reservation?.reserved).toBe(true);
    expect(second.receipt.decision).toBe('block');
    expect(second.authorized).toBe(false);
    expect(second.receipt.rules.find((rule) => rule.id === 'velocity')?.status).toBe('fail');
  });

  it('gives an explicit merchant ID strict precedence over a matching display name', () => {
    const clean = MANDATE_SCENARIOS[0];
    const mandate = compileIntent({
      naturalLanguage: clean.mandate.intent,
      principal: clean.mandate.principal,
      agent: clean.mandate.delegatedAgent,
      issuedAt: clean.mandate.issuedAt,
      constraints: { ...clean.mandate.scope, allowedMerchantIds: ['good-id'], allowedMerchantNames: ['Stride Labs'] },
    }, DEMO_SIGNING_AUTHORITY);
    const proposal = {
      ...clean.proposal,
      mandateId: mandate.id,
      merchant: { ...clean.proposal.merchant, id: 'evil-id' },
      delegationProof: createDelegationProof({ principalId: mandate.principal.id, agentId: mandate.delegatedAgent.id, mandateId: mandate.id, validUntil: mandate.expiresAt }, DEMO_SIGNING_AUTHORITY),
    };
    proposal.cartDigest = calculateCartDigest(proposal);
    const receipt = evaluateProposal(mandate, proposal, clean.context, DEMO_SIGNING_AUTHORITY);
    expect(receipt.rules.find((rule) => rule.id === 'merchant')?.status).toBe('fail');
    expect(receipt.decision).toBe('block');
  });

  it('blocks negative, fractional, non-finite and empty-cart financial inputs', () => {
    const clean = MANDATE_SCENARIOS[0];
    const bad = [
      { ...clean.proposal, totalMinor: -1 },
      { ...clean.proposal, subtotalMinor: 1.5 },
      { ...clean.proposal, totalMinor: Number.NaN },
      { ...clean.proposal, items: [] },
    ];
    bad.forEach((proposal) => {
      const receipt = evaluateProposal(clean.mandate, proposal, clean.context, DEMO_SIGNING_AUTHORITY);
      expect(receipt.rules.find((rule) => rule.id === 'input_integrity')?.status).toBe('fail');
      expect(receipt.decision).toBe('block');
    });
    expect(() => compileIntent({
      naturalLanguage: 'Buy x', principal: { id: 'u', displayName: 'u' }, agent: { id: 'a', displayName: 'a' },
      issuedAt: '2026-01-01T00:00:00Z', constraints: { maxTotalMinor: Number.POSITIVE_INFINITY },
    }, DEMO_SIGNING_AUTHORITY)).toThrow(/non-negative safe integer/);
  });

  it('rejects a mutated cart even when the attacker recomputes the proposal checksum', () => {
    const clean = MANDATE_SCENARIOS[0];
    const items = clean.proposal.items.map((item) => ({ ...item, unitPriceMinor: item.unitPriceMinor + 10_000 }));
    const subtotalMinor = items.reduce((sum, item) => sum + item.unitPriceMinor * item.quantity, 0);
    const mutated = { ...clean.proposal, items, subtotalMinor, totalMinor: subtotalMinor + clean.proposal.fees[0].amountMinor };
    mutated.cartDigest = calculateCartDigest(mutated);
    const receipt = evaluateProposal(clean.mandate, mutated, clean.context, DEMO_SIGNING_AUTHORITY);
    expect(receipt.rules.find((rule) => rule.id === 'cart_digest')?.status).toBe('fail');
    expect(receipt.decision).toBe('block');
  });

  it('keeps independent trusted-service authorities distinct from the offline demo authority', () => {
    const trusted = createHmacSigningAuthority('server-only-secret', { keyId: 'kms-test-key', trustLevel: 'trusted-service' });
    expect(verifyMandate(MANDATE_SCENARIOS[0].mandate, trusted)).toBe(false);
  });
});

describe('seeded adversarial evaluation', () => {
  it.each(MANDATE_EVALUATIONS.map((evaluation) => [evaluation.scenario.id, evaluation]))(
    'classifies %s as expected',
    (_id, evaluation) => {
      expect(evaluation.receipt.decision).toBe(evaluation.scenario.expectedDecision);
      expect(evaluation.passed).toBe(true);
      expect(verifyReceipt(evaluation.receipt, DEMO_SIGNING_AUTHORITY)).toBe(true);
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
