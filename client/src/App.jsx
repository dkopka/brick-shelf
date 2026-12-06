import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { NavLink, Route, Routes, useLocation } from 'react-router';
import { api } from './api.js';
import BoardPage from './pages/BoardPage.jsx';
import CapturePage from './pages/CapturePage.jsx';
import CollectionPage from './pages/CollectionPage.jsx';
import MissingPage from './pages/MissingPage.jsx';
import OrphansPage from './pages/OrphansPage.jsx';
import SetPage from './pages/SetPage.jsx';
import SettingsPage from './pages/SettingsPage.jsx';

const AppContext = createContext(null);
export const useApp = () => useContext(AppContext);

export default function App() {
  const { pathname } = useLocation();
  // The iPhone camera page is a page of its own, without the app around it.
  if (pathname.startsWith('/capture/')) {
    return (
      <Routes>
        <Route path="/capture/:sessionId" element={<CapturePage />} />
      </Routes>
    );
  }
  return <Shop />;
}

function Shop() {
  const [stats, setStats] = useState(null);
  const [settings, setSettings] = useState(null);
  const [toast, setToast] = useState(null);

  const refreshStats = useCallback(() => api.stats().then(setStats).catch(() => {}), []);
  const refreshSettings = useCallback(() => api.settings().then(setSettings).catch(() => {}), []);
  const notify = useCallback((message, kind = 'ok') => setToast({ message, kind, at: Date.now() }), []);

  useEffect(() => {
    refreshStats();
    refreshSettings();
  }, [refreshStats, refreshSettings]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  return (
    <AppContext.Provider value={{ stats, refreshStats, settings, refreshSettings, notify }}>
      <header className="topbar">
        <div className="topbar-inner">
          <NavLink to="/" className="logo">
            <svg viewBox="0 0 64 64" width="30" height="30" aria-hidden="true">
              <rect x="4" y="22" width="56" height="34" rx="5" fill="#facc15" />
              <rect x="12" y="12" width="14" height="12" rx="3" fill="#fde047" />
              <rect x="38" y="12" width="14" height="12" rx="3" fill="#fde047" />
            </svg>
            Brick Shelf
          </NavLink>
          <nav className="nav">
            <NavLink to="/" end>
              Our sets {stats ? <span className="pill">{stats.sets}</span> : null}
            </NavLink>
            <NavLink to="/board">
              Board {stats?.todo + stats?.counting > 0 ? <span className="pill">{stats.todo + stats.counting}</span> : null}
            </NavLink>
            <NavLink to="/missing">
              Missing pieces {stats?.missingPieces ? <span className="pill pill-warn">{stats.missingPieces}</span> : null}
            </NavLink>
            <NavLink to="/orphans">
              Orphan pieces {stats?.orphanPieces ? <span className="pill">{stats.orphanPieces}</span> : null}
            </NavLink>
            <NavLink to="/settings" className="nav-settings">
              Settings
            </NavLink>
          </nav>
        </div>
      </header>

      {settings && !settings.hasApiKey && (
        <div className="banner">
          Add your free Rebrickable API key on the <NavLink to="/settings">Settings page</NavLink> so sets and pictures can
          be fetched.
        </div>
      )}

      <main className="page">
        <Routes>
          <Route path="/" element={<CollectionPage />} />
          <Route path="/board" element={<BoardPage />} />
          <Route path="/sets/:id" element={<SetPage />} />
          <Route path="/missing" element={<MissingPage />} />
          <Route path="/orphans" element={<OrphansPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="*" element={<p>Page not found.</p>} />
        </Routes>
      </main>

      {toast && (
        <div key={toast.at} className={`toast toast-${toast.kind}`} role="status">
          {toast.message}
        </div>
      )}
    </AppContext.Provider>
  );
}
