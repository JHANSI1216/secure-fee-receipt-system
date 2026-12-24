import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import Layout from '../components/Layout';
import Alert from '../components/Alert';
import QrModal from '../components/QrModal';
import { apiRequest } from '../services/api';

export default function StudentPayPage() {
  const [catalog, setCatalog] = useState([]);
  const [selectedFeeId, setSelectedFeeId] = useState(null);
  const [paymentMethod, setPaymentMethod] = useState('UPI');
  const [semester, setSemester] = useState('Sem VI');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [result, setResult] = useState(null);

  useEffect(() => {
    apiRequest('/api/payments/catalog')
      .then((res) => {
        const items = res.data.items || [];
        setCatalog(items);
        if (items.length > 0) setSelectedFeeId(items[0].id);
      })
      .catch((e) => setErr(e.message));
  }, []);

  const selectedFee = catalog.find((f) => f.id === selectedFeeId);

  const handlePay = async (e) => {
    e.preventDefault();
    if (!selectedFeeId) return;
    setErr(null);
    setBusy(true);
    try {
      const idempotencyKey = `web-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      const res = await apiRequest('/api/payments/pay', {
        method: 'POST',
        body: { feeCatalogId: selectedFeeId, paymentMethod, semester, idempotencyKey },
      });
      setResult(res.data);
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Layout title="Pay College Fee Online">
      <div className="page-header">
        <div>
          <h1>Online Fee Payment</h1>
          <p className="page-subtitle">Upon confirmation, your unique tamper-evident digital receipt, QR code, and SSI offer are generated automatically.</p>
        </div>
      </div>

      {err && <Alert type="error" onClose={() => setErr(null)}>{err}</Alert>}

      <form onSubmit={handlePay}>
        <div className="card">
          <div className="card-header"><h3>1. Select Fee Category</h3></div>
          <div className="fee-grid">
            {catalog.map((fee) => (
              <div
                key={fee.id}
                className={`fee-card${selectedFeeId === fee.id ? ' selected' : ''}`}
                onClick={() => setSelectedFeeId(fee.id)}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                  <strong>{fee.name}</strong>
                  <span className="badge badge-neutral">{fee.academic_year}</span>
                </div>
                <div className="text-muted" style={{ fontSize: 12.5, marginTop: 6 }}>{fee.description}</div>
                <div className="fee-price">₹{Number(fee.amount).toLocaleString('en-IN')}</div>
              </div>
            ))}
          </div>
        </div>

        <div className="card mt-4">
          <div className="card-header"><h3>2. Payment Details</h3></div>
          <div className="form-grid">
            <div className="field">
              <label>Payment Method (Simulated Gateway)</label>
              <select value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)}>
                <option value="UPI">UPI</option>
                <option value="CARD">Debit / Credit Card</option>
                <option value="NET_BANKING">Net Banking</option>
              </select>
            </div>
            <div className="field">
              <label>Semester</label>
              <select value={semester} onChange={(e) => setSemester(e.target.value)}>
                <option>Sem I</option><option>Sem II</option><option>Sem III</option>
                <option>Sem IV</option><option>Sem V</option><option>Sem VI</option>
                <option>Sem VII</option><option>Sem VIII</option>
              </select>
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 18, paddingTop: 14, borderTop: '1px solid #e2e8f0', flexWrap: 'wrap', gap: 12 }}>
            <div>
              <div className="text-muted" style={{ fontSize: 12 }}>PAYABLE AMOUNT</div>
              <div style={{ fontSize: 24, fontWeight: 800, color: '#0f172a' }}>
                ₹{selectedFee ? Number(selectedFee.amount).toLocaleString('en-IN') : '0'}
              </div>
            </div>
            <button type="submit" className="btn btn-success" disabled={busy || !selectedFee}>
              {busy ? 'Processing payment & issuing receipt…' : 'Confirm Payment & Generate Receipt'}
            </button>
          </div>
        </div>
      </form>

      {result?.receipt && (
        <QrModal
          title={`Receipt Issued — ${result.receipt.receipt_id}`}
          subtitle={`${result.receipt.fee_type} • INR ${Number(result.receipt.amount_paid).toFixed(2)}`}
          qrDataUrl={result.walletQr || result.verifyQr}
          linkUrl={result.receipt.short_url || result.receipt.verify_url}
          status={result.receipt.ssi_status}
          extra={
            <div style={{ textAlign: 'center' }}>
              <Alert type={result.ssi?.issued ? 'success' : 'info'}>
                {result.ssi?.issued
                  ? 'Scan this QR code with your wallet app to accept the BCOVRIN SSI fee receipt credential!'
                  : result.ssi?.message || 'Receipt generated with SHA-256 + HMAC integrity signature. Share the verification QR with any verifier.'}
              </Alert>
              <Link to="/student/receipts" className="btn btn-primary btn-sm">Go to My Fee Receipts →</Link>
            </div>
          }
          onClose={() => setResult(null)}
        />
      )}
    </Layout>
  );
}
