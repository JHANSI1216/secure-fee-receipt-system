import React from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

const NAV_BY_ROLE = {
  admin: [
    { section: 'Administration' },
    { to: '/admin', label: 'Dashboard', icon: '⊞', end: true },
    { to: '/admin/users', label: 'Users & Roles', icon: '👥' },
    { to: '/admin/permissions', label: 'Role Permissions', icon: '🔐' },
    { to: '/admin/audit-logs', label: 'Audit Logs', icon: '📜' },
    { section: 'SSI & Receipts' },
    { to: '/issuer/schemas', label: 'Schemas & CredDefs', icon: '🧩' },
    { to: '/issuer/issue', label: 'Receipts & Offers', icon: '🧾' },
    { to: '/issuer/bulk', label: 'Bulk Issuance', icon: '📤' },
    { to: '/issuer/templates', label: 'Templates', icon: '🎨' },
    { to: '/verifier/proof', label: 'Verify Proof / QR', icon: '✓' },
    { to: '/verifier/failed', label: 'Failed Verifications', icon: '⚠' },
  ],
  issuer: [
    { section: 'Issuance Workspace' },
    { to: '/issuer', label: 'Dashboard', icon: '⊞', end: true },
    { to: '/issuer/schemas', label: '1-2. Schemas & CredDefs', icon: '🧩' },
    { to: '/issuer/templates', label: 'Receipt Templates', icon: '🎨' },
    { to: '/issuer/issue', label: '3. Issue Fee Receipt', icon: '🧾' },
    { to: '/issuer/bulk', label: 'Bulk Issuance (CSV)', icon: '📤' },
    { section: 'Monitoring' },
    { to: '/verifier/failed', label: 'Failed Verifications', icon: '⚠' },
  ],
  verifier: [
    { section: 'Verification Cell' },
    { to: '/verifier', label: 'Dashboard', icon: '⊞', end: true },
    { to: '/verifier/proof', label: '4. Verify Proof / Receipt', icon: '✓' },
    { to: '/verifier/failed', label: 'Fraud & Failed Logs', icon: '⚠' },
    { section: 'Public' },
    { to: '/verify', label: 'QR Deep-Link Checker', icon: '▣' },
  ],
  student: [
    { section: 'Student Portal' },
    { to: '/student', label: 'Dashboard', icon: '⊞', end: true },
    { to: '/student/pay', label: 'Pay Fee Online', icon: '₹' },
    { to: '/student/receipts', label: 'My Fee Receipts', icon: '🧾' },
    { to: '/verify', label: 'Verify a Receipt', icon: '▣' },
  ],
};

export default function Layout({ title = 'Portal', children }) {
  const { user, logout, systemStatus } = useAuth();
  const navigate = useNavigate();

  const items = NAV_BY_ROLE[user?.role] || [];

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="sidebar-brand">
          <div className="brand-mark">FR</div>
          <div>
            <h2>FeeReceipt SSI</h2>
            <span>Team 23B-CSM-IDS-7</span>
          </div>
        </div>

        <nav className="sidebar-nav">
          {items.map((item, idx) =>
            item.section ? (
              <div key={idx} className="nav-section-label">
                {item.section}
              </div>
            ) : (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}
              >
                <span className="nav-icon">{item.icon}</span>
                <span>{item.label}</span>
              </NavLink>
            )
          )}

          <div className="nav-section-label">Account</div>
          <NavLink to="/profile" className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}>
            <span className="nav-icon">◉</span>
            <span>Profile &amp; Access</span>
          </NavLink>
        </nav>

        <div className="sidebar-footer">
          <div className="sidebar-user">
            <strong>{user?.full_name}</strong>
            <span>{user?.email}</span>
          </div>
          <button type="button" className="btn btn-outline btn-sm" style={{ width: '100%', background: 'rgba(255,255,255,0.08)', color: '#fff', borderColor: 'rgba(255,255,255,0.2)' }} onClick={handleLogout}>
            Sign Out
          </button>
        </div>
      </aside>

      <div className="main-area">
        <header className="topbar">
          <div className="topbar-left">
            <span className="topbar-title">{title}</span>
          </div>
          <div className="topbar-right">
            <span
              className={`badge ${systemStatus?.eidstackConfigured ? 'badge-success' : 'badge-warning'}`}
              title="BCOVRIN Testnet / eidStack API Key Status (kept strictly on server)"
            >
              {systemStatus?.eidstackConfigured ? '● eidStack Live' : '● Local Mode (No API Key)'}
            </span>
            <span className="badge badge-role">{user?.role}</span>
          </div>
        </header>

        <main className="page-content">{children}</main>
      </div>
    </div>
  );
}
