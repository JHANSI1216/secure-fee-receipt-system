import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth, ROLE_HOME } from '../context/AuthContext';
import Alert from '../components/Alert';
import StatusBadge from '../components/StatusBadge';

export default function LoginPage() {
  const {
    getHumanCheck,
    login,
    requestQrLogin,
    checkQrLoginStatus,
    requestPasswordReset,
    confirmPasswordReset,
    requestPasswordlessOtp,
    verifyPasswordlessOtp,
    registerStudent,
  } = useAuth();
  const navigate = useNavigate();

  // Main login tabs: 'password' | 'qr' | 'register' | 'forgot'
  const [tab, setTab] = useState('password');
  const [selectedRole, setSelectedRole] = useState('student');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  // Forgot Password state
  const [forgotStep, setForgotStep] = useState('request'); // 'request' | 'reset'
  const [resetOtp, setResetOtp] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');

  // Human Verification ("Verify API" — robot/human check)
  const [humanPrompt, setHumanPrompt] = useState('');
  const [challengeToken, setChallengeToken] = useState('');
  const [humanAnswer, setHumanAnswer] = useState('');
  const [humanChecked, setHumanChecked] = useState(false);

  // Shared Email OTP verification step after Password or QR approval
  const [otpStage, setOtpStage] = useState(false);
  const [otpCode, setOtpCode] = useState('');

  // QR Login state
  const [qrSession, setQrSession] = useState(null);
  const [qrState, setQrState] = useState('');
  const pollRef = useRef(null);

  // Student Sign Up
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

  const loadHumanChallenge = useCallback(async () => {
    try {
      const res = await getHumanCheck();
      setChallengeToken(res.data.challengeToken);
      setHumanPrompt(res.data.prompt);
      setHumanAnswer('');
      setHumanChecked(false);
    } catch {
      // ignore
    }
  }, [getHumanCheck]);

  useEffect(() => {
    loadHumanChallenge();
    return () => clearInterval(pollRef.current);
  }, [loadHumanChallenge]);

  const resetAuthFlow = (nextTab) => {
    clearInterval(pollRef.current);
    setTab(nextTab);
    setOtpStage(false);
    setOtpCode('');
    setForgotStep('request');
    setResetOtp('');
    setNewPassword('');
    setConfirmNewPassword('');
    setQrSession(null);
    setQrState('');
    setError(null);
    setInfo(null);
    loadHumanChallenge();
  };

  // Forgot Password — Step 1: Send reset OTP to email
  const handleForgotRequest = async (e) => {
    e.preventDefault();
    if (!humanChecked) {
      setError('Please check "I am not a robot" and answer the verification prompt.');
      return;
    }
    setError(null);
    setInfo(null);
    setBusy(true);
    try {
      const cleanEmail = email.trim().toLowerCase();
      const res = await requestPasswordReset(cleanEmail, selectedRole, {
        challengeToken,
        answer: humanAnswer,
      });
      setEmail(cleanEmail);
      setForgotStep('reset');
      setInfo(res.data.message);
    } catch (err) {
      setError(err.message);
      loadHumanChallenge();
    } finally {
      setBusy(false);
    }
  };

  // Forgot Password — Step 2: Verify OTP & save new password
  const handleForgotReset = async (e) => {
    e.preventDefault();
    if (newPassword !== confirmNewPassword) {
      setError('New password and confirm password do not match.');
      return;
    }
    setError(null);
    setInfo(null);
    setBusy(true);
    try {
      const res = await confirmPasswordReset({
        email: email.trim().toLowerCase(),
        code: resetOtp.trim(),
        newPassword,
        role: selectedRole,
      });
      setTab('password');
      setForgotStep('request');
      setResetOtp('');
      setNewPassword('');
      setConfirmNewPassword('');
      setPassword('');
      setInfo(res.message);
      loadHumanChallenge();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  // Tab 1: Email + Password + Human Check -> sends OTP to user's email
  const handlePasswordSubmit = async (e) => {
    e.preventDefault();
    if (!humanChecked) {
      setError('Please check "I am not a robot" and answer the verification prompt.');
      return;
    }
    setError(null);
    setInfo(null);
    setBusy(true);
    try {
      const cleanEmail = email.trim().toLowerCase();
      const data = await login(cleanEmail, password, selectedRole, {
        challengeToken,
        answer: humanAnswer,
      });
      if (data.otpRequired) {
        setEmail(cleanEmail);
        setOtpStage(true);
        setInfo(data.message);
      } else if (data.user) {
        navigate(ROLE_HOME[data.user.role] || '/');
      }
    } catch (err) {
      setError(err.message);
      loadHumanChallenge();
    } finally {
      setBusy(false);
    }
  };

  // Tab 2: QR Login -> poll until scanned/approved -> sends OTP to user's email
  const pollQr = async (token) => {
    try {
      const res = await checkQrLoginStatus(token);
      const d = res.data;
      setQrState(d.status || 'pending');

      if (d.status === 'approved' && d.otpRequired) {
        clearInterval(pollRef.current);
        setQrSession(null);
        setOtpStage(true);
        setInfo(d.message);
      }
    } catch (err) {
      clearInterval(pollRef.current);
      setError(err.message);
    }
  };

  const handleQrRequest = async (e) => {
    e.preventDefault();
    if (!humanChecked) {
      setError('Please check "I am not a robot" and answer the verification prompt.');
      return;
    }
    setError(null);
    setInfo(null);
    setBusy(true);
    clearInterval(pollRef.current);
    try {
      const cleanEmail = email.trim().toLowerCase();
      const res = await requestQrLogin(cleanEmail, selectedRole, {
        challengeToken,
        answer: humanAnswer,
      });
      setEmail(cleanEmail);
      setQrSession(res.data);
      setQrState(res.data.status || 'pending');
      setInfo('Scan the QR code with your phone camera (or open the approval link) to continue.');
      if (res.data.qrToken) {
        pollRef.current = setInterval(() => pollQr(res.data.qrToken), 2500);
      }
    } catch (err) {
      setError(err.message);
      loadHumanChallenge();
    } finally {
      setBusy(false);
    }
  };

  // Final Email OTP Verification for both tabs
  const handleVerifyOtp = async (e) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const u = await verifyPasswordlessOtp({
        email: email.trim().toLowerCase(),
        code: otpCode.trim(),
        role: selectedRole,
      });
      navigate(ROLE_HOME[u.role] || '/');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleResendOtp = async () => {
    setError(null);
    setBusy(true);
    try {
      const res = await requestPasswordlessOtp(email.trim().toLowerCase(), selectedRole);
      setInfo(res.data.message);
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
      navigate(ROLE_HOME[u.role] || '/student/receipts');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const renderHumanVerifyBox = () => (
    <div style={{ background: '#f8fafc', border: '1px solid #cbd5e1', borderRadius: 8, padding: '10px 12px' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={humanChecked}
            onChange={(e) => setHumanChecked(e.target.checked)}
            style={{ width: 16, height: 16 }}
          />
          I am not a robot
        </label>
        <button type="button" className="btn btn-ghost btn-sm" onClick={loadHumanChallenge} title="New challenge">
          ↻ Refresh
        </button>
      </div>
      {humanChecked && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8 }}>
          <span style={{ fontSize: 12.5, fontWeight: 600, color: '#334155', whiteSpace: 'nowrap' }}>
            {humanPrompt || 'Loading…'}
          </span>
          <input
            type="number"
            required
            value={humanAnswer}
            onChange={(e) => setHumanAnswer(e.target.value)}
            placeholder="Answer"
            style={{ width: 96, padding: '6px 8px', border: '1px solid #cbd5e1', borderRadius: 6, fontSize: 13 }}
          />
        </div>
      )}
    </div>
  );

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
              <li>✓ Login with Email &amp; Password + Human Check + Email OTP</li>
              <li>✓ Login with QR + Human Check + Email OTP</li>
              <li>✓ Role validation for Admin, Issuer, Verifier &amp; Student</li>
              <li>✓ Credential verification restricted to Admin &amp; Verifier</li>
            </ul>
          </div>
        </div>

        <div className="auth-form-pane">
          <div className="tabs">
            <button
              type="button"
              className={`tab-btn${tab === 'password' ? ' active' : ''}`}
              onClick={() => resetAuthFlow('password')}
            >
              Email &amp; Password
            </button>
            <button
              type="button"
              className={`tab-btn${tab === 'qr' ? ' active' : ''}`}
              onClick={() => resetAuthFlow('qr')}
            >
              Login with QR
            </button>
            <button
              type="button"
              className={`tab-btn${tab === 'register' ? ' active' : ''}`}
              onClick={() => resetAuthFlow('register')}
            >
              Student Sign Up
            </button>
          </div>

          {error && <Alert type="error" title="Authentication Error">{error}</Alert>}
          {info && <Alert type="info">{info}</Alert>}

          {/* Shared Email OTP Step */}
          {otpStage && (tab === 'password' || tab === 'qr') && (
            <form onSubmit={handleVerifyOtp} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div className="field">
                <label>Account</label>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <input type="email" value={email} disabled style={{ flex: 1 }} />
                  <span className="badge badge-role">{selectedRole}</span>
                </div>
              </div>
              <div className="field">
                <label>Enter 6-Digit OTP Sent to {email}</label>
                <input
                  type="text"
                  required
                  autoFocus
                  inputMode="numeric"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ''))}
                  placeholder="Enter 6-digit OTP from your email"
                />
              </div>
              <div className="btn-row">
                <button type="submit" className="btn btn-primary" disabled={busy || otpCode.length !== 6}>
                  {busy ? 'Verifying OTP…' : 'Verify OTP & Sign In'}
                </button>
                <button type="button" className="btn btn-outline" disabled={busy} onClick={handleResendOtp}>
                  Resend OTP
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => resetAuthFlow(tab)}>
                  Start Over
                </button>
              </div>
            </form>
          )}

          {/* Tab 1: Login with Email & Password + Human Check -> Email OTP */}
          {tab === 'password' && !otpStage && (
            <form onSubmit={handlePasswordSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="field">
                <label>Select Role</label>
                <select value={selectedRole} onChange={(e) => setSelectedRole(e.target.value)}>
                  <option value="student">Student (Holder)</option>
                  <option value="issuer">Issuer (Accounts Dept)</option>
                  <option value="verifier">Verifier (Auditor / Cell)</option>
                  <option value="admin">Admin (Coordinator)</option>
                </select>
              </div>
              <div className="field">
                <label>Email Address</label>
                <input
                  type="email"
                  required
                  autoFocus
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Enter your registered email"
                />
              </div>
              <div className="field">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <label>Password</label>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    style={{ padding: '2px 4px', fontSize: 12, color: 'var(--primary)' }}
                    onClick={() => resetAuthFlow('forgot')}
                  >
                    Forgot password?
                  </button>
                </div>
                <input
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
                />
              </div>
              {renderHumanVerifyBox()}
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? 'Verifying & Sending Email OTP…' : 'Sign In & Send Email OTP'}
              </button>
            </form>
          )}

          {/* Forgot Password Flow */}
          {tab === 'forgot' && forgotStep === 'request' && (
            <form onSubmit={handleForgotRequest} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <h3 style={{ fontSize: 16 }}>Reset Your Password</h3>
              <div className="field">
                <label>Select Role</label>
                <select value={selectedRole} onChange={(e) => setSelectedRole(e.target.value)}>
                  <option value="student">Student (Holder)</option>
                  <option value="issuer">Issuer (Accounts Dept)</option>
                  <option value="verifier">Verifier (Auditor / Cell)</option>
                  <option value="admin">Admin (Coordinator)</option>
                </select>
              </div>
              <div className="field">
                <label>Registered Email Address</label>
                <input
                  type="email"
                  required
                  autoFocus
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Enter your registered email"
                />
                <div className="field-hint">
                  We&apos;ll send a 6-digit password reset OTP to your email address.
                </div>
              </div>
              {renderHumanVerifyBox()}
              <div className="btn-row">
                <button type="submit" className="btn btn-primary" disabled={busy}>
                  {busy ? 'Sending Reset OTP…' : 'Send Reset OTP'}
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => resetAuthFlow('password')}>
                  Back to Login
                </button>
              </div>
            </form>
          )}

          {tab === 'forgot' && forgotStep === 'reset' && (
            <form onSubmit={handleForgotReset} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <h3 style={{ fontSize: 16 }}>Set New Password</h3>
              <div className="field">
                <label>Account</label>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <input type="email" value={email} disabled style={{ flex: 1 }} />
                  <span className="badge badge-role">{selectedRole}</span>
                </div>
              </div>
              <div className="field">
                <label>6-Digit Reset OTP from Email</label>
                <input
                  type="text"
                  required
                  autoFocus
                  inputMode="numeric"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  value={resetOtp}
                  onChange={(e) => setResetOtp(e.target.value.replace(/\D/g, ''))}
                  placeholder="Enter 6-digit OTP"
                />
              </div>
              <div className="field">
                <label>New Password (min 6 chars)</label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Enter new password"
                />
              </div>
              <div className="field">
                <label>Confirm New Password</label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={confirmNewPassword}
                  onChange={(e) => setConfirmNewPassword(e.target.value)}
                  placeholder="Confirm new password"
                />
              </div>
              <div className="btn-row">
                <button type="submit" className="btn btn-primary" disabled={busy || resetOtp.length !== 6}>
                  {busy ? 'Resetting…' : 'Reset Password'}
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => resetAuthFlow('password')}>
                  Cancel
                </button>
              </div>
            </form>
          )}

          {/* Tab 2: Login with QR + Human Check -> Email OTP */}
          {tab === 'qr' && !otpStage && !qrSession && (
            <form onSubmit={handleQrRequest} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="field">
                <label>Select Role</label>
                <select value={selectedRole} onChange={(e) => setSelectedRole(e.target.value)}>
                  <option value="student">Student (Holder)</option>
                  <option value="issuer">Issuer (Accounts Dept)</option>
                  <option value="verifier">Verifier (Auditor / Cell)</option>
                  <option value="admin">Admin (Coordinator)</option>
                </select>
              </div>
              <div className="field">
                <label>Email Address</label>
                <input
                  type="email"
                  required
                  autoFocus
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Enter your registered email"
                />
                <div className="field-hint">
                  Generates a Login QR code. Scan &amp; approve it to receive your 6-digit login OTP in your email.
                </div>
              </div>
              {renderHumanVerifyBox()}
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? 'Generating Login QR…' : 'Generate Login QR'}
              </button>
            </form>
          )}

          {tab === 'qr' && !otpStage && qrSession && (
            <div className="qr-box">
              <StatusBadge status={qrState || 'pending'} />
              {qrSession.qrDataUrl && <img src={qrSession.qrDataUrl} alt="Login QR Code" />}
              <div className="mono" style={{ fontSize: 11.5 }}>{qrSession.approveUrl}</div>
              <div className="btn-row" style={{ justifyContent: 'center' }}>
                <a className="btn btn-outline btn-sm" href={qrSession.approveUrl} target="_blank" rel="noreferrer">
                  Open Approval Link ↗
                </a>
                <button type="button" className="btn btn-primary btn-sm" onClick={() => pollQr(qrSession.qrToken)}>
                  Check Status
                </button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => resetAuthFlow('qr')}>
                  Cancel
                </button>
              </div>
            </div>
          )}

          {/* Tab 3: Student Sign Up */}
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
                  <input type="email" required value={regForm.email} onChange={(e) => setRegForm({ ...regForm, email: e.target.value })} placeholder="your.name@college.edu" />
                </div>
                <div className="field">
                  <label>Phone (optional)</label>
                  <input value={regForm.phone} onChange={(e) => setRegForm({ ...regForm, phone: e.target.value })} placeholder="+91..." />
                </div>
                <div className="field">
                  <label>Password (min 6 chars)</label>
                  <input type="password" required minLength={6} value={regForm.password} onChange={(e) => setRegForm({ ...regForm, password: e.target.value })} />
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
