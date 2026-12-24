import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import Layout from '../components/Layout';
import StatusBadge from '../components/StatusBadge';
import { apiRequest } from '../services/api';

export default function VerifierDashboard() {
  const [data, setData] = useState(null);

  useEffect(() => {
    apiRequest('/api/dashboard').then((res) => setData(res.data)).catch(() => {});
  }, []);

  return (
    <Layout title="Verifier Dashboard">
      <div className="page-header">
        <div>
          <h1>Verification &amp; Fraud Detection</h1>
          <p className="page-subtitle">Validate SSI proofs against the IDS trust registry and monitor failed, fake, or tampered receipt attempts.</p>
        </div>
        <div className="btn-row">
          <Link to="/verifier/proof" className="btn btn-primary btn-sm">Verify Receipt / Proof</Link>
          <Link to="/verifier/failed" className="btn btn-outline btn-sm">View Failed Logs</Link>
        </div>
      </div>

      <div className="stats-grid">
        <div className="stat-card">
          <div className="stat-label">Total Checks</div>
          <div className="stat-value">{data?.verifications?.total ?? '—'}</div>
          <div className="stat-hint">{data?.verifications?.pending ?? 0} awaiting scan</div>
        </div>
        <div className="stat-card success">
          <div className="stat-label">Valid &amp; Trusted</div>
          <div className="stat-value">{data?.verifications?.valid ?? '—'}</div>
          <div className="stat-hint">Verified authenticity</div>
        </div>
        <div className="stat-card warning">
          <div className="stat-label">Untrusted Issuer</div>
          <div className="stat-value">{data?.verifications?.untrusted ?? '—'}</div>
          <div className="stat-hint">Valid math, not in registry</div>
        </div>
        <div className="stat-card danger">
          <div className="stat-label">Failed / Fraud</div>
          <div className="stat-value">{data?.verifications?.failed ?? '—'}</div>
          <div className="stat-hint">Fake, tampered, revoked, expired</div>
        </div>
      </div>

      <div className="grid-2">
        <div className="card">
          <div className="card-header"><h3>Recent Verification Checks</h3></div>
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Type</th><th>Receipt / Proof ID</th><th>Outcome</th><th>Time</th></tr></thead>
              <tbody>
                {(data?.recentChecks || []).length === 0 ? (
                  <tr><td colSpan={4} className="empty-state">No verification checks yet.</td></tr>
                ) : (
                  data.recentChecks.map((c) => (
                    <tr key={c.id}>
                      <td>{c.verification_type}</td>
                      <td className="mono">{c.receipt_id || c.proof_record_id || '—'}</td>
                      <td><StatusBadge status={c.outcome} /></td>
                      <td className="text-muted">{new Date(c.created_at).toLocaleString()}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="card">
          <div className="card-header"><h3>Failure Breakdown</h3></div>
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Failure Code</th><th>Count</th></tr></thead>
              <tbody>
                {(data?.failedByCode || []).length === 0 ? (
                  <tr><td colSpan={2} className="empty-state">No fraud or failure records yet.</td></tr>
                ) : (
                  data.failedByCode.map((f) => (
                    <tr key={f.failure_code}>
                      <td className="mono"><StatusBadge status="FAILED" label={f.failure_code} /></td>
                      <td><strong>{f.count}</strong></td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </Layout>
  );
}
