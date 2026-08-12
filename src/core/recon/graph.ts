import type {
  FinanceEdge,
  FinanceEvidence,
  FinanceNode,
  RupeeTrace,
  TraceLeaf,
} from './types';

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

function stableHash(input: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return `fnv1a-${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

function immutableNode(node: FinanceNode): FinanceNode {
  assertPaise(node.amountPaise, `Node ${node.id}`);
  return Object.freeze({
    ...node,
    attributes: node.attributes ? Object.freeze({ ...node.attributes }) : undefined,
  });
}

function immutableEdge(edge: FinanceEdge): FinanceEdge {
  assertPaise(edge.amountPaise, `Edge ${edge.id}`);
  return Object.freeze({ ...edge, evidenceIds: Object.freeze([...edge.evidenceIds]) });
}

function immutableEvidence(evidence: FinanceEvidence): FinanceEvidence {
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

    const uniqueEdgeIds = new Set<string>();
    this.edges = Object.freeze(
      [...edges]
        .sort((left, right) => left.id.localeCompare(right.id))
        .map((edge) => {
          if (uniqueEdgeIds.has(edge.id)) throw new Error(`Duplicate finance edge ${edge.id}`);
          uniqueEdgeIds.add(edge.id);
          if (!uniqueNodeIds.has(edge.from) || !uniqueNodeIds.has(edge.to)) {
            throw new Error(`Edge ${edge.id} references a missing node`);
          }
          return immutableEdge(edge);
        }),
    );
    this.evidence = Object.freeze(
      [...evidence].sort((left, right) => left.id.localeCompare(right.id)).map(immutableEvidence),
    );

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

export function evidenceHash(source: string, assertion: string, sourceRef: string): string {
  return stableHash(`${source}|${assertion}|${sourceRef}`);
}

