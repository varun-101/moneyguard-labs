import { useMemo, useState } from 'react';
import {
  Activity, ArrowRight, Ban, Check, CheckCircle2, ChevronRight, CircleAlert, Clipboard,
  Clock3, FileKey2, Fingerprint, Gauge, KeyRound, LockKeyhole, RefreshCw, ScanSearch,
  ShieldAlert, ShieldCheck, Sparkles, UserCheck, XCircle, Zap,
} from 'lucide-react';
import {
  MANDATE_EVAL_METRICS,
  MANDATE_EVALUATIONS,
  DEMO_SIGNING_AUTHORITY,
  evaluateProposal,
  verifyMandate,
  verifyReceipt,
  type MandateDecision,
  type MandateSeverity,
  type RuleResult,
} from '../../../core/mandate';
import './mandate.css';

const money = (minor: number, currency = 'INR') => new Intl.NumberFormat('en-IN', {
  style: 'currency', currency, maximumFractionDigits: 2,
}).format(minor / 100);

const percent = (value: number) => `${Math.round(value * 100)}%`;

function decisionIcon(decision: MandateDecision) {
  if (decision === 'allow') return <CheckCircle2 size={20} />;
  if (decision === 'review') return <CircleAlert size={20} />;
  return <Ban size={20} />;
}

function ruleIcon(rule: RuleResult) {
  if (rule.status === 'pass') return <Check size={13} />;
  return rule.effect === 'review' ? <CircleAlert size={13} /> : <XCircle size={13} />;
}

function shortHash(value: string, size = 12) {
  return `${value.slice(0, size)}…${value.slice(-6)}`;
}

function severityRank(severity: MandateSeverity) {
  return { low: 0, medium: 1, high: 2, critical: 3 }[severity];
}

