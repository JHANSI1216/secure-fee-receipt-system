import React, { useEffect, useState } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import { apiRequest } from '../services/api';
import Alert from '../components/Alert';

export default function QrApprovePage() {
  const [params] = useSearchParams();
  const token = params.get('token') || '';
  const [info, setInfo] = useState(null);
  const [err, setErr] = useState(null);
  const [doneMsg, setDoneMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!token) {
      setErr('Missing QR login token.');
      return;
    }
    apiRequest(`/api/auth/qr/info?token=${encodeURIComponent(token)}`, { auth: false })
      .then((res) => setInfo(res.data))
      .catch((e) => setErr(e.message));
  }, [token]);

  const handleApprove = async () => {
    setBusy(true);
    setErr(null);
    try {
      const res = await apiRequest('/api/auth/qr/approve', {
        method: 'POST',
        body: { token },
        auth: false,
      });
      setDoneMsg(res.message);
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-page">
      <div className="card" style={{ maxWidth: 440, width: '100%', padding: 28 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16 }}>
          <div className="brand-mark">FR</div>
          <div>
            <h2 style={{ fontSize: 18 }}>Approve QR Login</h2>
            <span className="text-muted" style={{ fontSize: 12 }}>Secure Fee Receipt Portal</span>
          </div>
        </div>

        {err && <Alert type="error">{err}</Alert>}
        {doneMsg && <Alert type="success">{doneMsg}</Alert>}

        {info && !doneMsg && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 8, padding: 14 }}>
              <div className="text-muted" style={{ fontSize: 11.5 }}>ACCOUNT</div>
              <strong>{info.fullName}</strong>
              <div style={{ fontSize: 13 }}>{info.email}</div>
              <div className="mt-2"><span className="badge badge-role">{info.role}</span></div>
            </div>
            <button type="button" className="btn btn-success" onClick={handleApprove} disabled={busy}>
              {busy ? 'Approving…' : '✓ Approve Login & Send Email OTP'}
            </button>
          </div>
        )}

        <div className="mt-4" style={{ textAlign: 'center', fontSize: 12.5 }}>
          <Link to="/login">Back to Login</Link>
        </div>
      </div>
    </div>
  );
}
