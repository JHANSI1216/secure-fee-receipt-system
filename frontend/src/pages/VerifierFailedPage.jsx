import React, { useEffect, useState, useCallback } from 'react';
import Layout from '../components/Layout';
import StatusBadge from '../components/StatusBadge';
import Alert from '../components/Alert';
import { apiRequest } from '../services/api';

export default function VerifierFailedPage() {
  const [tab, setTab] = useState('failed'); // failed | history
  const [failed, setFailed] = useState([]);
  const [history, setHistory] = useState([]);
  const [codeFilter, setCodeFilter] = useState('');
  const [err, setErr] = useState(null);

  const load = useCallback(async () => {
    try {
      const qs = codeFilter ? `?failureCode=${encodeURIComponent(codeFilter)}` : '';
      const [fRes, hRes] = await Promise.all([
        apiRequest(`/api/verification/failed${qs}`),
        apiRequest('/api/verification/history'),
      ]);
      setFailed(fRes?.data?.items || []);
      setHistory(hRes?.data?.items || []);
    } catch (e) {
      setErr(e);
    }
  }, [codeFilter]);

  useEffect(() => { load(); }, [load]);

  return (
    <Layout title="Failed Verifications & History">
      <div className="page-header">
        <div>
          <h1>Fraud Detection &amp; Verification Logs</h1>
          <p className="page-subtitle">Centralized records of fake, tampered, altered, expired, revoked, declined, and untrusted-issuer checks.</p>
        </div>
        <button type="button" className="btn btn-outline btn-sm" onClick={load}>↻ Refresh</button>
      </div>

      {err && <Alert type="error">{err.message}</Alert>}

      <div className="tabs">
        <button type="button" className={`tab-btn${tab === 'failed' ? ' active' : ''}`} onClick={() => setTab('failed')}>
          Failed &amp; Suspicious Records ({failed.length})
        </button>
        <button type="button" className={`tab-btn${tab === 'history' ? ' active' : ''}`} onClick={() => setTab('history')}>
          All Verification History ({history.length})
        </button>
      </div>

      {tab === 'failed' && (
        <div className="card">
          <div className="card-header">
            <h3>Failed Verification Attempts</h3>
            <select value={codeFilter} onChange={(e) => setCodeFilter(e.target.value)} style={{ padding: '6px 10px', borderRadius: 6, border: '1px solid #cbd5e1' }}>
              <option value="">All failure codes</option>
              <option value="FAKE_RECEIPT">FAKE_RECEIPT</option>
              <option value="TAMPERED_DATA">TAMPERED_DATA</option>
              <option value="ALTERED_DOCUMENT_VALUES">ALTERED_DOCUMENT_VALUES</option>
              <option value="REVOKED_RECEIPT">REVOKED_RECEIPT</option>
              <option value="EXPIRED_RECEIPT">EXPIRED_RECEIPT</option>
              <option value="UNTRUSTED_ISSUER">UNTRUSTED_ISSUER</option>
              <option value="DECLINED_PROOF">DECLINED_PROOF</option>
              <option value="INVALID_CRYPTO_PROOF">INVALID_CRYPTO_PROOF</option>
            </select>
          </div>
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Time</th><th>Code</th><th>Severity</th><th>Type</th><th>Receipt / Proof ID</th><th>Reason</th><th>IP</th></tr></thead>
              <tbody>
                {failed.length === 0 ? (
                  <tr><td colSpan={7} className="empty-state">No failed verifications logged.</td></tr>
                ) : (
                  failed.map((f) => (
                    <tr key={f.id}>
                      <td className="text-muted" style={{ whiteSpace: 'nowrap' }}>{new Date(f.created_at).toLocaleString()}</td>
                      <td className="mono"><StatusBadge status="FAILED" label={f.failure_code} /></td>
                      <td><StatusBadge status={f.severity} /></td>
                      <td>{f.verification_type}</td>
                      <td className="mono">{f.submitted_receipt_id || f.proof_record_id || '—'}</td>
                      <td style={{ maxWidth: 320 }}>{f.reason}</td>
                      <td className="mono">{f.ip_address || '—'}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'history' && (
        <div className="card">
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Time</th><th>Type</th><th>Receipt / Proof ID</th><th>State</th><th>Outcome</th><th>Verified By</th><th>Reason</th></tr></thead>
              <tbody>
                {history.length === 0 ? (
                  <tr><td colSpan={7} className="empty-state">No verification checks recorded yet.</td></tr>
                ) : (
                  history.map((h) => (
                    <tr key={h.id}>
                      <td className="text-muted" style={{ whiteSpace: 'nowrap' }}>{new Date(h.created_at).toLocaleString()}</td>
                      <td>{h.verification_type}</td>
                      <td className="mono">{h.receipt_id || h.proof_record_id || '—'}</td>
                      <td><StatusBadge status={h.state} /></td>
                      <td><StatusBadge status={h.outcome} /></td>
                      <td>{h.verifier_email || 'public'}</td>
                      <td style={{ maxWidth: 280 }}>{h.reason || '—'}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </Layout>
  );
}
