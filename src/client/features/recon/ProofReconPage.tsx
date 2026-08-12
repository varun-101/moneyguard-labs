import { useMemo, useState } from 'react';
import {
  Activity,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronRight,
  CircleDotDashed,
  Database,
  FileCheck2,
  Fingerprint,
  GitCompareArrows,
  Layers3,
  LockKeyhole,
  Network,
  ReceiptIndianRupee,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  TriangleAlert,
  WalletCards,
} from 'lucide-react';
import {
  buildSeededProofRecon,
  createReversalJournal,
  transitionJournal,
  type JournalState,
  type ProposedJournal,
} from '../../../core/recon';
import './ProofReconPage.css';

const formatInr = (paise: number, compact = false): string => {
  const rupees = paise / 100;
  if (compact && Math.abs(rupees) >= 100_000) return `₹${(rupees / 100_000).toFixed(2)}L`;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 2,
  }).format(rupees);
};

const formatPercent = (basisPoints: number): string => `${(basisPoints / 100).toFixed(2)}%`;

const stateLabel: Record<JournalState, string> = {
  draft: 'Draft · no ledger impact',
  'maker-proposed': 'Awaiting independent checker',
  'checker-approved': 'Approved · ready to post',
  rejected: 'Rejected by checker',
  posted: 'Posted to ledger',
  reversed: 'Fully reversed',
};

const nodeTone: Record<string, string> = {
  order: 'source',
  payment_attempt: 'payment',
  settlement: 'settlement',
  bank_entry: 'bank',
  fee: 'deduction',
  tax: 'deduction',
};

