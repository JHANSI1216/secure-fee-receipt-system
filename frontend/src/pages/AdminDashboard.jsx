import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import Layout from '../components/Layout';
import Alert from '../components/Alert';
import StatusBadge from '../components/StatusBadge';
import { apiRequest } from '../services/api';
import { useAuth } from '../context/AuthContext';

export default function AdminDashboard() {
  const { systemStatus, refreshSystemStatus } = useAuth();
  const [data, setData] = useState(null);
  const [whoami, setWhoami] = useState(null);
  const [whoamiError, setWhoamiError] = useState(null);
  const [testingKey, setTestingKey] = useState(false);

  useEffect(() => {
    apiRequest('/api/dashboard').then((res) => setData(res.data)).catch(() => {});
  }, []);

  const testEidstackKey = async () => {
    setTestingKey(true);
    setWhoamiError(null);
    setWhoami(null);
    try {
      const res = await apiRequest('/api/admin/eidstack/whoami');
      setWhoami(res.data);
      refreshSystemStatus();
    } catch (err) {
      setWhoamiError(err);
    } finally {
      setTestingKey(false);
    }
  };

  return (
    <Layout title="Admin Dashboard">
      <div className="page-header">
        <div>
          <h1>Administration &amp; System Health</h1>
          <p className="page-subtitle">Manage RBAC users, permissions, audit trails, and eidStack (BCOVRIN Testnet) API connectivity.</p>
        </div>
        <div className="btn-row">
          <Link to="/admin/users" className="btn btn-primary btn-sm">Manage Users</Link>
          <Link to="/admin/permissions" className="btn btn-outline btn-sm">Role Permissions</Link>
        </div>
      </div>

      {!systemStatus?.eidstackConfigured && (
        <Alert type="warning" title="eidStack API Key Not Configured">
          Local PostgreSQL payments, receipt generation, SHA-256 tamper detection, templates, and QR verification are fully active.
          To enable live BCOVRIN Testnet ledger issuance &amp; proof verification, set <code>EIDSTACK_API_KEY=eid_test_...</code> in <code>backend/.env</code> and restart the backend server.
        </Alert>
      )}

      <div className="stats-grid">
        <div className="stat-card">
          <div className="stat-label">Total Receipts</div>
          <div className="stat-value">{data?.receipts?.total ?? '—'}</div>
          <div className="stat-hint">₹{Number(data?.receipts?.total_amount || 0).toLocaleString('en-IN')} collected</div>
        </div>
        <div className="stat-card success">
          <div className="stat-label">Valid Verifications</div>
          <div className="stat-value">{data?.verifications?.valid ?? '—'}</div>
          <div className="stat-hint">{data?.verifications?.total ?? 0} total checks</div>
        </div>
        <div className="stat-card danger">
          <div className="stat-label">Failed / Fraud Alerts</div>
          <div className="stat-value">{data?.failedVerificationsCount ?? '—'}</div>
          <div className="stat-hint">Logged for audit review</div>
        </div>
        <div className="stat-card warning">
          <div className="stat-label">Schemas / CredDefs</div>
          <div className="stat-value">{data ? `${data.schemasCount} / ${data.credDefsCount}` : '—'}</div>
          <div className="stat-hint">{data?.templatesCount ?? 0} templates &bull; {data?.bulkJobsCount ?? 0} bulk jobs</div>
        </div>
      </div>

      <div className="grid-2">
        <div className="card">
          <div className="card-header">
            <h3>eidStack API Connection (GET /whoami)</h3>
            <button type="button" className="btn btn-primary btn-sm" onClick={testEidstackKey} disabled={testingKey}>
              {testingKey ? 'Testing…' : 'Test API Key'}
            </button>
          </div>
          <div style={{ fontSize: 13 }}>
            <div><strong>Base URL:</strong> <span className="mono">{systemStatus?.eidstackBaseUrl || 'https://e-idstack-multitenant.e-idstack.com/api/v1'}</span></div>
            <div className="mt-2">
              <strong>Configured Scopes:</strong>{' '}
              <span className={`badge ${systemStatus?.scopesConfigured?.issuance ? 'badge-success' : 'badge-neutral'}`}>Issuance</span>{' '}
              <span className={`badge ${systemStatus?.scopesConfigured?.verification ? 'badge-success' : 'badge-neutral'}`}>Verification</span>{' '}
              <span className={`badge ${systemStatus?.scopesConfigured?.read ? 'badge-success' : 'badge-neutral'}`}>Read</span>
            </div>
            {whoamiError && (
              <div className="mt-3">
                <Alert type="error" title={whoamiError.code || 'Connection Error'} hint={whoamiError.hint}>
                  {whoamiError.message}
                </Alert>
              </div>
            )}
            {(whoami || systemStatus?.whoami) && (
              <pre className="mono mt-3" style={{ background: '#f8fafc', padding: 12, borderRadius: 8, border: '1px solid #e2e8f0', overflowX: 'auto' }}>
                {JSON.stringify(whoami || systemStatus.whoami, null, 2)}
              </pre>
            )}
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <h3>Users by Role</h3>
            <Link to="/admin/users" style={{ fontSize: 12.5 }}>View all →</Link>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Role</th><th>Accounts</th></tr></thead>
              <tbody>
                {(data?.usersByRole || []).map((r) => (
                  <tr key={r.role}>
                    <td><span className="badge badge-role">{r.role}</span></td>
                    <td><strong>{r.count}</strong></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div className="card mt-4">
        <div className="card-header">
          <h3>Recent Security &amp; Activity Logs</h3>
          <Link to="/admin/audit-logs" style={{ fontSize: 12.5 }}>Full audit trail →</Link>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr><th>Action</th><th>Actor</th><th>Role</th><th>Status</th><th>Time</th></tr>
            </thead>
            <tbody>
              {(data?.recentAudit || []).length === 0 ? (
                <tr><td colSpan={5} className="empty-state">No audit logs recorded yet.</td></tr>
              ) : (
                data.recentAudit.map((a) => (
                  <tr key={a.id}>
                    <td className="mono">{a.action}</td>
                    <td>{a.user_email || 'system'}</td>
                    <td>{a.user_role ? <span className="badge badge-role">{a.user_role}</span> : '—'}</td>
                    <td><StatusBadge status={a.status} /></td>
                    <td className="text-muted">{new Date(a.created_at).toLocaleString()}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </Layout>
  );
}
