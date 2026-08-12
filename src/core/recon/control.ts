import type {
  ExceptionSeverity,
  JournalAction,
  JournalActor,
  JournalAuditEvent,
  JournalEntry,
  ProposedJournal,
  ReconException,
  RootCause,
  RootCauseCluster,
} from './types';

const SEVERITY_RANK: Record<ExceptionSeverity, number> = {
  low: 0,
  medium: 1,
  high: 2,
  critical: 3,
};

const STRICT_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;

function timestamp(value: string, label: string): number {
  if (typeof value !== 'string') throw new Error(`${label} must be a valid UTC ISO timestamp`);
  const parsed = Date.parse(value);
  const canonical = value.includes('.') ? value : value.replace('Z', '.000Z');
  if (!ISO_TIMESTAMP.test(value) || !Number.isFinite(parsed) || new Date(parsed).toISOString() !== canonical) {
    throw new Error(`${label} must be a valid UTC ISO timestamp`);
  }
  return parsed;
}

function lastAuditTimestamp(journal: ProposedJournal): number {
  if (journal.audit.length === 0) throw new Error(`Journal ${journal.id} has no audit history`);
  let previous = -Infinity;
  for (const event of journal.audit) {
    const current = timestamp(event.at, `Journal ${journal.id} audit timestamp`);
    if (current < previous) throw new Error(`Journal ${journal.id} audit history is not chronological`);
    previous = current;
  }
  return previous;
}

const ROOT_CAUSE_META: Record<RootCause, Pick<RootCauseCluster, 'label' | 'explanation' | 'recommendedAction' | 'confidenceBps'>> = {
  net_settlement_variance: {
    label: 'Net settlement variance',
    explanation: 'Gross collections were reduced by fee or statutory components that are absent or misclassified in the ledger.',
    recommendedAction: 'Rebuild the settlement waterfall and attach fee, GST, and TDS evidence before proposing a journal.',
    confidenceBps: 9_600,
  },
  bank_reference_gap: {
    label: 'Bank reference gap',
    explanation: 'The economic event is present, but its UTR or external bank reference is missing from one side of the join.',
    recommendedAction: 'Open a reference-recovery case; do not create value-changing entries until bank evidence arrives.',
    confidenceBps: 9_300,
  },
  idempotency_collision: {
    label: 'Idempotency control failure',
    explanation: 'Two economically equivalent payouts escaped duplicate-prevention controls.',
    recommendedAction: 'Freeze the duplicate leg, verify beneficiary receipt, and propose a reversible recovery entry.',
    confidenceBps: 9_900,
  },
  close_cutoff_drift: {
    label: 'Close cut-off drift',
    explanation: 'A reversal or chargeback arrived after the accounting period was closed and now crosses reporting boundaries.',
    recommendedAction: 'Post through the controlled prior-period adjustment flow with explicit close ownership.',
    confidenceBps: 9_500,
  },
  aggregation_precision: {
    label: 'Aggregation or precision mismatch',
    explanation: 'One economic event was split, combined, or rounded differently across systems.',
    recommendedAction: 'Use group reconciliation and book only the residual precision delta, never the gross amount.',
    confidenceBps: 9_200,
  },
  unclassified: {
    label: 'Unclassified variance',
    explanation: 'Available deterministic signals do not support a safe root-cause conclusion.',
    recommendedAction: 'Route to an analyst with the complete evidence packet; automation must abstain.',
    confidenceBps: 5_000,
  },
};

function rootCauseFor(exception: ReconException): RootCause {
  const haystack = `${exception.type} ${exception.title} ${exception.signals.join(' ')}`.toLowerCase();
  if (/duplicate|idempoten/.test(haystack)) return 'idempotency_collision';
  if (/missing utr|missing reference|bank ref|utr gap/.test(haystack)) return 'bank_reference_gap';
  if (/fee|gst|tds|partial settlement|netting/.test(haystack)) return 'net_settlement_variance';
  if (/post.close|late reversal|cut.?off|chargeback/.test(haystack)) return 'close_cutoff_drift';
  if (/split refund|rounding|precision|aggregation/.test(haystack)) return 'aggregation_precision';
  return 'unclassified';
}

