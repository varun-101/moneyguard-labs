import type {
  ReconcileRecord,
  ReconciliationConfig,
  ReconciliationMatch,
  ReconciliationResult,
} from './types';

const DEFAULTS: Required<ReconciliationConfig> = {
  fuzzyTolerancePaise: 200,
  exactWindowMs: 3 * 24 * 60 * 60 * 1_000,
  fuzzyWindowMs: 10 * 24 * 60 * 60 * 1_000,
  maxGroupSize: 3,
  minimumFuzzyScore: 0.62,
};

function normalise(value?: string): string {
  return (value ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function bigrams(value: string): Set<string> {
  const result = new Set<string>();
  if (value.length < 2) {
    if (value) result.add(value);
    return result;
  }
  for (let index = 0; index < value.length - 1; index += 1) result.add(value.slice(index, index + 2));
  return result;
}

function similarity(left?: string, right?: string): number {
  const a = bigrams(normalise(left));
  const b = bigrams(normalise(right));
  if (a.size === 0 || b.size === 0) return 0;
  let overlap = 0;
  a.forEach((item) => {
    if (b.has(item)) overlap += 1;
  });
  return (2 * overlap) / (a.size + b.size);
}

function distanceMs(left: ReconcileRecord, right: ReconcileRecord): number {
  return Math.abs(Date.parse(left.occurredAt) - Date.parse(right.occurredAt));
}

function total(records: readonly ReconcileRecord[]): number {
  return records.reduce((sum, record) => sum + record.amountPaise, 0);
}

function combinations<T>(values: readonly T[], maxSize: number): T[][] {
  const output: T[][] = [];
  const visit = (start: number, group: T[]): void => {
    if (group.length > 0) output.push([...group]);
    if (group.length === maxSize) return;
    for (let index = start; index < values.length; index += 1) {
      group.push(values[index]);
      visit(index + 1, group);
      group.pop();
    }
  };
  visit(0, []);
  return output;
}

function matchId(leftIds: readonly string[], rightIds: readonly string[]): string {
  return `match:${[...leftIds].sort().join('+')}=${[...rightIds].sort().join('+')}`;
}

function freezeMatch(match: ReconciliationMatch): ReconciliationMatch {
  return Object.freeze({
    ...match,
    leftIds: Object.freeze([...match.leftIds]),
    rightIds: Object.freeze([...match.rightIds]),
    reasons: Object.freeze([...match.reasons]),
  });
}

export function reconcileRecords(
  leftRecords: readonly ReconcileRecord[],
  rightRecords: readonly ReconcileRecord[],
  config: ReconciliationConfig = {},
): ReconciliationResult {
  const options = { ...DEFAULTS, ...config };
  const left = [...leftRecords].sort((a, b) => a.id.localeCompare(b.id));
  const right = [...rightRecords].sort((a, b) => a.id.localeCompare(b.id));
  const usedLeft = new Set<string>();
  const usedRight = new Set<string>();
  const matches: ReconciliationMatch[] = [];

  const exactCandidates = left.flatMap((leftRecord) =>
    right
      .filter((rightRecord) => {
        if (leftRecord.amountPaise !== rightRecord.amountPaise) return false;
        if (distanceMs(leftRecord, rightRecord) > options.exactWindowMs) return false;
        const leftRef = normalise(leftRecord.reference);
        const rightRef = normalise(rightRecord.reference);
        if (leftRef && rightRef) return leftRef === rightRef;
        const leftParty = normalise(leftRecord.counterparty);
        const rightParty = normalise(rightRecord.counterparty);
        return Boolean(leftParty && leftParty === rightParty);
      })
      .map((rightRecord) => ({ leftRecord, rightRecord, time: distanceMs(leftRecord, rightRecord) })),
  ).sort((a, b) => a.time - b.time || a.leftRecord.id.localeCompare(b.leftRecord.id));

  exactCandidates.forEach(({ leftRecord, rightRecord }) => {
    if (usedLeft.has(leftRecord.id) || usedRight.has(rightRecord.id)) return;
    usedLeft.add(leftRecord.id);
    usedRight.add(rightRecord.id);
    matches.push(freezeMatch({
      id: matchId([leftRecord.id], [rightRecord.id]),
      method: 'exact',
      leftIds: [leftRecord.id],
      rightIds: [rightRecord.id],
      leftAmountPaise: leftRecord.amountPaise,
      rightAmountPaise: rightRecord.amountPaise,
      deltaPaise: 0,
      confidenceBps: 10_000,
      reasons: ['amount exact', leftRecord.reference ? 'reference exact' : 'counterparty exact'],
    }));
  });

  const fuzzyCandidates = left
    .filter((item) => !usedLeft.has(item.id))
    .flatMap((leftRecord) =>
      right
        .filter((item) => !usedRight.has(item.id))
        .map((rightRecord) => {
          const delta = Math.abs(leftRecord.amountPaise - rightRecord.amountPaise);
          const time = distanceMs(leftRecord, rightRecord);
          const amountScore = delta <= options.fuzzyTolerancePaise
            ? 1 - delta / Math.max(1, options.fuzzyTolerancePaise)
            : 0;
          const timeScore = time <= options.fuzzyWindowMs ? 1 - time / options.fuzzyWindowMs : 0;
          const referenceScore = similarity(leftRecord.reference, rightRecord.reference);
          const partyScore = normalise(leftRecord.counterparty) !== '' &&
            normalise(leftRecord.counterparty) === normalise(rightRecord.counterparty) ? 1 : 0;
          const score = amountScore * 0.58 + timeScore * 0.17 + referenceScore * 0.2 + partyScore * 0.05;
          return { leftRecord, rightRecord, delta, score, referenceScore, timeScore, partyScore };
        })
        .filter((candidate) =>
          candidate.delta <= options.fuzzyTolerancePaise && candidate.score >= options.minimumFuzzyScore,
        ),
    )
    .sort((a, b) => b.score - a.score || a.delta - b.delta || a.leftRecord.id.localeCompare(b.leftRecord.id));

  fuzzyCandidates.forEach((candidate) => {
    const { leftRecord, rightRecord } = candidate;
    if (usedLeft.has(leftRecord.id) || usedRight.has(rightRecord.id)) return;
    usedLeft.add(leftRecord.id);
    usedRight.add(rightRecord.id);
    const reasons = [
      `amount delta ${candidate.delta}p`,
      `time proximity ${Math.round(candidate.timeScore * 100)}%`,
    ];
    if (candidate.referenceScore > 0) reasons.push(`reference similarity ${Math.round(candidate.referenceScore * 100)}%`);
    if (candidate.partyScore > 0) reasons.push('counterparty exact');
    matches.push(freezeMatch({
      id: matchId([leftRecord.id], [rightRecord.id]),
      method: 'fuzzy',
      leftIds: [leftRecord.id],
      rightIds: [rightRecord.id],
      leftAmountPaise: leftRecord.amountPaise,
      rightAmountPaise: rightRecord.amountPaise,
      deltaPaise: leftRecord.amountPaise - rightRecord.amountPaise,
      confidenceBps: Math.round(candidate.score * 10_000),
      reasons,
    }));
  });

  let progress = true;
  while (progress) {
    progress = false;
    const remainingLeft = left.filter((item) => !usedLeft.has(item.id));
    const remainingRight = right.filter((item) => !usedRight.has(item.id));
    const groupCandidates = combinations(remainingLeft, options.maxGroupSize).flatMap((leftGroup) =>
      combinations(remainingRight, options.maxGroupSize)
        .filter((rightGroup) => leftGroup.length > 1 || rightGroup.length > 1)
        .map((rightGroup) => {
          const leftAmount = total(leftGroup);
          const rightAmount = total(rightGroup);
          const delta = Math.abs(leftAmount - rightAmount);
          const size = leftGroup.length + rightGroup.length;
          return { leftGroup, rightGroup, leftAmount, rightAmount, delta, size };
        })
        .filter((candidate) => candidate.delta <= options.fuzzyTolerancePaise),
    ).sort((a, b) =>
      a.delta - b.delta || a.size - b.size ||
      a.leftGroup.map((item) => item.id).join().localeCompare(b.leftGroup.map((item) => item.id).join()),
    );

    const candidate = groupCandidates[0];
    if (!candidate) break;
    candidate.leftGroup.forEach((item) => usedLeft.add(item.id));
    candidate.rightGroup.forEach((item) => usedRight.add(item.id));
    const leftIds = candidate.leftGroup.map((item) => item.id);
    const rightIds = candidate.rightGroup.map((item) => item.id);
    matches.push(freezeMatch({
      id: matchId(leftIds, rightIds),
      method: 'many-to-many',
      leftIds,
      rightIds,
      leftAmountPaise: candidate.leftAmount,
      rightAmountPaise: candidate.rightAmount,
      deltaPaise: candidate.leftAmount - candidate.rightAmount,
      confidenceBps: candidate.delta === 0 ? 9_800 : Math.max(7_500, 9_500 - candidate.delta * 5),
      reasons: [
        `${leftIds.length} expected records ↔ ${rightIds.length} observed records`,
        candidate.delta === 0 ? 'group totals exact' : `group delta ${candidate.delta}p within tolerance`,
      ],
    }));
    progress = true;
  }

  const unmatchedLeft = Object.freeze(left.filter((item) => !usedLeft.has(item.id)));
  const unmatchedRight = Object.freeze(right.filter((item) => !usedRight.has(item.id)));
  const matchedLeftPaise = matches.reduce((sum, match) => sum + match.leftAmountPaise, 0);
  const matchedRightPaise = matches.reduce((sum, match) => sum + match.rightAmountPaise, 0);
  const leftTotalPaise = total(left);

  return Object.freeze({
    matches: Object.freeze(matches.sort((a, b) => a.id.localeCompare(b.id))),
    unmatchedLeft,
    unmatchedRight,
    leftTotalPaise,
    rightTotalPaise: total(right),
    matchedLeftPaise,
    matchedRightPaise,
    coverageBps: leftTotalPaise === 0 ? 10_000 : Math.round((matchedLeftPaise / leftTotalPaise) * 10_000),
  });
}

