import { createProposedJournal } from './control';
import { evidenceHash, TemporalFinanceGraph } from './graph';
import { reconcileRecords } from './reconcile';
import { clusterExceptions } from './control';
import type {
  FinanceEdge,
  FinanceEvidence,
  FinanceNode,
  ProofReconMetrics,
  ProposedJournal,
  ReconcileRecord,
  ReconException,
  ReconScenario,
  RootCauseCluster,
  RupeeTrace,
  ReconciliationResult,
} from './types';

const nodes: readonly FinanceNode[] = [
  { id: 'ord-7841', kind: 'order', label: 'Order #7841', amountPaise: 1_250_000, currency: 'INR', occurredAt: '2026-08-11T09:00:00.000Z', externalRef: 'ORD7841' },
  { id: 'pay-7841', kind: 'payment_attempt', label: 'Captured payment', amountPaise: 1_250_000, currency: 'INR', occurredAt: '2026-08-11T09:00:08.000Z', externalRef: 'pay_RZP7841' },
  { id: 'set-9302', kind: 'settlement', label: 'Settlement ST9302', amountPaise: 1_250_000, currency: 'INR', occurredAt: '2026-08-12T03:30:00.000Z', externalRef: 'ST9302' },
  { id: 'fee-9302', kind: 'fee', label: 'Gateway fee', amountPaise: 25_000, currency: 'INR', occurredAt: '2026-08-12T03:30:01.000Z', externalRef: 'FEE9302' },
  { id: 'gst-9302', kind: 'tax', label: 'GST on fee', amountPaise: 4_500, currency: 'INR', occurredAt: '2026-08-12T03:30:01.000Z', externalRef: 'GST9302' },
  { id: 'tds-9302', kind: 'tax', label: 'TDS withheld', amountPaise: 2_500, currency: 'INR', occurredAt: '2026-08-12T03:30:01.000Z', externalRef: 'TDS9302' },
  { id: 'bank-utr-5521', kind: 'bank_entry', label: 'Bank credit · UTR5521', amountPaise: 1_218_000, currency: 'INR', occurredAt: '2026-08-12T06:15:00.000Z', externalRef: 'UTR5521' },
];

const evidence: readonly FinanceEvidence[] = [
  ['ev-order', 'Orders API', 'Order ORD7841 was created for INR 12,500.00.', '2026-08-11T09:00:00.000Z', 'orders/ORD7841'],
  ['ev-capture', 'Payments webhook', 'Payment pay_RZP7841 reached captured state.', '2026-08-11T09:00:09.000Z', 'webhooks/pay_RZP7841/captured'],
  ['ev-settlement', 'Settlement report', 'ST9302 contains pay_RZP7841 at gross value.', '2026-08-12T03:30:01.000Z', 'reports/ST9302.csv#18'],
  ['ev-fee', 'Settlement report', 'Fee, GST, and TDS deductions total INR 320.00.', '2026-08-12T03:30:01.000Z', 'reports/ST9302.csv#19-21'],
  ['ev-bank', 'Bank statement', 'UTR5521 credited INR 12,180.00.', '2026-08-12T06:15:01.000Z', 'bank/2026-08-12#UTR5521'],
].map(([id, source, assertion, observedAt, sourceRef]) => ({
  id,
  source,
  assertion,
  observedAt,
  sourceRef,
  integrityHash: evidenceHash(id, source, assertion, observedAt, sourceRef),
}));

const edges: readonly FinanceEdge[] = [
  { id: 'flow-01-order-payment', from: 'ord-7841', to: 'pay-7841', kind: 'flow', amountPaise: 1_250_000, recordedAt: '2026-08-11T09:00:09.000Z', evidenceIds: ['ev-order', 'ev-capture'], label: 'captured by' },
  { id: 'flow-02-payment-settlement', from: 'pay-7841', to: 'set-9302', kind: 'flow', amountPaise: 1_250_000, recordedAt: '2026-08-12T03:30:01.000Z', evidenceIds: ['ev-settlement'], label: 'batched into' },
  { id: 'flow-03-settlement-bank', from: 'set-9302', to: 'bank-utr-5521', kind: 'flow', amountPaise: 1_218_000, recordedAt: '2026-08-12T06:15:01.000Z', evidenceIds: ['ev-bank'], label: 'credited' },
  { id: 'flow-04-settlement-fee', from: 'set-9302', to: 'fee-9302', kind: 'flow', amountPaise: 25_000, recordedAt: '2026-08-12T03:30:01.000Z', evidenceIds: ['ev-fee'], label: 'less fee' },
  { id: 'flow-05-settlement-gst', from: 'set-9302', to: 'gst-9302', kind: 'flow', amountPaise: 4_500, recordedAt: '2026-08-12T03:30:01.000Z', evidenceIds: ['ev-fee'], label: 'less GST' },
  { id: 'flow-06-settlement-tds', from: 'set-9302', to: 'tds-9302', kind: 'flow', amountPaise: 2_500, recordedAt: '2026-08-12T03:30:01.000Z', evidenceIds: ['ev-fee'], label: 'less TDS' },
];

