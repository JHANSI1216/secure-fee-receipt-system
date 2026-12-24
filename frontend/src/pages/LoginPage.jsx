import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth, ROLE_HOME } from '../context/AuthContext';
import Alert from '../components/Alert';

const DEMO_ACCOUNTS = [
  { role: 'admin', email: 'admin@college.edu', pass: 'Admin@123', desc: 'System & RBAC' },
  { role: 'issuer', email: 'issuer@college.edu', pass: 'Issuer@123', desc: 'Schemas & Receipts' },
  { role: 'verifier', email: 'verifier@college.edu', pass: 'Verifier@123', desc: 'Proof & Fraud Logs' },
  { role: 'student', email: 'student@college.edu', pass: 'Student@123', desc: 'Pay & Wallet QR' },
];

export default function LoginPage() {
  const { login, requestPasswordlessOtp, verifyPasswordlessOtp, registerStudent } = useAuth();
  const navigate = useNavigate();

  const [mode, setMode] = useState('password'); // password | passwordless | register
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [otpStep, setOtpStep] = useState('request'); // request | verify
  const [otpCode, setOtpCode] = useState('');
  const [devOtpNotice, setDevOtpNotice] = useState(null);

  const [regForm, setRegForm] = useState({
    fullName: '',
    email: '',
    rollNumber: '',
    department: 'CSE (AIML)',
    phone: '',
    password: '',
  });

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [info, setInfo] = useState(null);

  const handlePasswordLogin = async (e) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const u = await login(email, password);
      navigate(ROLE_HOME[u.role] || '/');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleRequestOtp = async (e) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setDevOtpNotice(null);
    setBusy(true);
    try {
      const res = await requestPasswordlessOtp(email);
      setOtpStep('verify');
      setInfo(`One-time 6-digit login code generated (expires in ${res.data.expiresInMinutes} min).`);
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
      const u = await registerStudent(regForm);
      navigate(ROLE_HOME[u.role] || '/student');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const quickFill = (acct) => {
    setMode('password');
    setEmail(acct.email);
    setPassword(acct.pass);
    setError(null);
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
              Prevent fake, duplicate, and tampered fee receipts using tamper-evident digital signatures,
              QR code verification, and Self-Sovereign Identity credentials powered by eidStack.
            </p>
            <ul className="auth-features">
              <li>✓ Automated fee receipt issuance after payment confirmation</li>
              <li>✓ Cryptographic SHA-256 + HMAC integrity verification</li>
              <li>✓ Full eidStack SSI lifecycle: Schema → CredDef → OOB Offer → Proof</li>
              <li>✓ Role-based access control: Admin, Issuer, Verifier &amp; Student</li>
              <li>✓ Bulk CSV/Excel issuance with live SSE progress tracking</li>
            </ul>
          </div>

          <div style={{ marginTop: 28, fontSize: 12.5 }}>
            <Link to="/verify" style={{ color: '#93c5fd', fontWeight: 600 }}>
              Verify a Receipt QR / ID without signing in →
            </Link>
          </div>
        </div>

        <div className="auth-form-pane">
          <div className="tabs">
            <button type="button" className={`tab-btn${mode === 'password' ? ' active' : ''}`} onClick={() => { setMode('password'); setError(null); }}>
              Password Login
            </button>
            <button type="button" className={`tab-btn${mode === 'passwordless' ? ' active' : ''}`} onClick={() => { setMode('passwordless'); setOtpStep('request'); setError(null); }}>
              Passwordless OTP
            </button>
            <button type="button" className={`tab-btn${mode === 'register' ? ' active' : ''}`} onClick={() => { setMode('register'); setError(null); }}>
              Student Sign Up
            </button>
          </div>

          {error && <Alert type="error" title="Authentication Error">{error}</Alert>}
          {info && <Alert type="info">{info}</Alert>}
          {devOtpNotice && (
            <Alert type="warning" title="Development Mode OTP Preview">
              No SMTP gateway is configured. Your 6-digit one-time code is <strong className="mono">{devOtpNotice}</strong>.
            </Alert>
          )}

          {mode === 'password' && (
            <form onSubmit={handlePasswordLogin} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div className="field">
                <label>Email Address</label>
                <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@college.edu" />
              </div>
              <div className="field">
                <label>Password</label>
                <input type="password" required value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Enter password" />
              </div>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? 'Signing in…' : 'Sign In'}
              </button>

              <div className="mt-2">
                <div className="text-muted" style={{ fontSize: 12, fontWeight: 600 }}>Quick-fill Demo Role Accounts (after db:init):</div>
                <div className="role-quick-grid">
                  {DEMO_ACCOUNTS.map((acct) => (
                    <button key={acct.role} type="button" className="role-chip" onClick={() => quickFill(acct)}>
                      <strong>{acct.role}</strong>
                      <span>{acct.email} &bull; {acct.desc}</span>
                    </button>
                  ))}
                </div>
              </div>
            </form>
          )}

          {mode === 'passwordless' && otpStep === 'request' && (
            <form onSubmit={handleRequestOtp} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <p className="text-muted" style={{ margin: 0, fontSize: 13 }}>
                Sign in securely without a password using a single-use 6-digit verification code tied to your role account.
              </p>
              <div className="field">
                <label>Registered Email Address</label>
                <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="student@college.edu" />
              </div>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? 'Generating code…' : 'Send One-Time Code'}
              </button>
            </form>
          )}

          {mode === 'passwordless' && otpStep === 'verify' && (
            <form onSubmit={handleVerifyOtp} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div className="field">
                <label>Email Address</label>
                <input type="email" value={email} disabled />
              </div>
              <div className="field">
                <label>6-Digit One-Time Code</label>
                <input type="text" required maxLength={6} value={otpCode} onChange={(e) => setOtpCode(e.target.value)} placeholder="000000" />
              </div>
              <div className="btn-row">
                <button type="submit" className="btn btn-primary" disabled={busy}>
                  {busy ? 'Verifying…' : 'Verify & Sign In'}
                </button>
                <button type="button" className="btn btn-outline" onClick={() => { setOtpStep('request'); setDevOtpNotice(null); }}>
                  Resend Code
                </button>
              </div>
            </form>
          )}

          {mode === 'register' && (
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
                <div className="field">
                  <label>Phone (optional)</label>
                  <input value={regForm.phone} onChange={(e) => setRegForm({ ...regForm, phone: e.target.value })} />
                </div>
                <div className="field">
                  <label>Password (min 6 chars)</label>
                  <input type="password" required minLength={6} value={regForm.password} onChange={(e) => setRegForm({ ...regForm, password: e.target.value })} />
                </div>
              </div>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? 'Creating account…' : 'Create Student Account'}
              </button>
              <div className="field-hint">
                Self-registration assigns the <strong>student</strong> role. Issuer, Verifier, and Admin accounts are created by an Administrator.
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
