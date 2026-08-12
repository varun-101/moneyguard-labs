import { describe, expect, it } from 'vitest';
import {
  buildSeededProofRecon,
  clusterExceptions,
  createProposedJournal,
  createReversalJournal,
  evidenceHash,
  linkPostedReversal,
  reconcileRecords,
  TemporalFinanceGraph,
  transitionJournal,
  type FinanceEdge,
  type FinanceEvidence,
  type FinanceNode,
  type ProposedJournal,
  type ReconcileRecord,
  type ReconException,
} from '../src/core/recon';

describe('temporal finance graph', () => {
  it('traces every paise across bank, fee, GST, and TDS leaves', () => {
    const snapshot = buildSeededProofRecon();
    const trace = snapshot.graph.traceEveryRupee('ord-7841', '2026-08-12T23:59:59.000Z');

    expect(trace.sourceAmountPaise).toBe(1_250_000);
    expect(trace.accountedPaise).toBe(1_250_000);
    expect(trace.unaccountedPaise).toBe(0);
    expect(trace.coverageBps).toBe(10_000);
    expect(trace.leaves.map((leaf) => leaf.kind).sort()).toEqual(['bank_entry', 'fee', 'tax', 'tax']);
    expect(trace.leaves.reduce((sum, leaf) => sum + leaf.amountPaise, 0)).toBe(1_250_000);
    expect(trace.leaves.every((leaf) => leaf.evidenceIds.length > 0)).toBe(true);
  });

  it('preserves unexplained money at an earlier as-of boundary', () => {
    const snapshot = buildSeededProofRecon();
    const trace = snapshot.graph.traceEveryRupee('ord-7841', '2026-08-12T04:00:00.000Z');

    expect(trace.accountedPaise).toBe(32_000);
    expect(trace.unaccountedPaise).toBe(1_218_000);
    expect(trace.leaves.some((leaf) => leaf.kind === 'unallocated' && leaf.nodeId === 'set-9302')).toBe(true);
  });

  it('is immutable and has a stable fingerprint independent of input ordering', () => {
    const nodes: FinanceNode[] = [
      { id: 'b', kind: 'bank_entry', label: 'Bank', amountPaise: 100, currency: 'INR', occurredAt: '2026-01-01T00:00:01.000Z' },
      { id: 'a', kind: 'payment_attempt', label: 'Payment', amountPaise: 100, currency: 'INR', occurredAt: '2026-01-01T00:00:00.000Z' },
    ];
    const edges: FinanceEdge[] = [
      { id: 'e', from: 'a', to: 'b', kind: 'flow', amountPaise: 100, recordedAt: '2026-01-01T00:00:01.000Z', evidenceIds: [], label: 'credited' },
    ];
    const forward = new TemporalFinanceGraph(nodes, edges);
    const reverse = new TemporalFinanceGraph([...nodes].reverse(), edges);

    expect(forward.fingerprint).toBe(reverse.fingerprint);
    expect(forward.fingerprint).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(Object.isFrozen(forward.nodes)).toBe(true);
    expect(() => new TemporalFinanceGraph(nodes, [{ ...edges[0], to: 'missing' }])).toThrow(/missing node/);
  });

  it('rejects missing or late evidence, invalid chronology, and bad integrity hashes', () => {
    const nodes: FinanceNode[] = [
      { id: 'source', kind: 'payment_attempt', label: 'Source', amountPaise: 100, currency: 'INR', occurredAt: '2026-01-01T00:00:00.000Z' },
      { id: 'target', kind: 'bank_entry', label: 'Target', amountPaise: 100, currency: 'INR', occurredAt: '2026-01-01T00:00:01.000Z' },
    ];
    const assertion = 'Observed transfer';
    const validEvidence: FinanceEvidence = {
      id: 'ev-1', source: 'bank', assertion, observedAt: '2026-01-01T00:00:02.000Z',
      sourceRef: 'row-1', integrityHash: evidenceHash('ev-1', 'bank', assertion, '2026-01-01T00:00:02.000Z', 'row-1'),
    };
    const edge: FinanceEdge = {
      id: 'edge-1', from: 'source', to: 'target', kind: 'flow', amountPaise: 100,
      recordedAt: '2026-01-01T00:00:02.000Z', evidenceIds: ['ev-1'], label: 'credited',
    };

    expect(() => new TemporalFinanceGraph(nodes, [{ ...edge, evidenceIds: ['missing'] }], [validEvidence])).toThrow(/missing evidence/);
    expect(() => new TemporalFinanceGraph(nodes, [{ ...edge, recordedAt: '2026-01-01T00:00:01.000Z' }], [validEvidence])).toThrow(/observed after/);
    expect(() => new TemporalFinanceGraph([nodes[0], { ...nodes[1], occurredAt: '2025-12-31T23:59:59.000Z' }], [edge], [validEvidence])).toThrow(/chronology/);
    expect(() => new TemporalFinanceGraph(nodes, [edge], [{ ...validEvidence, integrityHash: 'sha256:tampered' }])).toThrow(/invalid integrity hash/);
    expect(() => new TemporalFinanceGraph(nodes, [edge], [{ ...validEvidence, observedAt: '2026-01-01T00:00:03.000Z' }])).toThrow(/invalid integrity hash/);
    expect(() => new TemporalFinanceGraph(nodes, [{ ...edge, evidenceIds: ['ev-1', 'ev-1'] }], [validEvidence])).toThrow(/duplicate evidence/);
    expect(() => new TemporalFinanceGraph(nodes, [edge], [validEvidence, { ...validEvidence }])).toThrow(/Duplicate finance evidence/);
  });

  it('enforces source conservation and target capacity before tracing', () => {
    const source: FinanceNode = { id: 's', kind: 'payment_attempt', label: 'Source', amountPaise: 100, currency: 'INR', occurredAt: '2026-01-01T00:00:00.000Z' };
    const targets: FinanceNode[] = [
      { id: 'a', kind: 'bank_entry', label: 'A', amountPaise: 60, currency: 'INR', occurredAt: '2026-01-01T00:00:01.000Z' },
      { id: 'b', kind: 'fee', label: 'B', amountPaise: 60, currency: 'INR', occurredAt: '2026-01-01T00:00:01.000Z' },
    ];
    const edge = (id: string, to: string, amountPaise: number): FinanceEdge => ({
      id, from: 's', to, kind: 'flow', amountPaise,
      recordedAt: '2026-01-01T00:00:02.000Z', evidenceIds: [], label: 'flow',
    });
    expect(() => new TemporalFinanceGraph([source, ...targets], [edge('e1', 'a', 60), edge('e2', 'b', 60)])).toThrow(/exceeds source/);
    expect(() => new TemporalFinanceGraph([source, { ...targets[0], amountPaise: 50 }], [edge('e1', 'a', 60)])).toThrow(/target capacity/);
    expect(() => new TemporalFinanceGraph([{ ...source, id: 'bad id' }], [])).toThrow(/invalid id/);
    expect(() => new TemporalFinanceGraph([{ ...source, occurredAt: '2026-02-30T00:00:00.000Z' }], [])).toThrow(/valid UTC ISO/);
    expect(() => new TemporalFinanceGraph([{ ...source, amountPaise: Number.MAX_SAFE_INTEGER + 1 }], [])).toThrow(/safe integer/);
    expect(() => new TemporalFinanceGraph([source, { ...source }], [])).toThrow(/Duplicate finance node/);
  });
});