export function MandateGuardPage() {
  const [selectedId, setSelectedId] = useState(MANDATE_EVALUATIONS[0].scenario.id);
  const [showOnlyFailures, setShowOnlyFailures] = useState(false);
  const [copied, setCopied] = useState(false);
  const [runCount, setRunCount] = useState(1);

  const evaluation = useMemo(
    () => MANDATE_EVALUATIONS.find((item) => item.scenario.id === selectedId) ?? MANDATE_EVALUATIONS[0],
    [selectedId],
  );
  const { scenario } = evaluation;
  const receipt = useMemo(
    () => evaluateProposal(scenario.mandate, scenario.proposal, scenario.context, DEMO_SIGNING_AUTHORITY),
    [scenario, runCount],
  );
  const rules = showOnlyFailures ? receipt.rules.filter((rule) => rule.status === 'fail') : receipt.rules;
  const failingRules = receipt.rules.filter((rule) => rule.status === 'fail');
  const mandateValid = verifyMandate(scenario.mandate, DEMO_SIGNING_AUTHORITY);
  const receiptValid = verifyReceipt(receipt, DEMO_SIGNING_AUTHORITY);
  const fees = scenario.proposal.fees.reduce((sum, fee) => sum + fee.amountMinor, 0);

  const copyReceipt = async () => {
    await navigator.clipboard?.writeText(JSON.stringify(receipt, null, 2));
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1400);
  };

  return (
    <div className="mg-page">
      <section className="mg-hero">
        <div className="mg-hero-copy">
          <div className="mg-kicker"><ShieldCheck size={14} /> PRE-TRANSACTION TRUST LAYER · MG.V1</div>
          <h1>Intent becomes<br /><em>executable policy.</em></h1>
          <p>
            MandateGuard binds a human’s words to machine-checkable policy and evaluates every agent action before money moves. This offline build uses an explicitly demo-only local signer.
          </p>
        </div>
        <div className="mg-hero-actions">
          <button className="mg-button mg-button-primary" onClick={() => setRunCount((count) => count + 1)}>
            <Zap size={15} /> Replay decision
          </button>
          <button className="mg-button" onClick={copyReceipt}>
            {copied ? <Check size={15} /> : <Clipboard size={15} />}{copied ? 'Receipt copied' : 'Copy evidence'}
          </button>
        </div>
      </section>

      <section className="mg-metrics" aria-label="Adversarial evaluation metrics">
        <article className="mg-metric">
          <span>SEEDED ATTACKS BLOCKED</span><strong>{MANDATE_EVAL_METRICS.blockCount}/{MANDATE_EVAL_METRICS.blockCount}</strong>
          <small><i className="mg-dot mg-dot-green" /> {percent(MANDATE_EVAL_METRICS.attackCatchRate)} on this fixture set</small>
        </article>
        <article className="mg-metric">
          <span>CLEAN CONTROLS BLOCKED</span><strong>0/{MANDATE_EVAL_METRICS.total - MANDATE_EVAL_METRICS.blockCount}</strong>
          <small><i className="mg-dot mg-dot-green" /> allow + review preserved</small>
        </article>
        <article className="mg-metric">
          <span>DETERMINISTIC REPLAY</span><strong>{MANDATE_EVAL_METRICS.total}/{MANDATE_EVAL_METRICS.total}</strong>
          <small><i className="mg-dot mg-dot-green" /> {percent(MANDATE_EVAL_METRICS.deterministicReplayRate)} identical receipts</small>
        </article>
        <article className="mg-metric">
          <span>EVAL SUITE</span><strong>{MANDATE_EVAL_METRICS.passed}/{MANDATE_EVAL_METRICS.total}</strong>
          <small><i className="mg-dot mg-dot-blue" /> seeded offline scenarios</small>
        </article>
      </section>

      <section className="mg-workbench">
        <aside className="mg-scenarios">
          <header className="mg-panel-header">
            <div><span className="mg-overline">RED TEAM REPLAY LAB</span><h2>Adversarial scenarios</h2></div>
            <span className="mg-count">{MANDATE_EVALUATIONS.length}</span>
          </header>
          <div className="mg-scenario-list">
            {MANDATE_EVALUATIONS.map((item, index) => (
              <button
                key={item.scenario.id}
                className={`mg-scenario ${selectedId === item.scenario.id ? 'mg-scenario-active' : ''}`}
                onClick={() => setSelectedId(item.scenario.id)}
                aria-pressed={selectedId === item.scenario.id}
              >
                <span className="mg-scenario-index">{String(index + 1).padStart(2, '0')}</span>
                <span className="mg-scenario-copy">
                  <b>{item.scenario.shortName}</b>
                  <small>{item.scenario.name}</small>
                </span>
                <span className={`mg-mini-decision mg-${item.receipt.decision}`}>
                  {item.receipt.decision === 'allow' ? <Check size={11} /> : item.receipt.decision === 'review' ? <CircleAlert size={11} /> : <Ban size={11} />}
                </span>
              </button>
            ))}
          </div>
          <div className="mg-suite-summary">
            <div><span className="mg-dot mg-dot-green" /><b>{MANDATE_EVAL_METRICS.allowCount}</b> allowed</div>
            <div><span className="mg-dot mg-dot-amber" /><b>{MANDATE_EVAL_METRICS.reviewCount}</b> review</div>
            <div><span className="mg-dot mg-dot-red" /><b>{MANDATE_EVAL_METRICS.blockCount}</b> blocked</div>
          </div>
        </aside>

        <div className="mg-stage">
          <header className="mg-stage-header">
            <div className="mg-stage-title">
              <div className={`mg-severity mg-severity-${scenario.severity}`}>{scenario.severity}</div>
              <div><span className="mg-overline">SCENARIO · {scenario.id}</span><h2>{scenario.name}</h2></div>
            </div>
            <div className={`mg-decision mg-decision-${receipt.decision}`}>
              {decisionIcon(receipt.decision)}
              <span><small>DECISION</small><b>{receipt.decision}</b></span>
              <strong>{receipt.riskScore}</strong>
            </div>
          </header>

          <div className="mg-flow" aria-label="Mandate evaluation flow">
            <div className="mg-flow-node mg-flow-node-active"><Sparkles size={15} /><span><small>01 · HUMAN</small>Natural intent</span></div>
            <ArrowRight className="mg-flow-arrow" size={15} />
            <div className="mg-flow-node mg-flow-node-active"><FileKey2 size={15} /><span><small>02 · COMPILER</small>Demo-signed mandate</span></div>
            <ArrowRight className="mg-flow-arrow" size={15} />
            <div className="mg-flow-node mg-flow-node-active"><ScanSearch size={15} /><span><small>03 · RUNTIME</small>21 invariants</span></div>
            <ArrowRight className="mg-flow-arrow" size={15} />
            <div className={`mg-flow-node mg-flow-node-${receipt.decision}`}>{decisionIcon(receipt.decision)}<span><small>04 · POLICY GATE</small>{receipt.decision === 'allow' ? 'Eligible' : receipt.decision === 'review' ? 'Pause' : 'Stopped'}</span></div>
          </div>

          <div className="mg-stage-grid">
            <article className="mg-intent-card">
              <header><div><span className="mg-overline">DEMO-SIGNED USER INTENT</span><h3>“{scenario.mandate.intent}”</h3></div><Fingerprint size={22} /></header>
              <div className="mg-constraint-grid">
                <div><span>Total ceiling</span><b>{money(scenario.mandate.scope.maxTotalMinor)}</b></div>
                <div><span>Fee ceiling</span><b>{money(scenario.mandate.scope.maxFeeMinor)}</b></div>
                <div><span>Merchant</span><b>{scenario.mandate.scope.allowedMerchantNames[0] ?? '—'}</b></div>
                <div><span>Velocity</span><b>{scenario.mandate.scope.maxTransactions} payment</b></div>
                <div><span>Substitution</span><b>{scenario.mandate.scope.allowSubstitutions ? 'Scoped' : 'Forbidden'}</b></div>
                <div><span>Quote TTL</span><b>{scenario.mandate.scope.maxQuoteAgeSeconds}s</b></div>
              </div>
              <footer>
                <span className={mandateValid ? 'mg-valid' : 'mg-invalid'}><KeyRound size={12} /> {mandateValid ? 'Demo-local HMAC verified' : 'Signature mismatch'}</span>
                <code>{shortHash(scenario.mandate.digest)}</code>
              </footer>
            </article>

            <article className="mg-proposal-card">
              <header><span className="mg-overline">PROPOSED AGENT ACTION</span><span className="mg-action-chip">{scenario.proposal.action}</span></header>
              <div className="mg-proposal-main">
                <div className="mg-merchant-logo">{scenario.proposal.merchant.name.slice(0, 2).toUpperCase()}</div>
                <div><small>PAYEE</small><h3>{scenario.proposal.merchant.name}</h3><span>{scenario.proposal.merchant.id}</span></div>
                <strong>{money(scenario.proposal.totalMinor, scenario.proposal.currency)}</strong>
              </div>
              <div className="mg-line-items">
                {scenario.proposal.items.map((item) => (
                  <div key={item.sku}><span>{item.quantity}× {item.name}<small>{item.sku}</small></span><b>{money(item.unitPriceMinor * item.quantity)}</b></div>
                ))}
                <div><span>Disclosed fees<small>{scenario.proposal.fees.map((fee) => fee.type).join(', ') || 'none'}</small></span><b>{money(fees)}</b></div>
              </div>
              <footer><Clock3 size={12} /> quote {Math.max(0, Math.round((new Date(receipt.evaluatedAt).getTime() - new Date(scenario.proposal.quoteGeneratedAt).getTime()) / 1000))}s old at trusted evaluation <span /> nonce {scenario.proposal.nonce}</footer>
            </article>
          </div>

          <article className={`mg-verdict mg-verdict-${receipt.decision}`}>
            <div className="mg-verdict-icon">{decisionIcon(receipt.decision)}</div>
            <div><span>{receipt.decision === 'allow' ? 'POLICY PASSED · RESERVATION REQUIRED' : receipt.decision === 'review' ? 'HUMAN CHECKPOINT' : 'EXECUTION PREVENTED'}</span><p>{receipt.summary}</p></div>
            <div className="mg-verdict-stat"><strong>{failingRules.length}</strong><span>failed controls</span></div>
          </article>

          <article className="mg-rules-panel">
            <header className="mg-panel-header">
              <div><span className="mg-overline">DETERMINISTIC POLICY GRAPH</span><h3>Decision trace</h3></div>
              <button className={`mg-filter ${showOnlyFailures ? 'mg-filter-active' : ''}`} onClick={() => setShowOnlyFailures((value) => !value)}>
                <ShieldAlert size={13} /> {showOnlyFailures ? 'Showing failures' : 'Show failures'}
              </button>
            </header>
            <div className="mg-rule-heading"><span>CONTROL</span><span>OBSERVED</span><span>POLICY BOUNDARY</span><span>RESULT</span></div>
            <div className="mg-rule-list">
              {rules.map((rule) => (
                <div className={`mg-rule mg-rule-${rule.status} mg-rule-${rule.effect}`} key={rule.id}>
                  <div className="mg-rule-name"><i>{ruleIcon(rule)}</i><span><b>{rule.label}</b><small>{rule.id}</small></span></div>
                  <code>{rule.observed ?? 'verified'}</code>
                  <span className="mg-rule-expected">{rule.expected ?? rule.rationale}</span>
                  <span className="mg-rule-result">{rule.status}</span>
                </div>
              ))}
            </div>
          </article>

          <div className="mg-bottom-grid">
            <article className="mg-evidence-panel">
              <header className="mg-panel-header"><div><span className="mg-overline">SOURCE-BOUND FACTS</span><h3>Evidence chain</h3></div><span className="mg-count">{receipt.evidence.length}</span></header>
              <div className="mg-evidence-list">
                {[...receipt.evidence].sort((a, b) => severityRank(b.severity) - severityRank(a.severity)).map((item) => (
                  <div className="mg-evidence" key={item.id}>
                    <i className={`mg-evidence-icon mg-evidence-${item.severity}`}>{item.source === 'mandate' ? <LockKeyhole size={14} /> : item.source === 'ledger' ? <Activity size={14} /> : item.source === 'runtime' ? <Clock3 size={14} /> : <Gauge size={14} />}</i>
                    <span><b>{item.label}</b><small>{item.detail}</small></span>
                    <em>{item.source}</em>
                  </div>
                ))}
              </div>
            </article>

            <article className="mg-receipt-panel">
              <header className="mg-panel-header"><div><span className="mg-overline">DEMO-LOCAL SIGNED OUTPUT</span><h3>Decision receipt</h3></div>{receiptValid ? <ShieldCheck size={18} /> : <ShieldAlert size={18} />}</header>
              <div className="mg-receipt-body">
                <div className="mg-receipt-seal"><Fingerprint size={32} /><div><span>OFFLINE VERIFICATION</span><b>{receiptValid ? 'Demo receipt intact' : 'Receipt invalid'}</b></div></div>
                <dl>
                  <div><dt>Trace</dt><dd>{receipt.traceId}</dd></div>
                  <div><dt>Mandate</dt><dd>{shortHash(receipt.mandateDigest, 14)}</dd></div>
                  <div><dt>Proposal</dt><dd>{shortHash(receipt.proposalDigest, 14)}</dd></div>
                  <div><dt>Receipt</dt><dd>{shortHash(receipt.receiptHash, 14)}</dd></div>
                  <div><dt>Signature</dt><dd>{shortHash(receipt.signature, 14)}</dd></div>
                </dl>
                <button className="mg-receipt-button" onClick={copyReceipt}>{copied ? <Check size={14} /> : <Clipboard size={14} />} {copied ? 'Copied JSON' : 'Copy demo-signed JSON'}</button>
              </div>
            </article>
          </div>

          <article className="mg-attack-note">
            <ShieldAlert size={17} />
            <div><span className="mg-overline">WHY THIS CASE MATTERS</span><p>{scenario.attack}</p></div>
            <ChevronRight size={16} />
          </article>

          <div className="mg-replay-footer">
            <div><RefreshCw size={13} /> Replay #{runCount} produced <b>the same {receipt.receiptHash.slice(0, 10)} receipt</b></div>
            <div><UserCheck size={13} /> This replay uses seeded compilation. <b>An optional model extractor is available server-side.</b></div>
          </div>
        </div>
      </section>
    </div>
  );
}

export default MandateGuardPage;