export const seededExpectedRecords: readonly ReconcileRecord[] = Object.freeze([
  { id: 'expected-settlement-9302', amountPaise: 1_218_000, currency: 'INR', occurredAt: '2026-08-12T06:00:00.000Z', reference: 'UTR5521', counterparty: 'Razorpay Settlements', label: 'Expected net settlement ST9302', nodeId: 'set-9302' },
  { id: 'expected-settlement-9303', amountPaise: 649_999, currency: 'INR', occurredAt: '2026-08-12T06:00:00.000Z', reference: 'UTR-9924-A', counterparty: 'Razorpay Settlements', label: 'Rounded net settlement ST9303' },
  { id: 'expected-refund-a', amountPaise: 30_000, currency: 'INR', occurredAt: '2026-08-12T07:00:00.000Z', reference: 'RF-A', counterparty: 'Customer Refunds', label: 'Split refund leg A' },
  { id: 'expected-refund-b', amountPaise: 20_000, currency: 'INR', occurredAt: '2026-08-12T07:00:01.000Z', reference: 'RF-B', counterparty: 'Customer Refunds', label: 'Split refund leg B' },
]);

export const seededObservedRecords: readonly ReconcileRecord[] = Object.freeze([
  { id: 'observed-bank-5521', amountPaise: 1_218_000, currency: 'INR', occurredAt: '2026-08-12T06:15:00.000Z', reference: 'UTR5521', counterparty: 'Razorpay Settlements', label: 'Bank credit UTR5521', nodeId: 'bank-utr-5521' },
  { id: 'observed-bank-9924', amountPaise: 650_000, currency: 'INR', occurredAt: '2026-08-12T06:18:00.000Z', reference: 'UTR9924A', counterparty: 'Razorpay Settlements', label: 'Bank credit UTR9924A' },
  { id: 'observed-refund-combined', amountPaise: 50_000, currency: 'INR', occurredAt: '2026-08-12T07:05:00.000Z', reference: 'RF-AB', counterparty: 'Customer Refunds', label: 'Combined bank refund' },
]);

export const seededExceptions: readonly ReconException[] = Object.freeze([
  { id: 'ex-partial-settlement', title: 'Partial settlement waterfall', type: 'partial settlement', amountPaise: 32_000, occurredAt: '2026-08-12T06:15:00.000Z', severity: 'medium', nodeIds: ['set-9302'], signals: ['fee netting', 'GST', 'TDS'], detail: 'Gross capture and bank credit differ by known statutory deductions.' },
  { id: 'ex-netting', title: 'Fee · GST · TDS netting', type: 'statutory netting', amountPaise: 32_000, occurredAt: '2026-08-12T06:15:00.000Z', severity: 'low', nodeIds: ['fee-9302', 'gst-9302', 'tds-9302'], signals: ['fee', 'gst', 'tds'], detail: 'Three deductions must be reconstructed as a settlement waterfall.' },
  { id: 'ex-late-reversal', title: 'Late reversal after T+1', type: 'late reversal', amountPaise: 75_000, occurredAt: '2026-08-13T02:10:00.000Z', severity: 'high', nodeIds: [], signals: ['late reversal', 'cutoff crossed'], detail: 'The reversal arrived after the original settlement was treated as final.' },
  { id: 'ex-duplicate-payout', title: 'Duplicate vendor payout', type: 'duplicate payout', amountPaise: 125_000, occurredAt: '2026-08-12T08:21:00.000Z', severity: 'critical', nodeIds: [], signals: ['duplicate', 'idempotency key reused'], detail: 'Two payout instructions share beneficiary, amount, invoice, and a ten-second window.' },
  { id: 'ex-missing-utr', title: 'Missing UTR on bank leg', type: 'missing UTR', amountPaise: 650_000, occurredAt: '2026-08-12T06:18:00.000Z', severity: 'high', nodeIds: [], signals: ['missing reference', 'bank ref gap'], detail: 'Amount and time align, but the statement row has no stable external identifier.' },
  { id: 'ex-split-refund', title: 'Split refund collapsed by bank', type: 'split refund', amountPaise: 50_000, occurredAt: '2026-08-12T07:05:00.000Z', severity: 'medium', nodeIds: [], signals: ['split refund', 'aggregation'], detail: 'Two refund legs appear as one bank debit.' },
  { id: 'ex-rounding', title: 'One-paise settlement residual', type: 'rounding precision', amountPaise: 1, occurredAt: '2026-08-12T06:18:00.000Z', severity: 'low', nodeIds: [], signals: ['rounding', 'precision'], detail: 'Half-up and bankers rounding differ by one paise.' },
  { id: 'ex-chargeback', title: 'Post-close chargeback', type: 'post-close chargeback', amountPaise: 90_000, occurredAt: '2026-09-01T01:00:00.000Z', severity: 'critical', nodeIds: [], signals: ['chargeback', 'post-close'], detail: 'A chargeback landed after August books were locked.' },
]);