export function clusterExceptions(exceptions: readonly ReconException[]): readonly RootCauseCluster[] {
  const groups = new Map<RootCause, ReconException[]>();
  [...exceptions].sort((a, b) => a.id.localeCompare(b.id)).forEach((exception) => {
    const rootCause = rootCauseFor(exception);
    groups.set(rootCause, [...(groups.get(rootCause) ?? []), exception]);
  });

  return Object.freeze(
    [...groups.entries()]
      .map(([rootCause, values]) => {
        const meta = ROOT_CAUSE_META[rootCause];
        const severity = values.reduce<ExceptionSeverity>(
          (highest, item) => SEVERITY_RANK[item.severity] > SEVERITY_RANK[highest] ? item.severity : highest,
          'low',
        );
        return Object.freeze({
          id: `cluster:${rootCause}`,
          rootCause,
          label: meta.label,
          exceptionIds: Object.freeze(values.map((item) => item.id)),
          exposurePaise: values.reduce((sum, item) => sum + item.amountPaise, 0),
          severity,
          confidenceBps: meta.confidenceBps,
          explanation: meta.explanation,
          recommendedAction: meta.recommendedAction,
        });
      })
      .sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] || a.id.localeCompare(b.id)),
  );
}

function assertBalanced(entries: readonly JournalEntry[]): void {
  if (entries.length < 2) throw new Error('A journal requires at least two entries');
  entries.forEach((entry) => {
    if (!Number.isSafeInteger(entry.amountPaise) || entry.amountPaise <= 0) {
      throw new Error('Journal entry amounts must be positive integer paise');
    }
    if (entry.currency !== 'INR') throw new Error('Journal entry has unsupported currency');
    if (typeof entry.account !== 'string' || typeof entry.memo !== 'string' ||
        !entry.account.trim() || !entry.memo.trim()) throw new Error('Journal entries require account and memo');
  });
  const debit = entries.filter((entry) => entry.side === 'debit').reduce((sum, entry) => sum + entry.amountPaise, 0);
  const credit = entries.filter((entry) => entry.side === 'credit').reduce((sum, entry) => sum + entry.amountPaise, 0);
  if (!Number.isSafeInteger(debit) || !Number.isSafeInteger(credit)) throw new Error('Journal totals exceed safe integer range');
  if (debit !== credit) throw new Error(`Journal is not balanced: debit ${debit}p, credit ${credit}p`);
}

function auditId(journalId: string, action: string, index: number): string {
  return `${journalId}:audit:${index.toString().padStart(2, '0')}:${action}`;
}

export function createProposedJournal(input: {
  id: string;
  title: string;
  rationale: string;
  exceptionIds: readonly string[];
  entries: readonly JournalEntry[];
  createdAt: string;
}): ProposedJournal {
  if (typeof input.id !== 'string' || !STRICT_ID.test(input.id)) throw new Error('Journal has an invalid id');
  timestamp(input.createdAt, `Journal ${input.id} createdAt`);
  if (typeof input.title !== 'string' || typeof input.rationale !== 'string' ||
      !input.title.trim() || !input.rationale.trim()) throw new Error('Journal requires title and rationale');
  if (new Set(input.exceptionIds).size !== input.exceptionIds.length) throw new Error('Journal has duplicate exception ids');
  assertBalanced(input.entries);
  return Object.freeze({
    id: input.id,
    title: input.title,
    rationale: input.rationale,
    exceptionIds: Object.freeze([...input.exceptionIds]),
    entries: Object.freeze(input.entries.map((entry) => Object.freeze({ ...entry }))),
    state: 'draft',
    audit: Object.freeze([Object.freeze({
      id: auditId(input.id, 'created', 0),
      at: input.createdAt,
      actor: 'recon-engine',
      action: 'created',
      toState: 'draft',
      note: 'Deterministic proposal; no ledger mutation performed.',
    } satisfies JournalAuditEvent)]),
  });
}