export function ProofReconPage() {
  const snapshot = useMemo(() => buildSeededProofRecon(), []);
  const [selectedScenario, setSelectedScenario] = useState(snapshot.scenarios[3].id);
  const [selectedNodeId, setSelectedNodeId] = useState('set-9302');
  const [selectedClusterId, setSelectedClusterId] = useState(snapshot.clusters[0].id);
  const [journal, setJournal] = useState<ProposedJournal>(snapshot.journals[0]);
  const [reversal, setReversal] = useState<ProposedJournal | null>(null);

  const scenario = snapshot.scenarios.find((item) => item.id === selectedScenario) ?? snapshot.scenarios[0];
  const selectedNode = snapshot.graph.getNode(selectedNodeId) ?? snapshot.graph.nodes[0];
  const selectedCluster = snapshot.clusters.find((item) => item.id === selectedClusterId) ?? snapshot.clusters[0];
  const relatedEdges = snapshot.graph.edges.filter((edge) => edge.from === selectedNode.id || edge.to === selectedNode.id);
  const relatedEvidenceIds = [...new Set(relatedEdges.flatMap((edge) => [...edge.evidenceIds]))];
  const relatedEvidence = snapshot.graph.evidence.filter((item) => relatedEvidenceIds.includes(item.id));

  const advanceJournal = () => {
    if (journal.state === 'draft') {
      setJournal(transitionJournal(journal, 'submit', { id: 'maya@finance', role: 'maker' }, '2026-08-12T08:24:00.000Z', 'Evidence packet reviewed.'));
    } else if (journal.state === 'maker-proposed') {
      setJournal(transitionJournal(journal, 'approve', { id: 'arun@control', role: 'checker' }, '2026-08-12T08:27:00.000Z', 'Independent amount and beneficiary check passed.'));
    } else if (journal.state === 'checker-approved') {
      setJournal(transitionJournal(journal, 'post', { id: 'ledger-bot', role: 'system' }, '2026-08-12T08:28:00.000Z', 'Posted with content-addressed audit reference.'));
    } else if (journal.state === 'posted') {
      setReversal(createReversalJournal(journal, { id: 'maya@finance', role: 'maker' }, '2026-08-12T08:31:00.000Z'));
    }
  };

  const journalAction = journal.state === 'draft'
    ? 'Submit as maker'
    : journal.state === 'maker-proposed'
      ? 'Approve as checker'
      : journal.state === 'checker-approved'
        ? 'Post journal'
        : journal.state === 'posted'
          ? 'Create exact reversal'
          : 'State locked';

  return (
    <div className="pr-root">
      <div className="pr-noise" aria-hidden="true" />
      <header className="pr-topbar">
        <a className="pr-brand" href="#proofrecon" aria-label="ProofRecon home">
          <span className="pr-brand-mark"><ReceiptIndianRupee size={17} /></span>
          <span>PROOF<span className="pr-brand-muted">/RECON</span></span>
        </a>
        <div className="pr-topbar-context">
          <span className="pr-live-dot" />
          AUG CLOSE · T+1
          <span className="pr-divider" />
          <span className="pr-mono">RUN 08-12-26.04</span>
        </div>
        <div className="pr-topbar-actions">
          <span className="pr-deterministic"><LockKeyhole size={13} /> deterministic</span>
          <button className="pr-icon-button" type="button" aria-label="Replay deterministic run" onClick={() => window.location.hash = 'proofrecon'}>
            <RotateCcw size={15} />
          </button>
        </div>
      </header>

      <section className="pr-hero" id="proofrecon">
        <div className="pr-hero-copy">
          <div className="pr-eyebrow"><span>03</span> AFTER MONEY MOVES</div>
          <h1>Every rupee<br /><em>has a receipt.</em></h1>
          <p>
            A content-addressed finance graph that reconstructs money movement, resolves split flows,
            and keeps every corrective entry behind maker-checker control.
          </p>
        </div>
        <div className="pr-hero-proof">
          <div className="pr-proof-ring" style={{ '--pr-progress': `${snapshot.metrics.traceCoverageBps / 100}%` } as React.CSSProperties}>
            <div className="pr-proof-ring-inner">
              <strong>{formatPercent(snapshot.metrics.traceCoverageBps)}</strong>
              <span>₹ traced</span>
            </div>
          </div>
          <div className="pr-proof-caption">
            <span><CheckCircle2 size={14} /> {formatInr(snapshot.trace.accountedPaise)} accounted</span>
            <span><Fingerprint size={14} /> {snapshot.trace.fingerprint.slice(7, 19)}</span>
          </div>
        </div>
      </section>

      <section className="pr-metrics" aria-label="ProofRecon metrics">
        <article className="pr-metric pr-metric-primary">
          <span className="pr-metric-label"><Activity size={14} /> TRACE COVERAGE</span>
          <strong>{formatPercent(snapshot.metrics.traceCoverageBps)}</strong>
          <small><span className="pr-up">↑</span> selected order graph</small>
        </article>
        <article className="pr-metric">
          <span className="pr-metric-label"><GitCompareArrows size={14} /> RECONCILED VALUE</span>
          <strong>{formatPercent(snapshot.metrics.reconciliationCoverageBps)}</strong>
          <small>{snapshot.metrics.autoMatchedCount} matches in seeded close set</small>
        </article>
        <article className="pr-metric">
          <span className="pr-metric-label"><TriangleAlert size={14} /> OPEN EXCEPTIONS</span>
          <strong>{snapshot.metrics.exceptionCount.toString().padStart(2, '0')}</strong>
          <small>{formatInr(snapshot.metrics.exposurePaise, true)} separate exception queue</small>
        </article>
        <article className="pr-metric">
          <span className="pr-metric-label"><Layers3 size={14} /> ROOT CAUSES</span>
          <strong>{snapshot.metrics.rootCauseClusterCount.toString().padStart(2, '0')}</strong>
          <small>from {snapshot.metrics.exceptionCount} noisy symptoms</small>
        </article>
      </section>

      <section className="pr-scenario-strip" aria-label="Seeded edge cases">
        <div className="pr-strip-label">
          <Sparkles size={14} />
          <span>INSPECT EDGE CASE</span>
        </div>
        <div className="pr-scenario-list">
          {snapshot.scenarios.map((item) => (
            <button
              className={`pr-scenario ${item.id === selectedScenario ? 'pr-scenario-active' : ''}`}
              type="button"
              key={item.id}
              onClick={() => setSelectedScenario(item.id)}
            >
              <span className={`pr-severity-dot pr-severity-${item.severity}`} />
              {item.shortName}
            </button>
          ))}
        </div>
        <div className="pr-scenario-summary">
          <span>{scenario.name}</span>
          <p>{scenario.expectedBehavior}</p>
        </div>
      </section>

      <section className="pr-workspace">
        <article className="pr-panel pr-graph-panel">
          <div className="pr-panel-heading">
            <div>
              <span className="pr-kicker">TEMPORAL FINANCE GRAPH</span>
              <h2>Trace order #7841</h2>
            </div>
            <div className="pr-asof"><span>AS OF</span> 12 AUG · 23:59 IST</div>
          </div>

          <div className="pr-flow" aria-label="Finance flow graph">
            <button className={`pr-node pr-node-${nodeTone.order} ${selectedNodeId === 'ord-7841' ? 'pr-node-selected' : ''}`} type="button" onClick={() => setSelectedNodeId('ord-7841')}>
              <span className="pr-node-icon"><ReceiptIndianRupee size={16} /></span>
              <span className="pr-node-type">ORDER</span>
              <strong>#7841</strong>
              <small>{formatInr(1_250_000)}</small>
            </button>
            <div className="pr-flow-edge"><span>captured</span><ArrowRight size={20} /></div>
            <button className={`pr-node pr-node-${nodeTone.payment_attempt} ${selectedNodeId === 'pay-7841' ? 'pr-node-selected' : ''}`} type="button" onClick={() => setSelectedNodeId('pay-7841')}>
              <span className="pr-node-icon"><WalletCards size={16} /></span>
              <span className="pr-node-type">PAYMENT</span>
              <strong>pay_7841</strong>
              <small>{formatInr(1_250_000)}</small>
            </button>
            <div className="pr-flow-edge"><span>batched T+1</span><ArrowRight size={20} /></div>
            <button className={`pr-node pr-node-${nodeTone.settlement} ${selectedNodeId === 'set-9302' ? 'pr-node-selected' : ''}`} type="button" onClick={() => setSelectedNodeId('set-9302')}>
              <span className="pr-node-icon"><Network size={16} /></span>
              <span className="pr-node-type">SETTLEMENT</span>
              <strong>ST9302</strong>
              <small>{formatInr(1_250_000)} gross</small>
            </button>
            <div className="pr-flow-branch">
              <div className="pr-branch-line" />
              <div className="pr-branch-items">
                <button className={`pr-mini-node pr-mini-node-bank ${selectedNodeId === 'bank-utr-5521' ? 'pr-node-selected' : ''}`} type="button" onClick={() => setSelectedNodeId('bank-utr-5521')}>
                  <span>BANK · UTR5521</span><strong>{formatInr(1_218_000)}</strong><small>97.44% · credited</small>
                </button>
                <button className={`pr-mini-node ${selectedNodeId === 'fee-9302' ? 'pr-node-selected' : ''}`} type="button" onClick={() => setSelectedNodeId('fee-9302')}>
                  <span>FEE</span><strong>{formatInr(25_000)}</strong><small>2.00%</small>
                </button>
                <button className={`pr-mini-node ${selectedNodeId === 'gst-9302' ? 'pr-node-selected' : ''}`} type="button" onClick={() => setSelectedNodeId('gst-9302')}>
                  <span>GST</span><strong>{formatInr(4_500)}</strong><small>0.36%</small>
                </button>
                <button className={`pr-mini-node ${selectedNodeId === 'tds-9302' ? 'pr-node-selected' : ''}`} type="button" onClick={() => setSelectedNodeId('tds-9302')}>
                  <span>TDS</span><strong>{formatInr(2_500)}</strong><small>0.20%</small>
                </button>
              </div>
            </div>
          </div>

          <div className="pr-waterfall">
            <div className="pr-waterfall-title"><span>SETTLEMENT WATERFALL</span><strong>₹12,500.00 = ₹12,180.00 + ₹250.00 + ₹45.00 + ₹25.00</strong></div>
            <div className="pr-waterfall-bar">
              <span className="pr-bar-bank" style={{ width: '97.44%' }} />
              <span className="pr-bar-fee" style={{ width: '2%' }} />
              <span className="pr-bar-gst" style={{ width: '.36%' }} />
              <span className="pr-bar-tds" style={{ width: '.2%' }} />
            </div>
          </div>
        </article>

        <aside className="pr-panel pr-evidence-panel">
          <div className="pr-panel-heading pr-evidence-heading">
            <div>
              <span className="pr-kicker">EVIDENCE INSPECTOR</span>
              <h2>{selectedNode.label}</h2>
            </div>
            <span className="pr-verified"><ShieldCheck size={14} /> VERIFIED</span>
          </div>
          <dl className="pr-node-facts">
            <div><dt>Value</dt><dd>{formatInr(selectedNode.amountPaise)}</dd></div>
            <div><dt>Occurred</dt><dd>{selectedNode.occurredAt.slice(0, 16).replace('T', ' · ')}</dd></div>
            <div><dt>External ref</dt><dd className="pr-mono">{selectedNode.externalRef ?? 'derived'}</dd></div>
          </dl>
          <div className="pr-evidence-list">
            {(relatedEvidence.length ? relatedEvidence : snapshot.graph.evidence.slice(0, 1)).map((item) => (
              <article className="pr-evidence-item" key={item.id}>
                <div className="pr-evidence-icon"><FileCheck2 size={15} /></div>
                <div>
                  <strong>{item.source}</strong>
                  <p>{item.assertion}</p>
                  <span className="pr-hash"><Fingerprint size={11} /> {item.integrityHash}</span>
                </div>
              </article>
            ))}
          </div>
          <div className="pr-proof-footer">
            <Database size={15} />
            <div><strong>Content-addressed proof</strong><span>Source facts remain unchanged by matching or journals.</span></div>
          </div>
        </aside>
      </section>

      <section className="pr-lower-grid">
        <article className="pr-panel pr-match-panel">
          <div className="pr-panel-heading">
            <div><span className="pr-kicker">CONSTRAINT MATCHER</span><h2>Resolved flows</h2></div>
            <span className="pr-count-badge">{snapshot.reconciliation.matches.length} MATCHES</span>
          </div>
          <div className="pr-table-wrap">
            <table className="pr-table">
              <thead><tr><th>Method</th><th>Expected</th><th>Observed</th><th>Delta</th><th>Confidence</th></tr></thead>
              <tbody>
                {snapshot.reconciliation.matches.map((match) => (
                  <tr key={match.id}>
                    <td><span className={`pr-method pr-method-${match.method}`}>{match.method}</span></td>
                    <td><strong>{formatInr(match.leftAmountPaise)}</strong><small>{match.leftIds.length} record{match.leftIds.length > 1 ? 's' : ''}</small></td>
                    <td><strong>{formatInr(match.rightAmountPaise)}</strong><small>{match.rightIds.length} record{match.rightIds.length > 1 ? 's' : ''}</small></td>
                    <td className={match.deltaPaise === 0 ? 'pr-zero' : 'pr-residual'}>{match.deltaPaise === 0 ? '₹0.00' : `${match.deltaPaise > 0 ? '+' : ''}${formatInr(match.deltaPaise)}`}</td>
                    <td><span className="pr-confidence"><i style={{ width: `${match.confidenceBps / 100}%` }} /> </span>{formatPercent(match.confidenceBps)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="pr-match-note"><CircleDotDashed size={14} /> Amount + time never auto-match alone; reference or counterparty evidence is required.</div>
        </article>

        <article className="pr-panel pr-cluster-panel">
          <div className="pr-panel-heading">
            <div><span className="pr-kicker">ROOT CAUSE CLUSTERS</span><h2>8 symptoms → 5 causes</h2></div>
          </div>
          <div className="pr-cluster-list">
            {snapshot.clusters.map((cluster) => (
              <button className={`pr-cluster ${selectedClusterId === cluster.id ? 'pr-cluster-active' : ''}`} type="button" key={cluster.id} onClick={() => setSelectedClusterId(cluster.id)}>
                <span className={`pr-cluster-severity pr-cluster-severity-${cluster.severity}`} />
                <div><strong>{cluster.label}</strong><small>{cluster.exceptionIds.length} exception{cluster.exceptionIds.length > 1 ? 's' : ''} · {formatInr(cluster.exposurePaise)}</small></div>
                <span className="pr-cluster-confidence">{formatPercent(cluster.confidenceBps)}</span>
                <ChevronRight size={15} />
              </button>
            ))}
          </div>
          <div className="pr-cluster-explain">
            <span>DETERMINISTIC FINDING</span>
            <p>{selectedCluster.explanation}</p>
            <strong>{selectedCluster.recommendedAction}</strong>
          </div>
        </article>
      </section>

      <section className="pr-panel pr-journal-panel">
        <div className="pr-journal-copy">
          <span className="pr-kicker">REVERSIBLE CORRECTION · NO AUTO-POST</span>
          <h2>{journal.title}</h2>
          <p>{journal.rationale}</p>
          <div className={`pr-journal-state pr-journal-state-${journal.state}`}>
            <span className="pr-state-pulse" />
            <div><strong>{stateLabel[journal.state]}</strong><small>{journal.audit.length} state-transition audit event{journal.audit.length > 1 ? 's' : ''}</small></div>
          </div>
        </div>
        <div className="pr-entries">
          {journal.entries.map((entry) => (
            <div className="pr-entry" key={`${entry.account}-${entry.side}`}>
              <span className={`pr-entry-side pr-entry-${entry.side}`}>{entry.side === 'debit' ? 'DR' : 'CR'}</span>
              <div><strong>{entry.account}</strong><small>{entry.memo}</small></div>
              <b>{formatInr(entry.amountPaise)}</b>
            </div>
          ))}
          <div className="pr-balanced"><Check size={13} /> Debit = Credit · balanced to the paise</div>
        </div>
        <div className="pr-approval">
          <div className="pr-approval-rail">
            <div className={`pr-approval-step ${journal.maker ? 'pr-step-done' : 'pr-step-current'}`}><span>{journal.maker ? <Check size={12} /> : '1'}</span><div><strong>Maker</strong><small>{journal.maker ?? 'maya@finance'}</small></div></div>
            <i />
            <div className={`pr-approval-step ${journal.checker ? 'pr-step-done' : journal.maker ? 'pr-step-current' : ''}`}><span>{journal.checker ? <Check size={12} /> : '2'}</span><div><strong>Checker</strong><small>{journal.checker ?? 'arun@control'}</small></div></div>
            <i />
            <div className={`pr-approval-step ${journal.state === 'posted' ? 'pr-step-done' : journal.state === 'checker-approved' ? 'pr-step-current' : ''}`}><span>{journal.state === 'posted' ? <Check size={12} /> : '3'}</span><div><strong>Ledger</strong><small>ledger-bot</small></div></div>
          </div>
          <button className="pr-action-button" type="button" onClick={advanceJournal} disabled={journal.state === 'rejected' || Boolean(reversal)}>
            {journal.state === 'posted' ? <RotateCcw size={15} /> : <ShieldCheck size={15} />}
            {reversal ? 'Reversal awaiting checker' : journalAction}
            {!reversal && <ArrowRight size={15} />}
          </button>
          {reversal && <span className="pr-reversal-note"><RotateCcw size={13} /> {reversal.id} · exact inverse · maker-proposed</span>}
        </div>
      </section>

      <footer className="pr-footer">
        <span><span className="pr-live-dot" /> Engine healthy · seeded deterministic replay</span>
        <span className="pr-mono">GRAPH {snapshot.graph.fingerprint.toUpperCase()}</span>
        <span>Integer paise · Asia/Kolkata · SHA-256 evidence</span>
      </footer>
    </div>
  );
}

export default ProofReconPage;