describe('constraint reconciliation', () => {
  it('performs exact, fuzzy, and many-to-many reconciliation without record reuse', () => {
    const result = reconcileRecords(
      [
        { id: 'l-exact', amountPaise: 100_000, currency: 'INR', occurredAt: '2026-01-01T00:00:00.000Z', reference: 'UTR-1', label: 'Exact' },
        { id: 'l-fuzzy', amountPaise: 200_001, currency: 'INR', occurredAt: '2026-01-01T01:00:00.000Z', reference: 'UTR-2-A', counterparty: 'Acme', label: 'Fuzzy' },
        { id: 'l-split-a', amountPaise: 30_000, currency: 'INR', occurredAt: '2026-01-01T02:00:00.000Z', reference: 'RF-A', counterparty: 'Refunds', label: 'Split A' },
        { id: 'l-split-b', amountPaise: 20_000, currency: 'INR', occurredAt: '2026-01-01T02:00:01.000Z', reference: 'RF-B', counterparty: 'Refunds', label: 'Split B' },
      ],
      [
        { id: 'r-exact', amountPaise: 100_000, currency: 'INR', occurredAt: '2026-01-01T00:01:00.000Z', reference: 'UTR1', label: 'Exact' },
        { id: 'r-fuzzy', amountPaise: 200_000, currency: 'INR', occurredAt: '2026-01-01T01:03:00.000Z', reference: 'UTR2A', counterparty: 'Acme', label: 'Fuzzy' },
        { id: 'r-combined', amountPaise: 50_000, currency: 'INR', occurredAt: '2026-01-01T02:05:00.000Z', reference: 'RF-AB', counterparty: 'Refunds', label: 'Combined' },
      ],
      { fuzzyTolerancePaise: 2 },
    );

    expect(result.matches.map((match) => match.method).sort()).toEqual(['exact', 'fuzzy', 'many-to-many']);
    expect(result.unmatchedLeft).toHaveLength(0);
    expect(result.unmatchedRight).toHaveLength(0);
    expect(result.coverageBps).toBe(10_000);
    const usedLeft = result.matches.flatMap((match) => [...match.leftIds]);
    const usedRight = result.matches.flatMap((match) => [...match.rightIds]);
    expect(new Set(usedLeft).size).toBe(usedLeft.length);
    expect(new Set(usedRight).size).toBe(usedRight.length);
    expect(result.matches.find((match) => match.method === 'fuzzy')?.deltaPaise).toBe(1);
  });

  it('does not force a low-confidence unmatched record', () => {
    const result = reconcileRecords(
      [{ id: 'left', amountPaise: 50_000, currency: 'INR', occurredAt: '2026-01-01T00:00:00.000Z', reference: 'A', label: 'Left' }],
      [{ id: 'right', amountPaise: 75_000, currency: 'INR', occurredAt: '2026-04-01T00:00:00.000Z', reference: 'Z', label: 'Right' }],
    );
    expect(result.matches).toHaveLength(0);
    expect(result.unmatchedLeft).toHaveLength(1);
    expect(result.coverageBps).toBe(0);
  });

  it('leaves amount-and-time-only fuzzy candidates for review', () => {
    const result = reconcileRecords(
      [{ id: 'left-review', amountPaise: 50_001, currency: 'INR', occurredAt: '2026-01-01T00:00:00.000Z', label: 'Expected' }],
      [{ id: 'right-review', amountPaise: 50_000, currency: 'INR', occurredAt: '2026-01-01T00:01:00.000Z', label: 'Observed' }],
      { fuzzyTolerancePaise: 2 },
    );
    expect(result.matches).toHaveLength(0);
    expect(result.unmatchedLeft.map((item) => item.id)).toEqual(['left-review']);
    expect(result.unmatchedRight.map((item) => item.id)).toEqual(['right-review']);
  });

  it('rejects malformed records, duplicate ids, unsafe totals, and invalid config', () => {
    const valid: ReconcileRecord = {
      id: 'valid', amountPaise: 100, currency: 'INR', occurredAt: '2026-01-01T00:00:00.000Z', label: 'Valid',
    };
    expect(() => reconcileRecords([valid], [{ ...valid }])).toThrow(/Duplicate reconciliation record id/);
    expect(() => reconcileRecords([{ ...valid, id: 'bad id' }], [])).toThrow(/invalid id/);
    expect(() => reconcileRecords([{ ...valid, amountPaise: -1 }], [])).toThrow(/non-negative safe integer/);
    expect(() => reconcileRecords([{ ...valid, occurredAt: '2026-02-30T00:00:00.000Z' }], [])).toThrow(/valid UTC ISO/);
    expect(() => reconcileRecords([{ ...valid, currency: 'USD' } as unknown as ReconcileRecord], [])).toThrow(/unsupported currency/);
    expect(() => reconcileRecords([{ ...valid, id: 'a', amountPaise: Number.MAX_SAFE_INTEGER }, { ...valid, id: 'b', amountPaise: 1 }], [])).toThrow(/total exceeds safe integer/);
    expect(() => reconcileRecords([], [], { fuzzyTolerancePaise: -1 })).toThrow(/fuzzyTolerancePaise/);
    expect(() => reconcileRecords([], [], { maxGroupSize: 7 })).toThrow(/maxGroupSize/);
    expect(() => reconcileRecords([], [], { minimumFuzzyScore: 1.1 })).toThrow(/minimumFuzzyScore/);
    expect(() => reconcileRecords([], [], { unexpected: true } as never)).toThrow(/Unknown reconciliation config/);
    expect(() => reconcileRecords([], [], null as never)).toThrow(/config must be an object/);
  });

  it('requires time, counterparty, and reference-family corroboration for grouped matches', () => {
    const left: ReconcileRecord[] = [
      { id: 'la', amountPaise: 30, currency: 'INR', occurredAt: '2026-01-01T00:00:00.000Z', reference: 'RF-A', counterparty: 'Refunds', label: 'A' },
      { id: 'lb', amountPaise: 20, currency: 'INR', occurredAt: '2026-01-01T00:00:01.000Z', reference: 'RF-B', counterparty: 'Refunds', label: 'B' },
    ];
    const right: ReconcileRecord = { id: 'r', amountPaise: 50, currency: 'INR', occurredAt: '2026-01-01T00:01:00.000Z', reference: 'RF-AB', counterparty: 'Refunds', label: 'Combined' };
    expect(reconcileRecords(left, [right], { fuzzyTolerancePaise: 0 }).matches[0]?.method).toBe('many-to-many');
    expect(reconcileRecords(left, [{ ...right, counterparty: 'Other' }], { fuzzyTolerancePaise: 0 }).matches).toHaveLength(0);
    expect(reconcileRecords(left, [{ ...right, reference: 'ZZ-AB' }], { fuzzyTolerancePaise: 0 }).matches).toHaveLength(0);
    expect(reconcileRecords(left, [{ ...right, occurredAt: '2026-02-01T00:00:00.000Z' }], { fuzzyTolerancePaise: 0 }).matches).toHaveLength(0);
  });
});

