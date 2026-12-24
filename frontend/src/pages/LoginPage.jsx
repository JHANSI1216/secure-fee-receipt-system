import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth, ROLE_HOME } from '../context/AuthContext';
import Alert from '../components/Alert';

const ROLE_QUICK_EMAILS = [
  { role: 'admin', email: 'admin@college.edu', desc: 'System & Verify' },
  { role: 'issuer', email: 'issuer@college.edu', desc: 'Schemas & Issue' },
  { role: 'verifier', email: 'verifier@college.edu', desc: 'Verify & Fraud' },
  { role: 'student', email: 'student@college.edu', desc: 'Pay & Wallet' },
];

export default function LoginPage() {
  const { requestPasswordlessOtp, verifyPasswordlessOtp, registerStudent } = useAuth();
  const navigate = useNavigate();

  const [tab, setTab] = useState('login'); // login | register
  const [email, setEmail] = useState('');
  const [otpStep, setOtpStep] = useState('request'); // request | verify
  const [otpCode, setOtpCode] = useState('');
  const [devOtpNotice, setDevOtpNotice] = useState(null);

  const [regForm, setRegForm] = useState({
    fullName: '',
    email: '',
    rollNumber: '',
    department: 'CSE (AIML)',
    phone: '',
  });

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [info, setInfo] = useState(null);

  const sendOtpForEmail = async (targetEmail) => {
    setError(null);
    setInfo(null);
    setDevOtpNotice(null);
    setBusy(true);
    try {
      const res = await requestPasswordlessOtp(targetEmail);
      setEmail(targetEmail);
      setOtpStep('verify');
      setInfo(`6-digit one-time code sent (valid for ${res.data.expiresInMinutes} min).`);
      if (res.data.devOtp) {
        setDevOtpNotice(res.data.devOtp);
        setOtpCode(res.data.devOtp);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleRequestOtp = async (e) => {
    e.preventDefault();
    await sendOtpForEmail(email);
  };

  const handleVerifyOtp = async (e) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const u = await verifyPasswordlessOtp({ email, code: otpCode });
      navigate(ROLE_HOME[u.role] || '/');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleRegister = async (e) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      // Generate internal random placeholder password since auth is passwordless-only
      const internalSecret = `${Date.now()}-${Math.random().toString(36).slice(2)}!Aa1`;
      const u = await registerStudent({ ...regForm, password: internalSecret });
      navigate(ROLE_HOME[u.role] || '/student/receipts');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-page">
      <div className="auth-shell">
        <div className="auth-hero">
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <div className="brand-mark">FR</div>
              <div>
                <strong style={{ fontSize: 16 }}>Team 23B-CSM-IDS-7</strong>
                <div style={{ fontSize: 11.5, color: '#94a3b8' }}>BCOVRIN Testnet &bull; Credo-TS (SSI)</div>
              </div>
            </div>
            <h1>Secure Fee Receipt Generation &amp; Verification</h1>
            <p>
              Tamper-evident digital fee receipts with QR codes, Self-Sovereign Identity credentials, and role-based verification.
            </p>
            <ul className="auth-features">
              <li>✓ Passwordless OTP login for Admin, Issuer, Verifier &amp; Student</li>
              <li>✓ Automatic receipt &amp; SSI wallet offer on payment</li>
              <li>✓ SHA-256 + HMAC integrity &amp; fraud detection</li>
              <li>✓ Credential verification restricted to Admin &amp; Verifier</li>
            </ul>
          </div>
        </div>

        <div className="auth-form-pane">
          <div className="tabs">
            <button
              type="button"
              className={`tab-btn${tab === 'login' ? ' active' : ''}`}
              onClick={() => { setTab('login'); setError(null); }}
            >
              Passwordless Login
            </button>
            <button
              type="button"
              className={`tab-btn${tab === 'register' ? ' active' : ''}`}
              onClick={() => { setTab('register'); setError(null); setInfo(null); setDevOtpNotice(null); }}
            >
              Student Sign Up
            </button>
          </div>

          {error && <Alert type="error" title="Error">{error}</Alert>}
          {info && <Alert type="info">{info}</Alert>}
          {devOtpNotice && (
            <Alert type="warning" title="One-Time Login Code">
              Your 6-digit OTP is <strong className="mono">{devOtpNotice}</strong>
            </Alert>
          )}

          {tab === 'login' && otpStep === 'request' && (
            <form onSubmit={handleRequestOtp} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div className="field">
                <label>Email Address</label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@college.edu"
                />
              </div>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? 'Sending OTP…' : 'Send One-Time Code'}
              </button>

              <div className="mt-2">
                <div className="text-muted" style={{ fontSize: 12, fontWeight: 600 }}>Quick Role Login (sends OTP):</div>
                <div className="role-quick-grid">
                  {ROLE_QUICK_EMAILS.map((acct) => (
                    <button
                      key={acct.role}
                      type="button"
                      className="role-chip"
                      disabled={busy}
                      onClick={() => sendOtpForEmail(acct.email)}
                    >
                      <strong>{acct.role}</strong>
                      <span>{acct.email}</span>
                    </button>
                  ))}
                </div>
              </div>
            </form>
          )}

          {tab === 'login' && otpStep === 'verify' && (
            <form onSubmit={handleVerifyOtp} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div className="field">
                <label>Email Address</label>
                <input type="email" value={email} disabled />
              </div>
              <div className="field">
                <label>6-Digit One-Time Code</label>
                <input
                  type="text"
                  required
                  maxLength={6}
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value)}
                  placeholder="000000"
                />
              </div>
              <div className="btn-row">
                <button type="submit" className="btn btn-primary" disabled={busy}>
                  {busy ? 'Verifying…' : 'Verify & Sign In'}
                </button>
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={() => { setOtpStep('request'); setDevOtpNotice(null); setInfo(null); }}
                >
                  Change Email
                </button>
              </div>
            </form>
          )}

          {tab === 'register' && (
            <form onSubmit={handleRegister} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="form-grid">
                <div className="field full">
                  <label>Full Name</label>
                  <input required value={regForm.fullName} onChange={(e) => setRegForm({ ...regForm, fullName: e.target.value })} placeholder="e.g. K. Gowthami" />
                </div>
                <div className="field">
                  <label>Roll Number</label>
                  <input required value={regForm.rollNumber} onChange={(e) => setRegForm({ ...regForm, rollNumber: e.target.value })} placeholder="23B-CSM-010" />
                </div>
                <div className="field">
                  <label>Department</label>
                  <input value={regForm.department} onChange={(e) => setRegForm({ ...regForm, department: e.target.value })} />
                </div>
                <div className="field full">
                  <label>College Email</label>
                  <input type="email" required value={regForm.email} onChange={(e) => setRegForm({ ...regForm, email: e.target.value })} placeholder="student@college.edu" />
                </div>
                <div className="field full">
                  <label>Phone (optional)</label>
                  <input value={regForm.phone} onChange={(e) => setRegForm({ ...regForm, phone: e.target.value })} />
                </div>
              </div>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? 'Creating account…' : 'Create Student Account'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
