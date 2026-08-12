import type {
  FinanceEdge,
  FinanceEvidence,
  FinanceNode,
  RupeeTrace,
  TraceLeaf,
} from './types';
import { sha256 } from '../mandate/crypto';

const KNOWN_DISPOSITIONS = new Set([
  'bank_entry',
  'fee',
  'tax',
  'refund',
  'chargeback',
  'payout',
  'journal',
]);

function assertPaise(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${label} must be a non-negative safe integer in paise`);
  }
}

const STRICT_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;

function assertId(value: string, label: string): void {
  if (typeof value !== 'string' || !STRICT_ID.test(value)) throw new Error(`${label} has an invalid id`);
}

function timestamp(value: string, label: string): number {
  if (typeof value !== 'string') throw new Error(`${label} must be a valid UTC ISO timestamp`);
  const parsed = Date.parse(value);
  const canonical = value.includes('.') ? value : value.replace('Z', '.000Z');
  if (!ISO_TIMESTAMP.test(value) || !Number.isFinite(parsed) || new Date(parsed).toISOString() !== canonical) {
    throw new Error(`${label} must be a valid UTC ISO timestamp`);
  }
  return parsed;
}

function stableHash(input: string): string {
  return `sha256:${sha256(input)}`;
}

function immutableNode(node: FinanceNode): FinanceNode {
  assertId(node.id, 'Finance node');
  assertPaise(node.amountPaise, `Node ${node.id}`);
  if (node.currency !== 'INR') throw new Error(`Node ${node.id} has unsupported currency`);
  timestamp(node.occurredAt, `Node ${node.id} occurredAt`);
  if (typeof node.label !== 'string' || !node.label.trim()) throw new Error(`Node ${node.id} must have a label`);
  return Object.freeze({
    ...node,
    attributes: node.attributes ? Object.freeze({ ...node.attributes }) : undefined,
  });
}

function immutableEdge(edge: FinanceEdge): FinanceEdge {
  assertId(edge.id, 'Finance edge');
  assertPaise(edge.amountPaise, `Edge ${edge.id}`);
  timestamp(edge.recordedAt, `Edge ${edge.id} recordedAt`);
  if (typeof edge.label !== 'string' || !edge.label.trim()) throw new Error(`Edge ${edge.id} must have a label`);
  return Object.freeze({ ...edge, evidenceIds: Object.freeze([...edge.evidenceIds]) });
}

function immutableEvidence(evidence: FinanceEvidence): FinanceEvidence {
  assertId(evidence.id, 'Finance evidence');
  timestamp(evidence.observedAt, `Evidence ${evidence.id} observedAt`);
  if (typeof evidence.source !== 'string' || typeof evidence.assertion !== 'string' ||
      typeof evidence.sourceRef !== 'string' || !evidence.source.trim() ||
      !evidence.assertion.trim() || !evidence.sourceRef.trim()) {
    throw new Error(`Evidence ${evidence.id} requires source, assertion, and sourceRef`);
  }
  if (evidence.integrityHash !== evidenceHash(
    evidence.id, evidence.source, evidence.assertion, evidence.observedAt, evidence.sourceRef,
  )) {
    throw new Error(`Evidence ${evidence.id} has an invalid integrity hash`);
  }
  return Object.freeze({ ...evidence });
}

export class TemporalFinanceGraph {
  readonly nodes: readonly FinanceNode[];
  readonly edges: readonly FinanceEdge[];
  readonly evidence: readonly FinanceEvidence[];
  readonly fingerprint: string;

  private readonly nodeById: ReadonlyMap<string, FinanceNode>;
  private readonly edgeByFrom: ReadonlyMap<string, readonly FinanceEdge[]>;

  constructor(
    nodes: readonly FinanceNode[],
    edges: readonly FinanceEdge[],
    evidence: readonly FinanceEvidence[] = [],
  ) {
    const uniqueNodeIds = new Set<string>();
    this.nodes = Object.freeze(
      [...nodes]
        .sort((left, right) => left.id.localeCompare(right.id))
        .map((node) => {
          if (uniqueNodeIds.has(node.id)) throw new Error(`Duplicate finance node ${node.id}`);
          uniqueNodeIds.add(node.id);
          return immutableNode(node);
        }),
    );

    const uniqueEvidenceIds = new Set<string>();
    this.evidence = Object.freeze([...evidence]
      .sort((left, right) => left.id.localeCompare(right.id))
      .map((item) => {
        if (uniqueEvidenceIds.has(item.id)) throw new Error(`Duplicate finance evidence ${item.id}`);
        uniqueEvidenceIds.add(item.id);
        return immutableEvidence(item);
      }));

    const nodeMap = new Map(this.nodes.map((node) => [node.id, node]));
    const evidenceMap = new Map(this.evidence.map((item) => [item.id, item]));
    const uniqueEdgeIds = new Set<string>();
    this.edges = Object.freeze([...edges]
      .sort((left, right) => left.id.localeCompare(right.id))
      .map((edge) => {
        if (uniqueEdgeIds.has(edge.id)) throw new Error(`Duplicate finance edge ${edge.id}`);
        uniqueEdgeIds.add(edge.id);
        const from = nodeMap.get(edge.from);
        const to = nodeMap.get(edge.to);
        if (!from || !to) throw new Error(`Edge ${edge.id} references a missing node`);
        const recordedAt = timestamp(edge.recordedAt, `Edge ${edge.id} recordedAt`);
        if (timestamp(to.occurredAt, `Node ${to.id} occurredAt`) < timestamp(from.occurredAt, `Node ${from.id} occurredAt`)) {
          throw new Error(`Edge ${edge.id} violates event chronology`);
        }
        if (recordedAt < Date.parse(from.occurredAt) || recordedAt < Date.parse(to.occurredAt)) {
          throw new Error(`Edge ${edge.id} was recorded before its endpoint occurred`);
        }
        for (const evidenceId of edge.evidenceIds) {
          const item = evidenceMap.get(evidenceId);
          if (!item) throw new Error(`Edge ${edge.id} references missing evidence ${evidenceId}`);
          if (Date.parse(item.observedAt) > recordedAt) {
            throw new Error(`Edge ${edge.id} references evidence observed after the edge was recorded`);
          }
        }
        if (new Set(edge.evidenceIds).size !== edge.evidenceIds.length) {
          throw new Error(`Edge ${edge.id} contains duplicate evidence ids`);
        }
        return immutableEdge(edge);
      }));

    const outgoingFlow = new Map<string, number>();
    const incomingFlow = new Map<string, number>();
    this.edges.filter((edge) => edge.kind === 'flow').forEach((edge) => {
      const outgoing = (outgoingFlow.get(edge.from) ?? 0) + edge.amountPaise;
      const incoming = (incomingFlow.get(edge.to) ?? 0) + edge.amountPaise;
      if (!Number.isSafeInteger(outgoing) || !Number.isSafeInteger(incoming)) {
        throw new Error(`Flow totals for edge ${edge.id} exceed safe integer range`);
      }
      outgoingFlow.set(edge.from, outgoing);
      incomingFlow.set(edge.to, incoming);
    });
    for (const node of this.nodes) {
      if ((outgoingFlow.get(node.id) ?? 0) > node.amountPaise) {
        throw new Error(`Outgoing flow from ${node.id} exceeds source value`);
      }
      if ((incomingFlow.get(node.id) ?? 0) > node.amountPaise) {
        throw new Error(`Incoming flow to ${node.id} exceeds target capacity`);
      }
    }

    this.nodeById = new Map(this.nodes.map((node) => [node.id, node]));
    const outgoing = new Map<string, FinanceEdge[]>();
    this.edges.forEach((edge) => {
      const current = outgoing.get(edge.from) ?? [];
      current.push(edge);
      outgoing.set(edge.from, current);
    });
    this.edgeByFrom = new Map(
      [...outgoing.entries()].map(([id, values]) => [
        id,
        Object.freeze(values.sort((left, right) => left.id.localeCompare(right.id))),
      ]),
    );

    this.fingerprint = stableHash(
      JSON.stringify({ nodes: this.nodes, edges: this.edges, evidence: this.evidence }),
    );
    Object.freeze(this);
  }

  getNode(id: string): FinanceNode | undefined {
    return this.nodeById.get(id);
  }

  asOf(timestamp: string): TemporalFinanceGraph {
    const cutoff = Date.parse(timestamp);
    if (!Number.isFinite(cutoff)) throw new Error(`Invalid as-of timestamp: ${timestamp}`);
    const nodes = this.nodes.filter((node) => Date.parse(node.occurredAt) <= cutoff);
    const nodeIds = new Set(nodes.map((node) => node.id));
    const edges = this.edges.filter(
      (edge) =>
        Date.parse(edge.recordedAt) <= cutoff && nodeIds.has(edge.from) && nodeIds.has(edge.to),
    );
    const evidenceIds = new Set(edges.flatMap((edge) => [...edge.evidenceIds]));
    return new TemporalFinanceGraph(
      nodes,
      edges,
      this.evidence.filter(
        (item) => evidenceIds.has(item.id) && Date.parse(item.observedAt) <= cutoff,
      ),
    );
  }

  traceEveryRupee(sourceNodeId: string, asOf = '9999-12-31T23:59:59.999Z'): RupeeTrace {
    const graph = asOf.startsWith('9999-') ? this : this.asOf(asOf);
    const source = graph.getNode(sourceNodeId);
    if (!source) throw new Error(`Unknown source node ${sourceNodeId} at ${asOf}`);

    const leaves: TraceLeaf[] = [];
    const walk = (
      node: FinanceNode,
      availablePaise: number,
      path: readonly string[],
      evidenceIds: readonly string[],
      visited: ReadonlySet<string>,
    ): void => {
      if (visited.has(node.id)) {
        leaves.push({
          id: `${node.id}:cycle:${leaves.length}`,
          nodeId: node.id,
          label: `Cycle at ${node.label}`,
          kind: 'cycle',
          amountPaise: availablePaise,
          path,
          evidenceIds,
          accounted: false,
        });
        return;
      }

      const outgoing = (graph.edgeByFrom.get(node.id) ?? []).filter((edge) => edge.kind === 'flow');
      if (outgoing.length === 0) {
        const accounted = KNOWN_DISPOSITIONS.has(node.kind);
        leaves.push({
          id: `${node.id}:leaf:${leaves.length}`,
          nodeId: node.id,
          label: node.label,
          kind: node.kind,
          amountPaise: availablePaise,
          path,
          evidenceIds,
          accounted,
        });
        return;
      }

      let remaining = availablePaise;
      for (const edge of outgoing) {
        if (remaining === 0) break;
        const allocation = Math.min(edge.amountPaise, remaining);
        if (allocation === 0) continue;
        const target = graph.getNode(edge.to);
        if (!target) continue;
        walk(
          target,
          allocation,
          [...path, target.id],
          [...new Set([...evidenceIds, ...edge.evidenceIds])],
          new Set([...visited, node.id]),
        );
        remaining -= allocation;
      }

      if (remaining > 0) {
        leaves.push({
          id: `${node.id}:unallocated:${leaves.length}`,
          nodeId: node.id,
          label: `Unallocated at ${node.label}`,
          kind: 'unallocated',
          amountPaise: remaining,
          path,
          evidenceIds,
          accounted: false,
        });
      }
    };

    walk(source, source.amountPaise, [source.id], [], new Set());
    const accountedPaise = leaves
      .filter((leaf) => leaf.accounted)
      .reduce((total, leaf) => total + leaf.amountPaise, 0);
    const unaccountedPaise = source.amountPaise - accountedPaise;
    const coverageBps = source.amountPaise === 0
      ? 10_000
      : Math.round((accountedPaise / source.amountPaise) * 10_000);

    return Object.freeze({
      sourceNodeId,
      sourceAmountPaise: source.amountPaise,
      asOf,
      leaves: Object.freeze(leaves.map((leaf) => Object.freeze({ ...leaf }))),
      accountedPaise,
      unaccountedPaise,
      coverageBps,
      fingerprint: stableHash(JSON.stringify(leaves)),
    });
  }
}

export function evidenceHash(id: string, source: string, assertion: string, observedAt: string, sourceRef: string): string {
  return stableHash(JSON.stringify({ id, source, assertion, observedAt, sourceRef }));
}