export function transitionJournal(
  journal: ProposedJournal,
  action: JournalAction,
  actor: JournalActor,
  at: string,
  note?: string,
): ProposedJournal {
  assertBalanced(journal.entries);
  if (typeof actor.id !== 'string' || !actor.id.trim()) throw new Error('Journal actor id is required');
  const eventAt = timestamp(at, `Journal ${journal.id} transition timestamp`);
  if (eventAt <= lastAuditTimestamp(journal)) throw new Error('Journal transition timestamp must be later than prior audit history');
  let nextState: ProposedJournal['state'];
  let auditAction: JournalAuditEvent['action'];
  let maker = journal.maker;
  let checker = journal.checker;

  if (action === 'submit' && journal.state === 'draft' && actor.role === 'maker') {
    nextState = 'maker-proposed';
    auditAction = 'submitted';
    maker = actor.id;
  } else if (action === 'approve' && journal.state === 'maker-proposed' && actor.role === 'checker') {
    if (actor.id === journal.maker) throw new Error('Maker cannot approve their own journal');
    nextState = 'checker-approved';
    auditAction = 'approved';
    checker = actor.id;
  } else if (action === 'reject' && journal.state === 'maker-proposed' && actor.role === 'checker') {
    if (actor.id === journal.maker) throw new Error('Maker cannot reject their own journal');
    nextState = 'rejected';
    auditAction = 'rejected';
    checker = actor.id;
  } else if (action === 'post' && journal.state === 'checker-approved' && (actor.role === 'system' || actor.role === 'checker')) {
    nextState = 'posted';
    auditAction = 'posted';
  } else {
    throw new Error(`Invalid journal transition: ${journal.state} --${action}/${actor.role}--> ?`);
  }

  const event = Object.freeze({
    id: auditId(journal.id, auditAction, journal.audit.length),
    at,
    actor: actor.id,
    action: auditAction,
    fromState: journal.state,
    toState: nextState,
    note,
  } satisfies JournalAuditEvent);

  return Object.freeze({
    ...journal,
    state: nextState,
    maker,
    checker,
    audit: Object.freeze([...journal.audit, event]),
  });
}

export function createReversalJournal(
  posted: ProposedJournal,
  maker: JournalActor,
  at: string,
): ProposedJournal {
  if (posted.state !== 'posted') throw new Error('Only a posted journal can be reversed');
  if (maker.role !== 'maker') throw new Error('A maker must initiate a reversal');
  if (timestamp(at, `Journal ${posted.id} reversal timestamp`) <= lastAuditTimestamp(posted)) {
    throw new Error('Reversal cannot predate the original journal posting');
  }
  const id = `${posted.id}:reversal`;
  const entries = posted.entries.map((entry) => Object.freeze({
    ...entry,
    side: entry.side === 'debit' ? 'credit' as const : 'debit' as const,
    memo: `Reversal · ${entry.memo}`,
  }));
  assertBalanced(entries);
  return Object.freeze({
    id,
    title: `Reverse · ${posted.title}`,
    rationale: `Exact reversal of ${posted.id}. ${posted.rationale}`,
    exceptionIds: posted.exceptionIds,
    entries: Object.freeze(entries),
    state: 'maker-proposed',
    maker: maker.id,
    reversesJournalId: posted.id,
    audit: Object.freeze([Object.freeze({
      id: auditId(id, 'reversal-created', 0),
      at,
      actor: maker.id,
      action: 'reversal-created',
      toState: 'maker-proposed',
      note: 'Entries are the exact debit/credit inverse of the posted journal.',
    } satisfies JournalAuditEvent)]),
  });
}

export function linkPostedReversal(original: ProposedJournal, reversal: ProposedJournal, at: string): ProposedJournal {
  if (original.state !== 'posted' || reversal.state !== 'posted' || reversal.reversesJournalId !== original.id) {
    throw new Error('A posted, linked reversal is required');
  }
  assertBalanced(original.entries);
  assertBalanced(reversal.entries);
  const expected = original.entries.map((entry) =>
    `${entry.account}\u0000${entry.currency}\u0000${entry.amountPaise}\u0000${entry.side === 'debit' ? 'credit' : 'debit'}`,
  ).sort();
  const actual = reversal.entries.map((entry) =>
    `${entry.account}\u0000${entry.currency}\u0000${entry.amountPaise}\u0000${entry.side}`,
  ).sort();
  if (expected.length !== actual.length || expected.some((entry, index) => entry !== actual[index])) {
    throw new Error('Reversal entries are not the exact currency-preserving inverse');
  }
  const linkedAt = timestamp(at, `Journal ${original.id} reversal link timestamp`);
  const originalPostedAt = lastAuditTimestamp(original);
  const reversalPostedAt = lastAuditTimestamp(reversal);
  if (timestamp(reversal.audit[0].at, `Journal ${reversal.id} creation timestamp`) <= originalPostedAt) {
    throw new Error('Reversal audit history must begin after the original journal was posted');
  }
  if (linkedAt <= originalPostedAt || linkedAt <= reversalPostedAt) {
    throw new Error('Reversal link cannot predate either posted journal');
  }
  return Object.freeze({
    ...original,
    state: 'reversed',
    audit: Object.freeze([...original.audit, Object.freeze({
      id: auditId(original.id, 'reversed', original.audit.length),
      at,
      actor: 'ledger-system',
      action: 'reversed',
      fromState: 'posted',
      toState: 'reversed',
      note: `Reversed by ${reversal.id}`,
    } satisfies JournalAuditEvent)]),
  });
}
