import React, { useEffect, useState, useCallback } from 'react';
import Layout from '../components/Layout';
import StatusBadge from '../components/StatusBadge';
import Alert from '../components/Alert';
import { apiRequest } from '../services/api';

export default function AdminAuditLogsPage() {
  const [logs, setLogs] = useState([]);
  const [total, setTotal] = useState(0);
  const [action, setAction] = useState('');
  const [status, setStatus] = useState('');
  const [err, setErr] = useState(null);

  const load = useCallback(async () => {
    try {
      const qs = new URLSearchParams({ limit: '100' });
      if (action) qs.set('action', action);
      if (status) qs.set('status', status);
      const res = await apiRequest(`/api/admin/audit-logs?${qs.toString()}`);
      setLogs(res.data.items);
      setTotal(res.data.total);
    } catch (e) {
      setErr(e.message);
    }
  }, [action, status]);

  useEffect(() => { load(); }, [load]);

  return (
    <Layout title="Security Audit Logs">
      <div className="page-header">
        <div>
          <h1>Audit Logs</h1>
          <p className="page-subtitle">Immutable chronological trail of authentication, issuance, templates, and admin actions ({total} total).</p>
        </div>
        <div className="btn-row">
          <input value={action} onChange={(e) => setAction(e.target.value)} placeholder="Filter action (e.g. LOGIN)" style={{ padding: '7px 10px', borderRadius: 6, border: '1px solid #cbd5e1' }} />
          <select value={status} onChange={(e) => setStatus(e.target.value)} style={{ padding: '7px 10px', borderRadius: 6, border: '1px solid #cbd5e1' }}>
            <option value="">All statuses</option>
            <option value="SUCCESS">SUCCESS</option>
            <option value="FAILED">FAILED</option>
          </select>
          <button type="button" className="btn btn-outline btn-sm" onClick={load}>Refresh</button>
        </div>
      </div>

      {err && <Alert type="error">{err}</Alert>}

      <div className="card">
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr><th>Timestamp</th><th>Action</th><th>Actor</th><th>Role</th><th>Entity</th><th>Status</th><th>IP</th><th>Details</th></tr>
            </thead>
            <tbody>
              {logs.length === 0 ? (
                <tr><td colSpan={8} className="empty-state">No audit logs match the current filters.</td></tr>
              ) : (
                logs.map((l) => (
                  <tr key={l.id}>
                    <td className="text-muted" style={{ whiteSpace: 'nowrap' }}>{new Date(l.created_at).toLocaleString()}</td>
                    <td className="mono">{l.action}</td>
                    <td>{l.user_email || '—'}</td>
                    <td>{l.user_role ? <span className="badge badge-role">{l.user_role}</span> : '—'}</td>
                    <td className="mono">{l.entity_type ? `${l.entity_type}:${l.entity_id || ''}` : '—'}</td>
                    <td><StatusBadge status={l.status} /></td>
                    <td className="mono">{l.ip_address || '—'}</td>
                    <td className="mono" style={{ maxWidth: 260, fontSize: 11 }}>{JSON.stringify(l.details || {})}</td>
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
