export type FinanceNodeKind =
  | 'order'
  | 'payment_attempt'
  | 'refund'
  | 'settlement'
  | 'fee'
  | 'tax'
  | 'chargeback'
  | 'payout'
  | 'bank_entry'
  | 'journal';

export interface FinanceNode {
  id: string;
  kind: FinanceNodeKind;
  label: string;
  amountPaise: number;
  currency: 'INR';
  occurredAt: string;
  externalRef?: string;
  attributes?: Readonly<Record<string, string>>;
}

export type FinanceEdgeKind = 'flow' | 'evidence' | 'correction';

export interface FinanceEdge {
  id: string;
  from: string;
  to: string;
  kind: FinanceEdgeKind;
  amountPaise: number;
  recordedAt: string;
  evidenceIds: readonly string[];
  label: string;
}

export interface FinanceEvidence {
  id: string;
  source: string;
  assertion: string;
  observedAt: string;
  sourceRef: string;
  integrityHash: string;
}

export interface TraceLeaf {
  id: string;
  nodeId: string;
  label: string;
  kind: FinanceNodeKind | 'unallocated' | 'cycle';
  amountPaise: number;
  path: readonly string[];
  evidenceIds: readonly string[];
  accounted: boolean;
}

export interface RupeeTrace {
  sourceNodeId: string;
  sourceAmountPaise: number;
  asOf: string;
  leaves: readonly TraceLeaf[];
  accountedPaise: number;
  unaccountedPaise: number;
  coverageBps: number;
  fingerprint: string;
}

export interface ReconcileRecord {
  id: string;
  amountPaise: number;
  currency: 'INR';
  occurredAt: string;
  reference?: string;
  counterparty?: string;
  label: string;
  nodeId?: string;
}

export type ReconciliationMethod = 'exact' | 'fuzzy' | 'many-to-many';

export interface ReconciliationMatch {
  id: string;
  method: ReconciliationMethod;
  leftIds: readonly string[];
  rightIds: readonly string[];
  leftAmountPaise: number;
  rightAmountPaise: number;
  deltaPaise: number;
  confidenceBps: number;
  reasons: readonly string[];
}

export interface ReconciliationConfig {
  fuzzyTolerancePaise?: number;
  exactWindowMs?: number;
  fuzzyWindowMs?: number;
  maxGroupSize?: number;
  minimumFuzzyScore?: number;
  minimumReferenceSimilarity?: number;
}

export interface ReconciliationResult {
  matches: readonly ReconciliationMatch[];
  unmatchedLeft: readonly ReconcileRecord[];
  unmatchedRight: readonly ReconcileRecord[];
  leftTotalPaise: number;
  rightTotalPaise: number;
  matchedLeftPaise: number;
  matchedRightPaise: number;
  coverageBps: number;
}

export type ExceptionSeverity = 'low' | 'medium' | 'high' | 'critical';

export interface ReconException {
  id: string;
  title: string;
  type: string;
  amountPaise: number;
  occurredAt: string;
  severity: ExceptionSeverity;
  nodeIds: readonly string[];
  signals: readonly string[];
  detail: string;
}

export type RootCause =
  | 'net_settlement_variance'
  | 'bank_reference_gap'
  | 'idempotency_collision'
  | 'close_cutoff_drift'
  | 'aggregation_precision'
  | 'unclassified';

export interface RootCauseCluster {
  id: string;
  rootCause: RootCause;
  label: string;
  exceptionIds: readonly string[];
  exposurePaise: number;
  severity: ExceptionSeverity;
  confidenceBps: number;
  explanation: string;
  recommendedAction: string;
}

export type JournalState =
  | 'draft'
  | 'maker-proposed'
  | 'checker-approved'
  | 'rejected'
  | 'posted'
  | 'reversed';

export interface JournalEntry {
  account: string;
  side: 'debit' | 'credit';
  amountPaise: number;
  currency: 'INR';
  memo: string;
}

export interface JournalAuditEvent {
  id: string;
  at: string;
  actor: string;
  action: 'created' | 'submitted' | 'approved' | 'rejected' | 'posted' | 'reversal-created' | 'reversed';
  fromState?: JournalState;
  toState: JournalState;
  note?: string;
}

export interface ProposedJournal {
  id: string;
  title: string;
  rationale: string;
  exceptionIds: readonly string[];
  entries: readonly JournalEntry[];
  state: JournalState;
  maker?: string;
  checker?: string;
  reversesJournalId?: string;
  audit: readonly JournalAuditEvent[];
}

export type JournalAction = 'submit' | 'approve' | 'reject' | 'post';

export interface JournalActor {
  id: string;
  role: 'maker' | 'checker' | 'system';
}

export interface ReconScenario {
  id: string;
  name: string;
  shortName: string;
  description: string;
  severity: ExceptionSeverity;
  expectedBehavior: string;
}

export interface ProofReconMetrics {
  traceCoverageBps: number;
  reconciliationCoverageBps: number;
  autoMatchedCount: number;
  exceptionCount: number;
  rootCauseClusterCount: number;
  exposurePaise: number;
  reversibleJournalCount: number;
}
