import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import Layout from '../components/Layout';
import StatusBadge from '../components/StatusBadge';
import Alert from '../components/Alert';
import { apiRequest } from '../services/api';
import { useAuth } from '../context/AuthContext';

export default function IssuerDashboard() {
  const { systemStatus } = useAuth();
  const [data, setData] = useState(null);

  useEffect(() => {
    apiRequest('/api/dashboard').then((res) => setData(res.data)).catch(() => {});
  }, []);

  return (
    <Layout title="Issuer Dashboard">
      <div className="page-header">
        <div>
          <h1>Fee Receipt Issuance Hub</h1>
          <p className="page-subtitle">Follow the 4-step eidStack SSI workflow on BCOVRIN Testnet + Credo-TS.</p>
        </div>
        <div className="btn-row">
          <Link to="/issuer/issue" className="btn btn-primary btn-sm">+ Issue Fee Receipt</Link>
          <Link to="/issuer/bulk" className="btn btn-outline btn-sm">Bulk CSV Upload</Link>
        </div>
      </div>

      {!systemStatus?.eidstackConfigured && (
        <Alert type="warning" title="Local Receipt Mode">
          Set <code>EIDSTACK_API_KEY</code> in <code>backend/.env</code> to publish schemas, credential definitions, and OOB wallet offers directly to BCOVRIN Testnet.
        </Alert>
      )}

      <div className="stepper">
        <Link to="/issuer/schemas" className="step-card" style={{ textDecoration: 'none' }}>
          <div className="step-num">1</div>
          <div><h4>Create Schema</h4><p>Blank credential form (permanent on ledger)</p></div>
        </Link>
        <Link to="/issuer/schemas" className="step-card" style={{ textDecoration: 'none' }}>
          <div className="step-num">2</div>
          <div><h4>Credential Definition</h4><p>Organisation stamp &amp; signing keys</p></div>
        </Link>
        <Link to="/issuer/issue" className="step-card" style={{ textDecoration: 'none' }}>
          <div className="step-num">3</div>
          <div><h4>Issue OOB Offer</h4><p>QR link or bulk CSV to wallets</p></div>
        </Link>
        <Link to="/verifier/proof" className="step-card" style={{ textDecoration: 'none' }}>
          <div className="step-num">4</div>
          <div><h4>Verify Proof</h4><p>Selective disclosure + trust registry</p></div>
        </Link>
      </div>

      <div className="stats-grid">
        <div className="stat-card">
          <div className="stat-label">Issued Receipts</div>
          <div className="stat-value">{data?.receipts?.total ?? '—'}</div>
          <div className="stat-hint">₹{Number(data?.receipts?.total_amount || 0).toLocaleString('en-IN')} total fees</div>
        </div>
        <div className="stat-card success">
          <div className="stat-label">Accepted in Wallet</div>
          <div className="stat-value">{data?.receipts?.accepted_in_wallet ?? '—'}</div>
          <div className="stat-hint">{data?.receipts?.pending_wallet ?? 0} pending scan</div>
        </div>
        <div className="stat-card warning">
          <div className="stat-label">Schemas / CredDefs</div>
          <div className="stat-value">{data ? `${data.schemasCount} / ${data.credDefsCount}` : '—'}</div>
          <div className="stat-hint">BCOVRIN Testnet mirrored</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Templates / Bulk Jobs</div>
          <div className="stat-value">{data ? `${data.templatesCount} / ${data.bulkJobsCount}` : '—'}</div>
          <div className="stat-hint">HTML &amp; document templates</div>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <h3>Recent Digital Fee Receipts</h3>
          <Link to="/issuer/issue" style={{ fontSize: 12.5 }}>Manage all →</Link>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr><th>Receipt ID</th><th>Student</th><th>Roll No</th><th>Fee Type</th><th>Amount</th><th>Status</th><th>SSI State</th><th>Date</th></tr>
            </thead>
            <tbody>
              {(data?.recentReceipts || []).length === 0 ? (
                <tr><td colSpan={8} className="empty-state">No receipts issued yet.</td></tr>
              ) : (
                data.recentReceipts.map((r) => (
                  <tr key={r.receipt_id}>
                    <td className="mono"><strong>{r.receipt_id}</strong></td>
                    <td>{r.student_name}</td>
                    <td>{r.roll_number}</td>
                    <td>{r.fee_type}</td>
                    <td>{r.currency} {Number(r.amount_paid).toFixed(2)}</td>
                    <td><StatusBadge status={r.status} /></td>
                    <td><StatusBadge status={r.ssi_status} /></td>
                    <td className="text-muted">{String(r.payment_date).slice(0, 10)}</td>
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
