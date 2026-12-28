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
  const [tplName, setTplName] = useState('');
  const [tplHtml, setTplHtml] = useState('');
  const [tplDefault, setTplDefault] = useState(true);
  const [uploadingTpl, setUploadingTpl] = useState(false);
  const [tplMsg, setTplMsg] = useState(null);
  const [tplErr, setTplErr] = useState(null);

  const loadDashboard = () => {
    apiRequest('/api/dashboard').then((res) => setData(res.data)).catch(() => {});
  };

  useEffect(() => {
    loadDashboard();
  }, []);

  const handleHtmlFilePick = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setTplErr(null);
    setTplMsg(null);
    if (file.size > 50 * 1024) {
      setTplErr('HTML template file must be 50 KB or smaller.');
      return;
    }
    const content = await file.text();
    setTplHtml(content);
    if (!tplName.trim()) {
      setTplName(file.name.replace(/\.(html?|txt)$/i, ''));
    }
  };

  const handleUploadTemplate = async (e) => {
    e.preventDefault();
    if (!tplHtml) {
      setTplErr('Please choose an .html or .htm file first.');
      return;
    }
    setUploadingTpl(true);
    setTplErr(null);
    setTplMsg(null);
    try {
      await apiRequest('/api/templates/receipts', {
        method: 'POST',
        body: {
          templateName: tplName.trim() || 'Uploaded HTML Template',
          templateVersion: '1.0',
          templateContent: tplHtml,
          isDefault: tplDefault,
        },
      });
      setTplMsg(`HTML template "${tplName.trim() || 'Uploaded HTML Template'}" uploaded and saved!`);
      setTplName('');
      setTplHtml('');
      loadDashboard();
    } catch (err) {
      setTplErr(err.message);
    } finally {
      setUploadingTpl(false);
    }
  };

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
          <Link to="/issuer/schemas" className="btn btn-outline btn-sm">Schemas &amp; CredDefs</Link>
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
        <div className="step-card">
          <div className="step-num">4</div>
          <div><h4>Verify Proof</h4><p>Admin / Verifier checks wallet proof</p></div>
        </div>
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

      <div className="card mb-4">
        <div className="card-header">
          <h3>Upload HTML Receipt Template</h3>
          <Link to="/issuer/templates" style={{ fontSize: 12.5 }}>Open Template Editor →</Link>
        </div>
        {tplErr && <Alert type="error" onClose={() => setTplErr(null)}>{tplErr}</Alert>}
        {tplMsg && <Alert type="success" onClose={() => setTplMsg(null)}>{tplMsg}</Alert>}
        <form onSubmit={handleUploadTemplate} className="form-grid">
          <div className="field">
            <label>Select HTML File (.html / .htm, max 50 KB)</label>
            <input type="file" accept=".html,.htm" required onChange={handleHtmlFilePick} />
          </div>
          <div className="field">
            <label>Template Name</label>
            <input
              required
              value={tplName}
              onChange={(e) => setTplName(e.target.value)}
              placeholder="e.g. Semester Fee Receipt 2026"
            />
          </div>
          <div className="field full" style={{ display: 'flex', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
              <input type="checkbox" style={{ width: 'auto' }} checked={tplDefault} onChange={(e) => setTplDefault(e.target.checked)} />
              Set as default receipt layout
            </label>
            <button type="submit" className="btn btn-primary btn-sm" disabled={uploadingTpl || !tplHtml}>
              {uploadingTpl ? 'Uploading…' : 'Upload HTML Template'}
            </button>
          </div>
        </form>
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