export const seededScenarios: readonly ReconScenario[] = Object.freeze([
  { id: 'partial-settlement', shortName: 'Partial', name: 'Partial settlement', description: 'Reconstruct gross-to-net across bank and gateway boundaries.', severity: 'medium', expectedBehavior: 'Trace deductions; do not label the net bank credit as missing money.' },
  { id: 'fee-tax-netting', shortName: 'GST/TDS', name: 'Fee, GST & TDS netting', description: 'Separate commercial fees from statutory taxes.', severity: 'low', expectedBehavior: 'Build an evidence-backed waterfall with zero residual.' },
  { id: 'late-reversal', shortName: 'Late reversal', name: 'Late reversal', description: 'Preserve unknown/final state semantics across T+1.', severity: 'high', expectedBehavior: 'Reopen the case without mutating the original event history.' },
  { id: 'duplicate-payout', shortName: 'Duplicate', name: 'Duplicate payout', description: 'Detect economically identical payouts despite different request IDs.', severity: 'critical', expectedBehavior: 'Block automation and propose a reversible recovery journal.' },
  { id: 'missing-utr', shortName: 'No UTR', name: 'Missing UTR', description: 'Match on amount, time, and counterparty while preserving uncertainty.', severity: 'high', expectedBehavior: 'Create a reference-recovery case, not a speculative journal.' },
  { id: 'split-refund', shortName: 'Split refund', name: 'Split refund', description: 'Resolve two refund legs against one bank debit.', severity: 'medium', expectedBehavior: 'Use many-to-many constraints and explain the aggregation.' },
  { id: 'rounding', shortName: '₹0.01', name: 'Rounding residual', description: 'Isolate one paise rather than journaling the gross settlement.', severity: 'low', expectedBehavior: 'Fuzzy-match the settlement and expose the precise residual.' },
  { id: 'post-close-chargeback', shortName: 'Post-close', name: 'Post-close chargeback', description: 'Route a new liability across a locked accounting boundary.', severity: 'critical', expectedBehavior: 'Require controlled prior-period adjustment approval.' },
]);

export interface ProofReconSnapshot {
  graph: TemporalFinanceGraph;
  trace: RupeeTrace;
  reconciliation: ReconciliationResult;
  exceptions: readonly ReconException[];
  clusters: readonly RootCauseCluster[];
  journals: readonly ProposedJournal[];
  scenarios: readonly ReconScenario[];
  metrics: ProofReconMetrics;
  generatedAt: string;
}

export function buildSeededProofRecon(): ProofReconSnapshot {
  const graph = new TemporalFinanceGraph(nodes, edges, evidence);
  const trace = graph.traceEveryRupee('ord-7841', '2026-08-12T23:59:59.000Z');
  const reconciliation = reconcileRecords(seededExpectedRecords, seededObservedRecords, {
    fuzzyTolerancePaise: 2,
    maxGroupSize: 3,
  });
  const clusters = clusterExceptions(seededExceptions);
  const journal = createProposedJournal({
    id: 'jrnl-duplicate-payout-01',
    title: 'Recover duplicate vendor payout',
    rationale: 'Move the duplicate leg to a recoverable receivable while beneficiary confirmation is pending.',
    exceptionIds: ['ex-duplicate-payout'],
    createdAt: '2026-08-12T08:22:00.000Z',
    entries: [
      { account: 'Duplicate payout receivable', side: 'debit', amountPaise: 125_000, currency: 'INR', memo: 'Duplicate leg pending recovery' },
      { account: 'Vendor payout clearing', side: 'credit', amountPaise: 125_000, currency: 'INR', memo: 'Reclassify second payout instruction' },
    ],
  });
  const metrics: ProofReconMetrics = Object.freeze({
    traceCoverageBps: trace.coverageBps,
    reconciliationCoverageBps: reconciliation.coverageBps,
    autoMatchedCount: reconciliation.matches.length,
    exceptionCount: seededExceptions.length,
    rootCauseClusterCount: clusters.length,
    exposurePaise: seededExceptions.reduce((sum, item) => sum + item.amountPaise, 0),
    reversibleJournalCount: 1,
  });

  return Object.freeze({
    graph,
    trace,
    reconciliation,
    exceptions: seededExceptions,
    clusters,
    journals: Object.freeze([journal]),
    scenarios: seededScenarios,
    metrics,
    generatedAt: '2026-08-12T08:22:00.000Z',
  });
}