describe('root-cause clustering', () => {
  it('clusters noisy symptoms into deterministic finance causes', () => {
    const exceptions: ReconException[] = [
      { id: 'a', title: 'Duplicate payout', type: 'duplicate payout', amountPaise: 100, occurredAt: '2026-01-01T00:00:00.000Z', severity: 'critical', nodeIds: [], signals: ['idempotency'], detail: 'duplicate' },
      { id: 'b', title: 'Second duplicate', type: 'duplicate payout', amountPaise: 200, occurredAt: '2026-01-01T00:00:01.000Z', severity: 'high', nodeIds: [], signals: ['duplicate'], detail: 'duplicate' },
      { id: 'c', title: 'No bank reference', type: 'missing UTR', amountPaise: 500, occurredAt: '2026-01-01T00:00:02.000Z', severity: 'medium', nodeIds: [], signals: ['missing reference'], detail: 'missing' },
    ];

    const clusters = clusterExceptions(exceptions);
    const duplicate = clusters.find((cluster) => cluster.rootCause === 'idempotency_collision');
    expect(clusters).toHaveLength(2);
    expect(duplicate?.exceptionIds).toEqual(['a', 'b']);
    expect(duplicate?.exposurePaise).toBe(300);
    expect(duplicate?.severity).toBe('critical');
  });
});

