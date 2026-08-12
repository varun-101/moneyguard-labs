import { useEffect, useState } from 'react';
import { Activity, BookOpenCheck, Braces, Menu, Radar, ShieldCheck, X } from 'lucide-react';
import { NavLink, Navigate, Route, Routes } from 'react-router-dom';
import { MandateGuardPage } from './features/mandate';
import { RailTwinPage } from './features/rail';
import { ProofReconPage } from './features/recon';

const products = [
  { to: '/mandate', label: 'MandateGuard', phase: 'Before', icon: ShieldCheck },
  { to: '/rail', label: 'RailTwin', phase: 'During', icon: Radar },
  { to: '/recon', label: 'ProofRecon', phase: 'After', icon: BookOpenCheck },
];

function Shell() {
  const [menuOpen, setMenuOpen] = useState(false);
  const [apiReady, setApiReady] = useState<boolean | null>(null);

  useEffect(() => {
    fetch('/api/health')
      .then((response) => setApiReady(response.ok))
      .catch(() => setApiReady(false));
  }, []);

  return (
    <div className="app-shell">
      <div className="ambient ambient-a" />
      <div className="ambient ambient-b" />
      <header className="topbar">
        <NavLink to="/mandate" className="brand" aria-label="MoneyGuard Labs home">
          <span className="brand-mark"><Braces size={18} strokeWidth={2.5} /></span>
          <span>MoneyGuard <i>Labs</i></span>
        </NavLink>

        <nav id="prototype-navigation" className={menuOpen ? 'main-nav open' : 'main-nav'} aria-label="Prototype navigation">
          {products.map(({ to, label, phase, icon: Icon }) => (
            <NavLink key={to} to={to} onClick={() => setMenuOpen(false)}>
              <Icon size={15} />
              <span>{label}</span>
              <small>{phase}</small>
            </NavLink>
          ))}
        </nav>

        <div className="system-state" title={apiReady ? 'Demo health endpoint connected' : 'The browser demos remain available offline'}>
          <span className={apiReady ? 'status-dot online' : 'status-dot'} />
          <span>{apiReady === null ? 'checking' : apiReady ? 'demo service online' : 'browser engines ready'}</span>
        </div>

        <button
          className="menu-button"
          onClick={() => setMenuOpen((open) => !open)}
          aria-label="Toggle menu"
          aria-expanded={menuOpen}
          aria-controls="prototype-navigation"
        >
          {menuOpen ? <X /> : <Menu />}
        </button>
      </header>

      <div className="lifecycle-rail" aria-hidden="true">
        <span>INTENT</span><i /><span>TRANSACTION</span><i /><span>FINANCIAL TRUTH</span>
      </div>

      <main>
        <Routes>
          <Route path="/" element={<Navigate to="/mandate" replace />} />
          <Route path="/mandate" element={<MandateGuardPage />} />
          <Route path="/rail" element={<RailTwinPage />} />
          <Route path="/recon" element={<ProofReconPage />} />
          <Route path="*" element={<Navigate to="/mandate" replace />} />
        </Routes>
      </main>

      <footer className="site-footer">
        <span><Activity size={14} /> Deterministic authorization. Synthetic data. No payment credentials.</span>
        <span>Built for Razorpay AI Builders · 2026</span>
      </footer>
    </div>
  );
}

export function App() {
  return <Shell />;
}
