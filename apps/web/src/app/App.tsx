import { NavLink, Route, Routes } from 'react-router';
import { FoundationPage } from '../features/foundation/FoundationPage';

export function App() {
  return <div className="shell">
    <aside className="sidebar">
      <div className="brand"><img src="/brand/emblem.png" alt="Bismillah Plastics official emblem"/><div><strong>Bismillah Plastics</strong><small>Business management</small></div></div>
      <nav aria-label="Main navigation"><span className="nav-label">OVERVIEW</span><NavLink end to="/">Foundation</NavLink></nav>
      <footer>Development • v0.4.0</footer>
    </aside>
    <main id="main-content"><header className="topbar">Workspace <span>Local development only</span></header>
      <div className="content"><Routes><Route path="/" element={<FoundationPage/>}/><Route path="*" element={<section><h1>Page not found</h1><NavLink to="/">Return to foundation</NavLink></section>}/></Routes></div>
    </main>
  </div>;
}