describe('maker-checker journals', () => {
  const makeDraft = () => createProposedJournal({
    id: 'journal-1',
    title: 'Reclassify duplicate',
    rationale: 'Deterministic exception correction.',
    exceptionIds: ['duplicate-1'],
    createdAt: '2026-01-01T00:00:00.000Z',
    entries: [
      { account: 'Receivable', side: 'debit', amountPaise: 10_000, currency: 'INR', memo: 'recover' },
      { account: 'Clearing', side: 'credit', amountPaise: 10_000, currency: 'INR', memo: 'reclassify' },
    ],
  });

  it('enforces separation of duties and creates an exact reversible inverse', () => {
    const proposed = transitionJournal(makeDraft(), 'submit', { id: 'maker-a', role: 'maker' }, '2026-01-01T00:01:00.000Z');
    expect(() => transitionJournal(proposed, 'approve', { id: 'maker-a', role: 'checker' }, '2026-01-01T00:02:00.000Z')).toThrow(/Maker cannot approve/);
    const approved = transitionJournal(proposed, 'approve', { id: 'checker-b', role: 'checker' }, '2026-01-01T00:02:00.000Z');
    const posted = transitionJournal(approved, 'post', { id: 'ledger', role: 'system' }, '2026-01-01T00:03:00.000Z');
    const reversalProposed = createReversalJournal(posted, { id: 'maker-a', role: 'maker' }, '2026-01-01T00:04:00.000Z');

    expect(posted.state).toBe('posted');
    expect(reversalProposed.state).toBe('maker-proposed');
    expect(reversalProposed.entries.map((entry) => entry.side)).toEqual(['credit', 'debit']);
    const reversalApproved = transitionJournal(reversalProposed, 'approve', { id: 'checker-b', role: 'checker' }, '2026-01-01T00:05:00.000Z');
    const reversalPosted = transitionJournal(reversalApproved, 'post', { id: 'ledger', role: 'system' }, '2026-01-01T00:06:00.000Z');
    expect(linkPostedReversal(posted, reversalPosted, '2026-01-01T00:07:00.000Z').state).toBe('reversed');
  });

  it('rejects unbalanced proposals', () => {
    expect(() => createProposedJournal({
      id: 'bad', title: 'Bad', rationale: 'bad', exceptionIds: [], createdAt: '2026-01-01T00:00:00.000Z',
      entries: [
        { account: 'A', side: 'debit', amountPaise: 10, currency: 'INR', memo: 'a' },
        { account: 'B', side: 'credit', amountPaise: 9, currency: 'INR', memo: 'b' },
      ],
    })).toThrow(/not balanced/);
  });

  it('rejects forged inverses, currency changes, and backward timestamps', () => {
    const proposed = transitionJournal(makeDraft(), 'submit', { id: 'maker-a', role: 'maker' }, '2026-01-01T00:01:00.000Z');
    const approved = transitionJournal(proposed, 'approve', { id: 'checker-b', role: 'checker' }, '2026-01-01T00:02:00.000Z');
    const posted = transitionJournal(approved, 'post', { id: 'ledger', role: 'system' }, '2026-01-01T00:03:00.000Z');
    expect(() => createReversalJournal(posted, { id: 'maker-a', role: 'maker' }, '2026-01-01T00:02:59.000Z')).toThrow(/cannot predate/);

    const reversal = createReversalJournal(posted, { id: 'maker-a', role: 'maker' }, '2026-01-01T00:04:00.000Z');
    expect(() => transitionJournal(reversal, 'approve', { id: 'checker-b', role: 'checker' }, '2026-01-01T00:03:59.000Z')).toThrow(/later than/);
    const reversalApproved = transitionJournal(reversal, 'approve', { id: 'checker-b', role: 'checker' }, '2026-01-01T00:05:00.000Z');
    const reversalPosted = transitionJournal(reversalApproved, 'post', { id: 'ledger', role: 'system' }, '2026-01-01T00:06:00.000Z');

    const forged = {
      ...reversalPosted,
      entries: reversalPosted.entries.map((entry) => ({ ...entry, account: `Forged ${entry.account}` })),
    } as ProposedJournal;
    expect(() => linkPostedReversal(posted, forged, '2026-01-01T00:07:00.000Z')).toThrow(/exact currency-preserving inverse/);

    const changedCurrency = {
      ...reversalPosted,
      entries: reversalPosted.entries.map((entry) => ({ ...entry, currency: 'USD' })),
    } as unknown as ProposedJournal;
    expect(() => linkPostedReversal(posted, changedCurrency, '2026-01-01T00:07:00.000Z')).toThrow(/unsupported currency/);
    expect(() => linkPostedReversal(posted, reversalPosted, '2026-01-01T00:05:59.000Z')).toThrow(/cannot predate/);
  });
});

describe('seeded ProofRecon run', () => {
  it('ships all promised edge cases and deterministic metrics', () => {
    const snapshot = buildSeededProofRecon();
    expect(snapshot.scenarios.map((scenario) => scenario.id)).toEqual([
      'partial-settlement',
      'fee-tax-netting',
      'late-reversal',
      'duplicate-payout',
      'missing-utr',
      'split-refund',
      'rounding',
      'post-close-chargeback',
    ]);
    expect(snapshot.metrics.traceCoverageBps).toBe(10_000);
    expect(snapshot.metrics.reconciliationCoverageBps).toBe(10_000);
    expect(snapshot.metrics.rootCauseClusterCount).toBe(5);
    expect(snapshot.journals[0].state).toBe('draft');
  });
});
