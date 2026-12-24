import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { apiRequest } from '../services/api';
import Alert from '../components/Alert';
import StatusBadge from '../components/StatusBadge';
import { useAuth, ROLE_HOME } from '../context/AuthContext';

export default function VerifyPublicPage() {
  const [params, setParams] = useSearchParams();
  const { user } = useAuth();
  const initialId = params.get('receiptId') || '';

  const [receiptId, setReceiptId] = useState(initialId);
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const runCheck = async (idToCheck) => {
    const clean = String(idToCheck || '').trim();
    if (!clean) return;
    setError(null);
    setResult(null);
    setBusy(true);
    try {
      const res = await apiRequest(`/api/verification/public/receipt/${encodeURIComponent(clean)}`, { auth: false });
      setResult(res.data);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (initialId) runCheck(initialId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialId]);

  const handleSubmit = (e) => {
    e.preventDefault();
    setParams({ receiptId: receiptId.trim() });
    runCheck(receiptId);
  };

  return (
    <div style={{ minHeight: '100vh', background: '#f1f5f9', padding: '32px 18px' }}>
      <div style={{ maxWidth: 780, margin: '0 auto' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div className="brand-mark">FR</div>
            <div>
              <h2 style={{ fontSize: 18 }}>Public Fee Receipt Verifier</h2>
              <span className="text-muted" style={{ fontSize: 12 }}>QR Deep-Link &amp; Receipt ID Authenticity Check &bull; 23B-CSM-IDS-7</span>
            </div>
          </div>
          <Link className="btn btn-outline btn-sm" to={user ? ROLE_HOME[user.role] : '/login'}>
            {user ? '← Back to Dashboard' : 'Sign In'}
          </Link>
        </div>

        <div className="card">
          <form onSubmit={handleSubmit} style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <input
              style={{ flex: 1, minWidth: 220, padding: '10px 12px', border: '1px solid #cbd5e1', borderRadius: 6, fontSize: 14 }}
              value={receiptId}
              onChange={(e) => setReceiptId(e.target.value)}
              placeholder="Enter Receipt ID (e.g. RCPT-2026-DEMO01)"
              required
            />
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? 'Verifying…' : 'Verify Receipt'}
            </button>
          </form>
          <div className="field-hint mt-2">
            Every verification check validates the institutional record, expiration, revocation status, and SHA-256 + HMAC integrity signature. Failed attempts are logged for fraud detection.
          </div>
        </div>

        {error && <div className="mt-3"><Alert type="error">{error}</Alert></div>}

        {result && (
          <div className="card mt-3">
            {result.valid ? (
              <div>
                <div className="verify-hero-valid">
                  <h2 style={{ color: '#047857' }}>✓ VALID &amp; AUTHENTIC FEE RECEIPT</h2>
                  <p style={{ margin: '6px 0 0', fontSize: 13.5 }}>
                    Cryptographic SHA-256 &amp; HMAC integrity check passed. This receipt has not been altered or tampered with.
                  </p>
                </div>

                <div className="form-grid mt-4">
                  <div><div className="text-muted" style={{ fontSize: 11.5 }}>RECEIPT ID</div><strong className="mono">{result.receipt.receiptId}</strong></div>
                  <div><div className="text-muted" style={{ fontSize: 11.5 }}>STATUS</div><StatusBadge status={result.receipt.status} /></div>
                  <div><div className="text-muted" style={{ fontSize: 11.5 }}>STUDENT NAME</div><strong>{result.receipt.studentName}</strong></div>
                  <div><div className="text-muted" style={{ fontSize: 11.5 }}>ROLL NUMBER</div><strong>{result.receipt.rollNumber}</strong></div>
                  <div><div className="text-muted" style={{ fontSize: 11.5 }}>DEPARTMENT</div><strong>{result.receipt.department}</strong></div>
                  <div><div className="text-muted" style={{ fontSize: 11.5 }}>FEE TYPE</div><strong>{result.receipt.feeType}</strong></div>
                  <div><div className="text-muted" style={{ fontSize: 11.5 }}>AMOUNT PAID</div><strong>{result.receipt.currency} {result.receipt.amountPaid}</strong></div>
                  <div><div className="text-muted" style={{ fontSize: 11.5 }}>PAYMENT DATE</div><strong>{result.receipt.paymentDate}</strong></div>
                  <div><div className="text-muted" style={{ fontSize: 11.5 }}>PAYMENT REF</div><span className="mono">{result.receipt.paymentRef}</span></div>
                  <div><div className="text-muted" style={{ fontSize: 11.5 }}>SSI STATUS</div><StatusBadge status={result.receipt.ssiStatus} /></div>
                  <div className="full">
                    <div className="text-muted" style={{ fontSize: 11.5 }}>SHA-256 INTEGRITY HASH</div>
                    <div className="mono" style={{ background: '#f8fafc', padding: 8, borderRadius: 6, border: '1px solid #e2e8f0', marginTop: 4 }}>
                      {result.receipt.integrityHash}
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="verify-hero-invalid">
                <h2 style={{ color: '#b91c1c' }}>✕ VERIFICATION FAILED — {result.failureCode}</h2>
                <p style={{ margin: '6px 0 0', fontSize: 14 }}>{result.reason}</p>
                <div style={{ marginTop: 10, fontSize: 12 }}>
                  Submitted Receipt ID: <strong className="mono">{result.receiptId}</strong> &bull; This attempt has been logged in the fraud monitoring table.
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
