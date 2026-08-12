import { useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BadgeCheck,
  Ban,
  CircleDot,
  Clock3,
  GitBranch,
  Play,
  RefreshCcw,
  RotateCcw,
  Route,
  ShieldCheck,
  Sparkles,
  Waves,
  Zap,
} from 'lucide-react';
import {
  INCIDENTS,
  RailTwinEngine,
  type IncidentId,
  type RailAnomaly,
  type RailTwinSnapshot,
  type TelemetrySample,
} from '../../../core/rail';

const percent = (value: number) => `${(value * 100).toFixed(1)}%`;
const number = new Intl.NumberFormat('en-IN');

function Sparkline({ values, label, tone = 'blue' }: { values: number[]; label: string; tone?: 'blue' | 'green' | 'amber' | 'red' }) {
  const width = 160;
  const height = 42;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = Math.max(0.001, max - min);
  const points = values
    .map((value, index) => `${(index / Math.max(1, values.length - 1)) * width},${height - ((value - min) / range) * (height - 8) - 4}`)
    .join(' ');
  return (
    <svg className={`rt-spark rt-spark-${tone}`} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label}>
      <polyline points={points} fill="none" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function routeTone(sample: TelemetrySample, anomalies: RailAnomaly[]) {
  const own = anomalies.filter((item) => item.routeId === sample.routeId && item.metric !== 'telemetryIntegrity');
  return own.some((item) => item.severity === 'critical') ? 'bad' : own.length ? 'warn' : 'good';
}

function StatusPill({ snapshot }: { snapshot: RailTwinSnapshot }) {
  return (
    <span className={`rt-status rt-status-${snapshot.status}`}>
      <span /> {snapshot.status === 'degraded' ? 'incident active' : snapshot.status}
    </span>
  );
}

function RailTopology({ snapshot }: { snapshot: RailTwinSnapshot }) {
  const totalVolume = snapshot.latest.reduce((sum, sample) => sum + sample.volume, 0);
  return (
    <section className="rt-panel rt-topology">
      <header className="rt-panel-head">
        <div>
          <span>LIVE DEPENDENCY GRAPH</span>
          <h2>Payment rail topology</h2>
        </div>
        <div className="rt-live"><Waves size={13} /> streaming · T+{snapshot.tick}</div>
      </header>
      <div className="rt-topology-body">
        <div className="rt-source-node">
          <span className="rt-node-icon"><Zap size={16} /></span>
          <div><strong>Razorpay Edge</strong><small>{number.format(totalVolume)} tx/min</small></div>
        </div>
        <div className="rt-trunk"><i /><span>smart router</span></div>
        <div className="rt-routes">
          {snapshot.latest.map((sample) => {
            const route = snapshot.routes.find((item) => item.id === sample.routeId)!;
            const tone = routeTone(sample, snapshot.anomalies);
            return (
              <div className={`rt-route rt-route-${tone}`} key={route.id}>
                <div className="rt-route-line"><i /></div>
                <div className="rt-route-card">
                  <div className="rt-route-title">
                    <span className="rt-health-dot" />
                    <strong>{route.label}</strong>
                    <small>{route.kind}</small>
                  </div>
                  <div className="rt-route-stats">
                    <span><b>{percent(sample.successRate)}</b> success</span>
                    <span><b>{number.format(sample.p95LatencyMs)}ms</b> p95</span>
                    <span><b>{percent(sample.timeoutRate)}</b> unknown</span>
                  </div>
                  <Sparkline
                    label={`${route.label} recent success-rate trend`}
                    tone={tone === 'bad' ? 'red' : tone === 'warn' ? 'amber' : 'green'}
                    values={snapshot.frames.map((frame) => frame.accepted.find((item) => item.routeId === route.id)?.successRate ?? route.baseline.successRate)}
                  />
                  <div className="rt-deps">
                    {route.dependencies.slice(1).map((dependency) => <span key={dependency}>{dependency}</span>)}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
      <footer className="rt-panel-foot">
        <span><CircleDot size={12} /> Processor + webhook telemetry</span>
        <span><ShieldCheck size={12} /> Invalid sources quarantined before scoring</span>
      </footer>
    </section>
  );
}

function DiagnosisCard({ snapshot }: { snapshot: RailTwinSnapshot }) {
  const { diagnosis } = snapshot;
  return (
    <section className="rt-panel rt-diagnosis">
      <header className="rt-panel-head">
        <div><span>CAUSAL ENGINE</span><h2>Diagnosis</h2></div>
        <span className="rt-confidence">{Math.round(diagnosis.confidence * 100)}% confidence</span>
      </header>
      <div className="rt-diagnosis-body">
        <div className={`rt-cause-icon ${diagnosis.rootCause === 'none' ? 'rt-cause-ok' : ''}`}>
          {diagnosis.rootCause === 'none' ? <BadgeCheck /> : <AlertTriangle />}
        </div>
        <p className="rt-micro">LIKELY ROOT CAUSE</p>
        <h3>{diagnosis.title}</h3>
        <code>{diagnosis.rootCause}</code>
        <div className="rt-chain">
          {diagnosis.chain.map((item, index) => (
            <div key={item}>
              <span>{index + 1}</span><p>{item}</p>{index < diagnosis.chain.length - 1 && <ArrowRight size={12} />}
            </div>
          ))}
        </div>
        <div className="rt-evidence-list">
          {diagnosis.evidence.map((item) => (
            <div key={item.label}>
              <span>{item.label}</span><strong>{item.value}</strong><small>{item.source}</small>
            </div>
          ))}
        </div>
        <div className="rt-recommendation">
          <Sparkles size={15} />
          <p><span>SAFE NEXT ACTION</span>{diagnosis.recommendedAction}</p>
        </div>
      </div>
    </section>
  );
}

function OutcomeSafety({ snapshot }: { snapshot: RailTwinSnapshot }) {
  return (
    <section className="rt-panel rt-outcomes">
      <header className="rt-panel-head">
        <div><span>STATE SAFETY</span><h2>Unknown is not failure</h2></div>
        <span className="rt-rule">INVARIANT R-07</span>
      </header>
      <div className="rt-outcome-body">
        <div className="rt-state-flow">
          <span>created</span><i /><span>pending</span><i className="rt-dash" /><span className="rt-unknown">unknown</span>
          <div className="rt-fork"><b>succeeded</b><b>failed</b></div>
        </div>
        <div className="rt-trace-list">
          {snapshot.payments.map((payment) => (
            <div className="rt-trace" key={payment.id}>
              <div><code>{payment.id}</code><small>{payment.routeId} · provider:{payment.providerStatus}</small></div>
              <span className={`rt-outcome rt-outcome-${payment.outcome}`}>{payment.outcome}</span>
              <div className={payment.safeToRetry ? 'rt-retry-safe' : 'rt-retry-block'}>
                {payment.safeToRetry ? <RefreshCcw size={12} /> : <Ban size={12} />}
                {payment.safeToRetry ? 'retry permitted' : 'retry blocked'}
              </div>
            </div>
          ))}
        </div>
        <p className="rt-safety-note"><ShieldCheck size={15} /> A transport timeout never becomes <b>failed</b> without terminal provider evidence. This prevents duplicate collection during UPI slow-success.</p>
      </div>
    </section>
  );
}

function Counterfactual({ snapshot, onSimulate, onCanary }: { snapshot: RailTwinSnapshot; onSimulate: () => void; onCanary: () => void }) {
  const simulation = snapshot.simulation;
  const canaryAction = snapshot.canary.status === 'running' ? 'Replay seeded cohort' : 'Seeded canary at 10%';
  return (
    <section className="rt-panel rt-counterfactual">
      <header className="rt-panel-head">
        <div><span>COUNTERFACTUAL</span><h2>What if we reroute?</h2></div>
        <button className="rt-ghost" onClick={onSimulate}><Play size={13} /> Run 500 shadows</button>
      </header>
      <div className="rt-counter-body">
        <div className="rt-route-choice">
          <div><small>FROM</small><strong>UPI · Axis</strong><span>active degradation</span></div>
          <ArrowRight />
          <div><small>TO</small><strong>UPI · ICICI</strong><span>independent issuer</span></div>
        </div>
        {!simulation ? (
          <div className="rt-empty-sim"><GitBranch size={23} /><p>Run a shadow cohort. This prototype never moves live traffic.</p></div>
        ) : (
          <>
            <div className="rt-projections">
              <div><small>PROJECTED SUCCESS</small><strong>{percent(simulation.projectedSuccessRate)}</strong><span>vs {percent(simulation.currentSuccessRate)}</span></div>
              <div><small>PROJECTED P95</small><strong>{number.format(simulation.projectedP95LatencyMs)}ms</strong><span>vs {number.format(simulation.currentP95LatencyMs)}ms</span></div>
              <div><small>RECOVERED / 500</small><strong>+{simulation.estimatedRecoveredPayments}</strong><span>{Math.round(simulation.confidence * 100)}% confidence</span></div>
            </div>
            {simulation.blockers.length > 0 && <div className="rt-blockers">{simulation.blockers.map((item) => <p key={item}><Ban size={12} />{item}</p>)}</div>}
            <div className="rt-assumptions">
              {simulation.assumptions.map((item) => <span key={item}><BadgeCheck size={11} />{item}</span>)}
            </div>
          </>
        )}
        <div className="rt-canary-bar">
          <div>
            <span className={`rt-canary-state rt-canary-${snapshot.canary.status}`}>{snapshot.canary.status}</span>
            <p>{snapshot.canary.reason}</p>
          </div>
          <button className="rt-primary" disabled={!simulation || ['expanded', 'rolled-back', 'held'].includes(snapshot.canary.status)} onClick={onCanary}><Route size={14} /> {canaryAction}</button>
        </div>
        <div className="rt-guardrails">
          <span>MAX TRAFFIC <b>{snapshot.canary.guardrails.maxTrafficPercent}%</b></span>
          <span>UNKNOWN RATE <b>≤{percent(snapshot.canary.guardrails.maxUnknownRate)}</b></span>
          <span>LATENCY REGRESSION <b>≤{snapshot.canary.guardrails.maxLatencyRegressionPercent}%</b></span>
          <span>ROLLBACK <b>automatic</b></span>
        </div>
      </div>
    </section>
  );
}

function Evaluation({ snapshot }: { snapshot: RailTwinSnapshot }) {
  const passing = snapshot.evalMetrics.filter((metric) => metric.passed).length;
  return (
    <section className="rt-panel rt-eval">
      <header className="rt-panel-head"><div><span>ADVERSARIAL EVAL</span><h2>Safety scorecard</h2></div><span className="rt-eval-pass">{passing} / {snapshot.evalMetrics.length} passing</span></header>
      <div className="rt-eval-grid">
        {snapshot.evalMetrics.map((metric) => (
          <div key={metric.id}>
            <span className={`rt-eval-check ${metric.passed ? '' : 'rt-eval-fail'}`}>{metric.passed ? <BadgeCheck size={14} /> : <AlertTriangle size={14} />}</span>
            <p>{metric.label}</p>
            <strong>{metric.value}{metric.unit === '%' ? '%' : ` ${metric.unit}${metric.value === 1 ? '' : 's'}`}</strong>
            <small>{metric.detail}</small>
          </div>
        ))}
      </div>
    </section>
  );
}

function AuditTrail({ snapshot }: { snapshot: RailTwinSnapshot }) {
  return (
    <section className="rt-panel rt-audit">
      <header className="rt-panel-head"><div><span>SHA-256 TRACE</span><h2>Decision audit</h2></div><code title="Computed SHA-256 digest of ordered audit events">{snapshot.auditFingerprint.replace('sha256-', 'sha256:').slice(0, 18)}…</code></header>
      <div className="rt-audit-list">
        {[...snapshot.auditEvents].reverse().slice(0, 7).map((event) => (
          <div key={event.sequence}><span>T+{event.tick}.{event.sequence}</span><i /><p>{event.message}</p></div>
        ))}
      </div>
    </section>
  );
}

export function RailTwinPage() {
  const engine = useRef(new RailTwinEngine('issuer-brownout'));
  const [snapshot, setSnapshot] = useState(() => engine.current.getSnapshot());
  const [selected, setSelected] = useState<IncidentId>('issuer-brownout');

  const anomalyCount = snapshot.anomalies.filter((item) => item.metric !== 'telemetryIntegrity').length;
  const quarantinedCount = useMemo(
    () => snapshot.frames.reduce((sum, frame) => sum + frame.quarantined.length, 0),
    [snapshot.frames],
  );

  const loadScenario = (scenario: IncidentId) => {
    setSelected(scenario);
    setSnapshot(engine.current.reset(scenario));
  };
  const advance = () => {
    engine.current.advance();
    setSnapshot(engine.current.getSnapshot());
  };
  const simulate = () => {
    engine.current.simulate();
    setSnapshot(engine.current.getSnapshot());
  };
  const canary = () => {
    if (snapshot.canary.status === 'running') engine.current.ingestCanaryObservation();
    else engine.current.canaryRoute();
    setSnapshot(engine.current.getSnapshot());
  };

  return (
    <div className="rt-page">
      <style>{RAIL_TWIN_CSS}</style>
      <header className="rt-hero">
        <div>
          <p className="rt-kicker"><Activity size={13} /> AUTONOMOUS PAYMENT RELIABILITY</p>
          <h1>See failure <em>before</em><br />it becomes loss.</h1>
          <p className="rt-lede">A deterministic digital twin that observes every rail, separates uncertainty from failure, and proves a safer route before moving a single live payment.</p>
        </div>
        <div className="rt-hero-actions">
          <StatusPill snapshot={snapshot} />
          <button className="rt-secondary" onClick={() => loadScenario(selected)}><RotateCcw size={14} /> Replay</button>
          <button className="rt-primary" onClick={advance}><Waves size={14} /> Stream next frame</button>
        </div>
      </header>

      <section className="rt-scenario-strip" aria-label="Incident scenarios">
        <div className="rt-scenario-label"><span>SEEDED INCIDENTS</span><small>deterministic · replayable</small></div>
        <div className="rt-scenario-tabs" role="tablist" aria-label="Seeded incident scenarios">
          {INCIDENTS.filter((item) => item.id !== 'healthy').map((incident) => (
            <button
              key={incident.id}
              className={selected === incident.id ? 'rt-scenario-active' : ''}
              onClick={() => loadScenario(incident.id)}
              title={incident.summary}
              role="tab"
              aria-selected={selected === incident.id}
            >
              <i style={{ background: incident.accent }} />{incident.name}
            </button>
          ))}
        </div>
      </section>

      <section className="rt-metrics">
        <div><span><Activity size={13} /> TRUSTED SIGNALS</span><strong>{snapshot.latest.length}</strong><small>active streams</small></div>
        <div><span><AlertTriangle size={13} /> ANOMALIES</span><strong>{anomalyCount}</strong><small>vs adaptive baseline</small></div>
        <div><span><Clock3 size={13} /> UNKNOWN OUTCOMES</span><strong>{snapshot.payments.filter((item) => item.outcome === 'unknown').length}</strong><small>retries suppressed</small></div>
        <div><span><ShieldCheck size={13} /> QUARANTINED</span><strong>{quarantinedCount}</strong><small>cannot affect routing</small></div>
      </section>

      <div className="rt-main-grid"><RailTopology snapshot={snapshot} /><DiagnosisCard snapshot={snapshot} /></div>
      <div className="rt-two-grid"><OutcomeSafety snapshot={snapshot} /><Counterfactual snapshot={snapshot} onSimulate={simulate} onCanary={canary} /></div>
      <div className="rt-bottom-grid"><Evaluation snapshot={snapshot} /><AuditTrail snapshot={snapshot} /></div>
    </div>
  );
}

const RAIL_TWIN_CSS = `
.rt-page{width:min(1460px,calc(100% - 48px));margin:0 auto;padding:38px 0 72px;color:#f6f7fb}.rt-page button{font:inherit}.rt-hero{display:flex;align-items:flex-end;justify-content:space-between;gap:36px;margin-bottom:30px}.rt-kicker{display:flex;align-items:center;gap:9px;margin:0 0 14px;color:#68dbe9;font:10px var(--mono,monospace);letter-spacing:.14em}.rt-hero h1{margin:0;font-size:clamp(42px,5vw,72px);line-height:.96;letter-spacing:-.065em}.rt-hero h1 em{color:#747b8e;font-style:normal}.rt-lede{max-width:760px;margin:20px 0 0;color:#9aa0af;line-height:1.65;font-size:15px}.rt-hero-actions{display:flex;align-items:center;justify-content:flex-end;gap:9px;flex-wrap:wrap}.rt-primary,.rt-secondary,.rt-ghost{display:inline-flex;align-items:center;justify-content:center;gap:7px;border-radius:9px;padding:10px 14px;cursor:pointer;color:#fff;font-size:11px;font-weight:700;transition:.18s ease}.rt-primary{border:1px solid #4774ff;background:#4774ff;box-shadow:0 10px 30px rgba(71,116,255,.2)}.rt-secondary,.rt-ghost{border:1px solid rgba(255,255,255,.12);background:rgba(255,255,255,.035)}.rt-ghost{padding:8px 11px;color:#aeb4c2}.rt-primary:hover,.rt-secondary:hover,.rt-ghost:hover{transform:translateY(-1px);border-color:rgba(255,255,255,.3)}.rt-primary:disabled{opacity:.35;cursor:not-allowed;transform:none}.rt-status{display:inline-flex;align-items:center;gap:8px;padding:9px 11px;border:1px solid rgba(255,190,98,.22);border-radius:9px;background:rgba(255,190,98,.07);color:#ffbe62;font:9px var(--mono,monospace);letter-spacing:.08em;text-transform:uppercase}.rt-status>span{width:7px;height:7px;border-radius:50%;background:currentColor;box-shadow:0 0 13px currentColor}.rt-status-observing{color:#65e6a7;border-color:rgba(101,230,167,.22);background:rgba(101,230,167,.07)}.rt-status-contained{color:#57d9e8;border-color:rgba(87,217,232,.22);background:rgba(87,217,232,.07)}
.rt-scenario-strip{display:flex;align-items:center;gap:15px;padding:10px;border:1px solid rgba(255,255,255,.085);border-radius:14px;background:rgba(16,18,24,.82);overflow:hidden;margin-bottom:12px}.rt-scenario-label{padding:0 9px;min-width:135px}.rt-scenario-label span,.rt-scenario-label small{display:block}.rt-scenario-label span{font:9px var(--mono,monospace);letter-spacing:.1em}.rt-scenario-label small{margin-top:4px;color:#6f7584;font-size:9px}.rt-scenario-tabs{display:flex;gap:6px;overflow-x:auto;scrollbar-width:none}.rt-scenario-tabs button{white-space:nowrap;display:flex;align-items:center;gap:7px;border:1px solid transparent;border-radius:8px;padding:8px 10px;background:transparent;color:#848b9b;cursor:pointer;font-size:10px}.rt-scenario-tabs button:hover{color:#fff;background:rgba(255,255,255,.035)}.rt-scenario-tabs button.rt-scenario-active{color:#fff;border-color:rgba(71,116,255,.3);background:rgba(71,116,255,.11)}.rt-scenario-tabs i{width:6px;height:6px;border-radius:50%;box-shadow:0 0 9px currentColor}
.rt-metrics{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-bottom:12px}.rt-metrics>div{position:relative;min-height:104px;padding:15px 17px;border:1px solid rgba(255,255,255,.085);border-radius:13px;background:rgba(16,18,24,.75);overflow:hidden}.rt-metrics>div:after{content:'';position:absolute;width:80px;height:80px;right:-28px;top:-30px;border-radius:50%;background:#4774ff;filter:blur(45px);opacity:.12}.rt-metrics span{display:flex;align-items:center;gap:7px;color:#7d8494;font:9px var(--mono,monospace);letter-spacing:.08em}.rt-metrics strong{display:block;margin-top:10px;font-size:27px;letter-spacing:-.05em}.rt-metrics small{color:#6f7584;font-size:9px}
.rt-main-grid{display:grid;grid-template-columns:minmax(0,1.75fr) minmax(330px,.8fr);gap:12px;margin-bottom:12px}.rt-two-grid,.rt-bottom-grid{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:12px}.rt-bottom-grid{grid-template-columns:1.25fr .75fr}.rt-panel{border:1px solid rgba(255,255,255,.09);border-radius:15px;background:rgba(16,18,24,.84);box-shadow:0 20px 70px rgba(0,0,0,.18);overflow:hidden}.rt-panel-head{min-height:53px;padding:0 17px;display:flex;align-items:center;justify-content:space-between;gap:12px;border-bottom:1px solid rgba(255,255,255,.075)}.rt-panel-head h2{margin:2px 0 0;font-size:12px}.rt-panel-head>div>span{color:#717888;font:8px var(--mono,monospace);letter-spacing:.12em}.rt-panel-foot{padding:11px 16px;border-top:1px solid rgba(255,255,255,.065);display:flex;justify-content:space-between;gap:14px;color:#737a8b;font:8px var(--mono,monospace);letter-spacing:.05em}.rt-panel-foot span{display:flex;align-items:center;gap:6px}.rt-live{display:flex;align-items:center;gap:6px;color:#65e6a7;font:8px var(--mono,monospace);text-transform:uppercase;letter-spacing:.08em}
.rt-topology-body{display:grid;grid-template-columns:150px 84px 1fr;align-items:center;min-height:404px;padding:20px}.rt-source-node{display:flex;align-items:center;gap:10px;padding:14px;border:1px solid rgba(71,116,255,.35);border-radius:11px;background:rgba(71,116,255,.09);box-shadow:0 0 40px rgba(71,116,255,.09)}.rt-source-node .rt-node-icon{width:30px;height:30px;display:grid;place-items:center;border-radius:8px;background:#4774ff}.rt-source-node strong,.rt-source-node small{display:block}.rt-source-node strong{font-size:11px}.rt-source-node small{margin-top:3px;color:#747b8b;font:8px var(--mono,monospace)}.rt-trunk{height:100%;position:relative;display:flex;align-items:center}.rt-trunk:before{content:'';position:absolute;left:0;right:0;top:50%;height:1px;background:linear-gradient(90deg,#4774ff,rgba(71,116,255,.28))}.rt-trunk i{position:absolute;right:0;top:12%;bottom:12%;width:1px;background:rgba(71,116,255,.28)}.rt-trunk span{position:relative;margin:auto;padding:4px;background:#11131a;color:#687086;font:7px var(--mono,monospace);transform:rotate(-90deg);white-space:nowrap}.rt-routes{display:grid;gap:8px}.rt-route{display:grid;grid-template-columns:32px 1fr;align-items:center}.rt-route-line{height:100%;position:relative}.rt-route-line:before{content:'';position:absolute;left:0;right:0;top:50%;height:1px;background:rgba(71,116,255,.28)}.rt-route-line i{position:absolute;right:-2px;top:calc(50% - 3px);width:6px;height:6px;border-radius:50%;background:#65e6a7;box-shadow:0 0 10px currentColor}.rt-route-bad .rt-route-line i{background:#ff6b71}.rt-route-warn .rt-route-line i{background:#ffbe62}.rt-route-card{display:grid;grid-template-columns:1fr auto;grid-template-areas:'title spark' 'stats spark' 'deps deps';gap:8px 16px;padding:11px 13px;border:1px solid rgba(255,255,255,.08);border-radius:10px;background:rgba(255,255,255,.018)}.rt-route-bad .rt-route-card{border-color:rgba(255,107,113,.32);background:rgba(255,107,113,.045)}.rt-route-warn .rt-route-card{border-color:rgba(255,190,98,.25)}.rt-route-title{grid-area:title;display:flex;align-items:center;gap:7px}.rt-route-title .rt-health-dot{width:6px;height:6px;border-radius:50%;background:#65e6a7}.rt-route-bad .rt-health-dot{background:#ff6b71}.rt-route-warn .rt-health-dot{background:#ffbe62}.rt-route-title strong{font-size:11px}.rt-route-title small{padding:2px 5px;border:1px solid rgba(255,255,255,.08);border-radius:4px;color:#72798a;font:7px var(--mono,monospace)}.rt-route-stats{grid-area:stats;display:flex;gap:15px;color:#6e7585;font-size:8px}.rt-route-stats b{color:#cfd3dc;font-weight:600}.rt-spark{grid-area:spark;width:110px;height:38px;align-self:center;overflow:visible}.rt-spark polyline{stroke-width:1.5}.rt-spark-green polyline{stroke:#65e6a7}.rt-spark-red polyline{stroke:#ff6b71}.rt-spark-amber polyline{stroke:#ffbe62}.rt-spark-blue polyline{stroke:#4774ff}.rt-deps{grid-area:deps;display:flex;gap:5px;flex-wrap:wrap}.rt-deps span{color:#626a7a;font:7px var(--mono,monospace);padding:2px 5px;border-radius:4px;background:rgba(255,255,255,.025)}
.rt-confidence,.rt-rule,.rt-eval-pass{color:#57d9e8;font:8px var(--mono,monospace);letter-spacing:.06em}.rt-diagnosis-body{padding:21px}.rt-cause-icon{width:43px;height:43px;display:grid;place-items:center;border:1px solid rgba(255,107,113,.3);border-radius:11px;color:#ff6b71;background:rgba(255,107,113,.08)}.rt-cause-ok{color:#65e6a7;border-color:rgba(101,230,167,.3);background:rgba(101,230,167,.08)}.rt-micro{margin:17px 0 6px;color:#747b8b;font:8px var(--mono,monospace);letter-spacing:.11em}.rt-diagnosis h3{margin:0 0 7px;font-size:19px;line-height:1.25;letter-spacing:-.03em}.rt-diagnosis code{color:#ffbe62;font:9px var(--mono,monospace)}.rt-chain{margin:20px 0;display:grid;gap:0}.rt-chain>div{min-height:35px;display:grid;grid-template-columns:23px 1fr 13px;align-items:center;gap:8px}.rt-chain>div>span{width:20px;height:20px;display:grid;place-items:center;border:1px solid rgba(255,255,255,.1);border-radius:50%;color:#8a91a1;font:8px var(--mono,monospace)}.rt-chain p{margin:0;color:#aeb3bf;font-size:9px}.rt-chain svg{color:#525968}.rt-evidence-list{border-top:1px solid rgba(255,255,255,.07)}.rt-evidence-list>div{display:grid;grid-template-columns:1fr auto;padding:11px 0;border-bottom:1px solid rgba(255,255,255,.06)}.rt-evidence-list span{color:#797f8e;font-size:8px}.rt-evidence-list strong{font-size:9px}.rt-evidence-list small{grid-column:1/-1;margin-top:3px;color:#555c6c;font:7px var(--mono,monospace)}.rt-recommendation{margin-top:15px;display:flex;align-items:flex-start;gap:9px;padding:11px;border:1px solid rgba(87,217,232,.16);border-radius:9px;background:rgba(87,217,232,.045);color:#57d9e8}.rt-recommendation p{margin:0;color:#b6bbc6;font-size:9px;line-height:1.5}.rt-recommendation p span{display:block;margin-bottom:3px;color:#57d9e8;font:7px var(--mono,monospace);letter-spacing:.08em}
.rt-outcome-body,.rt-counter-body{padding:18px}.rt-state-flow{position:relative;display:flex;align-items:center;justify-content:center;gap:7px;padding:10px 0 42px}.rt-state-flow>span{padding:5px 8px;border:1px solid rgba(255,255,255,.09);border-radius:6px;color:#8d94a4;font:8px var(--mono,monospace)}.rt-state-flow>i{width:23px;border-top:1px solid #4d5565}.rt-state-flow>i.rt-dash{border-top-style:dashed}.rt-state-flow .rt-unknown{color:#ffbe62;border-color:rgba(255,190,98,.3);background:rgba(255,190,98,.06)}.rt-fork{position:absolute;left:calc(50% + 58px);top:49px;display:flex;gap:7px}.rt-fork:before{content:'';position:absolute;left:50%;bottom:100%;height:9px;border-left:1px dashed #4d5565}.rt-fork b{padding:4px 6px;border-radius:5px;background:rgba(101,230,167,.06);color:#65e6a7;font:7px var(--mono,monospace)}.rt-fork b:last-child{background:rgba(255,107,113,.06);color:#ff6b71}.rt-trace-list{display:grid;gap:7px}.rt-trace{display:grid;grid-template-columns:1fr auto 115px;align-items:center;gap:10px;padding:10px;border:1px solid rgba(255,255,255,.07);border-radius:8px;background:rgba(255,255,255,.015)}.rt-trace code,.rt-trace small{display:block}.rt-trace code{font:8px var(--mono,monospace);color:#d2d5dd}.rt-trace small{margin-top:3px;color:#666d7d;font-size:7px}.rt-outcome,.rt-retry-safe,.rt-retry-block{font:7px var(--mono,monospace);text-transform:uppercase;letter-spacing:.04em}.rt-outcome{padding:4px 6px;border-radius:4px;background:rgba(101,230,167,.07);color:#65e6a7}.rt-outcome-unknown{background:rgba(255,190,98,.08);color:#ffbe62}.rt-retry-safe,.rt-retry-block{display:flex;align-items:center;gap:5px;color:#65e6a7}.rt-retry-block{color:#ff6b71}.rt-safety-note{display:flex;align-items:flex-start;gap:8px;margin:14px 0 0;padding:11px;border-radius:8px;background:rgba(71,116,255,.065);color:#8e95a5;font-size:8px;line-height:1.55}.rt-safety-note svg{flex:none;color:#7695ff}.rt-safety-note b{color:#c5cad4}
.rt-route-choice{display:grid;grid-template-columns:1fr auto 1fr;align-items:center;gap:12px}.rt-route-choice>div{padding:11px;border:1px solid rgba(255,255,255,.075);border-radius:9px}.rt-route-choice small,.rt-route-choice strong,.rt-route-choice span{display:block}.rt-route-choice small{color:#686f7f;font:7px var(--mono,monospace)}.rt-route-choice strong{margin-top:4px;font-size:11px}.rt-route-choice span{margin-top:3px;color:#777e8d;font-size:7px}.rt-route-choice>svg{color:#4774ff}.rt-empty-sim{height:104px;display:flex;align-items:center;justify-content:center;gap:10px;color:#596171}.rt-empty-sim p{max-width:210px;font-size:9px;line-height:1.5}.rt-projections{display:grid;grid-template-columns:repeat(3,1fr);gap:7px;margin-top:10px}.rt-projections>div{padding:10px;border:1px solid rgba(255,255,255,.065);border-radius:8px;background:rgba(255,255,255,.015)}.rt-projections small,.rt-projections strong,.rt-projections span{display:block}.rt-projections small{color:#676e7d;font:7px var(--mono,monospace)}.rt-projections strong{margin:6px 0 2px;font-size:18px}.rt-projections span{color:#687080;font-size:7px}.rt-blockers{margin-top:9px;padding:6px 9px;border:1px solid rgba(255,107,113,.2);border-radius:7px;background:rgba(255,107,113,.05)}.rt-blockers p{display:flex;gap:6px;align-items:center;margin:3px 0;color:#ff8b90;font-size:8px}.rt-assumptions{display:flex;gap:6px;flex-wrap:wrap;margin-top:9px}.rt-assumptions span{display:flex;gap:4px;align-items:center;color:#697182;font:7px var(--mono,monospace)}.rt-assumptions svg{color:#65e6a7}.rt-canary-bar{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:13px;padding-top:12px;border-top:1px solid rgba(255,255,255,.07)}.rt-canary-bar>div{display:flex;align-items:center;gap:8px}.rt-canary-bar p{margin:0;color:#747b8b;font-size:8px}.rt-canary-state{padding:4px 6px;border-radius:5px;background:rgba(255,255,255,.05);color:#858c9b;font:7px var(--mono,monospace);text-transform:uppercase}.rt-canary-running{color:#ffbe62;background:rgba(255,190,98,.08)}.rt-canary-expanded{color:#65e6a7;background:rgba(101,230,167,.08)}.rt-canary-held,.rt-canary-rolled-back{color:#ff6b71;background:rgba(255,107,113,.08)}.rt-guardrails{display:grid;grid-template-columns:repeat(4,1fr);gap:5px;margin-top:11px}.rt-guardrails span{padding:7px;background:rgba(255,255,255,.018);color:#656c7c;font:6px var(--mono,monospace)}.rt-guardrails b{display:block;margin-top:3px;color:#aeb4c0;font-size:7px}
.rt-eval-grid{display:grid;grid-template-columns:repeat(4,1fr);padding:15px;gap:8px}.rt-eval-grid>div{padding:12px;border:1px solid rgba(255,255,255,.07);border-radius:9px;background:rgba(255,255,255,.014)}.rt-eval-check{width:23px;height:23px;display:grid;place-items:center;border-radius:7px;background:rgba(101,230,167,.08);color:#65e6a7}.rt-eval-check.rt-eval-fail{color:#ff6b71;background:rgba(255,107,113,.08)}.rt-eval-grid p{margin:10px 0 5px;color:#9299a8;font-size:8px}.rt-eval-grid strong{font-size:18px}.rt-eval-grid small{display:block;margin-top:5px;color:#606777;font-size:7px;line-height:1.4}.rt-eval-pass{color:#65e6a7}.rt-audit .rt-panel-head code{color:#626a7a;font:7px var(--mono,monospace)}.rt-audit-list{padding:13px 17px}.rt-audit-list>div{display:grid;grid-template-columns:46px 12px 1fr;gap:5px;min-height:27px;align-items:center}.rt-audit-list span{color:#5e6676;font:7px var(--mono,monospace)}.rt-audit-list i{width:5px;height:5px;border-radius:50%;background:#4774ff;box-shadow:0 0 8px #4774ff}.rt-audit-list p{margin:0;color:#8b92a2;font-size:8px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
@media(max-width:1050px){.rt-main-grid,.rt-two-grid,.rt-bottom-grid{grid-template-columns:1fr}.rt-topology-body{min-height:360px}.rt-hero{align-items:flex-start;flex-direction:column}.rt-hero-actions{justify-content:flex-start}.rt-scenario-strip{align-items:flex-start;flex-direction:column}.rt-scenario-label{min-width:0}.rt-metrics{grid-template-columns:repeat(2,1fr)}}
@media(max-width:650px){.rt-page{width:calc(100% - 28px);padding-top:28px}.rt-hero h1{font-size:44px}.rt-topology-body{grid-template-columns:1fr;padding:14px}.rt-source-node{width:170px;margin:auto}.rt-trunk{height:38px;width:50%;margin:auto}.rt-trunk:before{left:50%;right:auto;top:0;bottom:0;width:1px;height:auto}.rt-trunk i,.rt-trunk span{display:none}.rt-route{grid-template-columns:1fr}.rt-route-line{display:none}.rt-route-card{grid-template-columns:1fr;grid-template-areas:'title' 'stats' 'spark' 'deps'}.rt-spark{width:100%}.rt-panel-foot{align-items:flex-start;flex-direction:column}.rt-metrics{grid-template-columns:1fr 1fr}.rt-trace{grid-template-columns:1fr auto}.rt-trace>div:last-child{grid-column:1/-1}.rt-projections,.rt-eval-grid{grid-template-columns:1fr 1fr}.rt-guardrails{grid-template-columns:1fr 1fr}.rt-canary-bar{align-items:flex-start;flex-direction:column}.rt-state-flow{transform:scale(.88)} }
@media(prefers-reduced-motion:reduce){.rt-primary,.rt-secondary,.rt-ghost{transition:none}}
`;
