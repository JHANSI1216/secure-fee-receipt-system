import React, { useEffect, useState, useRef } from 'react';
import Layout from '../components/Layout';
import Alert from '../components/Alert';
import StatusBadge from '../components/StatusBadge';
import { apiRequest } from '../services/api';

const DEFAULT_ATTRS = ['studentName', 'rollNumber', 'receiptId', 'feeType', 'amountPaid', 'status'];

export default function VerifierProofPage() {
  const [tab, setTab] = useState('receipt'); // receipt | ssi
  const [credDefs, setCredDefs] = useState([]);

  // Receipt ID / Integrity Verification form
  const [receiptForm, setReceiptForm] = useState({ receiptId: '', rollNumber: '', amountPaid: '' });
  const [receiptResult, setReceiptResult] = useState(null);

  // Step 4 SSI Proof Request form
  const [credDefId, setCredDefId] = useState('');
  const [selectedAttrs, setSelectedAttrs] = useState(['studentName', 'rollNumber', 'amountPaid', 'status']);
  const [customAttr, setCustomAttr] = useState('');
  const [predicate, setPredicate] = useState({ name: '', pType: '>=', pValue: '' });
  const [comment, setComment] = useState('Show your official fee receipt to verify payment status');

  const [proofSession, setProofSession] = useState(null);
  const [proofStatus, setProofStatus] = useState(null);
  const [polling, setPolling] = useState(false);

  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const pollRef = useRef(null);

  useEffect(() => {
    apiRequest('/api/ssi/credential-definitions')
      .then((res) => {
        setCredDefs(res?.data?.items || []);
        if (res.defaultCredDefId) setCredDefId(res.defaultCredDefId);
      })
      .catch(() => {});
    return () => clearInterval(pollRef.current);
  }, []);

  const verifyReceipt = async (e) => {
    e.preventDefault();
    setErr(null);
    setReceiptResult(null);
    setBusy(true);
    try {
      const body = { receiptId: receiptForm.receiptId.trim() };
      if (receiptForm.rollNumber.trim()) body.rollNumber = receiptForm.rollNumber.trim();
      if (receiptForm.amountPaid.trim()) body.amountPaid = receiptForm.amountPaid.trim();
      const res = await apiRequest('/api/verification/verify-receipt', { method: 'POST', body });
      setReceiptResult(res.data);
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };

  const checkProofStatus = async (proofRecordId) => {
    setPolling(true);
    try {
      const res = await apiRequest(`/api/verification/proof-status?proofRecordId=${encodeURIComponent(proofRecordId)}`);
      const d = res.data;
      setProofStatus(d);
      if (d.state === 'done' || d.state === 'abandoned') {
        clearInterval(pollRef.current);
      }
    } catch (e) {
      setErr(e);
      clearInterval(pollRef.current);
    } finally {
      setPolling(false);
    }
  };

  const createProof = async (e) => {
    e.preventDefault();
    setErr(null);
    setProofSession(null);
    setProofStatus(null);
    setBusy(true);
    clearInterval(pollRef.current);
    try {
      const attrs = [...selectedAttrs];
      if (customAttr.trim()) {
        customAttr.split(',').map((s) => s.trim()).filter(Boolean).forEach((a) => {
          if (!attrs.includes(a)) attrs.push(a);
        });
      }
      const predicates = predicate.name.trim() && predicate.pValue !== ''
        ? [{ name: predicate.name.trim(), pType: predicate.pType, pValue: Number(predicate.pValue) }]
        : [];
      const res = await apiRequest('/api/verification/proof-request', {
        method: 'POST',
        body: { credDefId, attributes: attrs, predicates, comment },
      });
      setProofSession(res.data);
      setProofStatus({ state: res.data.state || 'request-sent', outcome: 'PENDING' });
      if (res.data.proofRecordId) {
        pollRef.current = setInterval(() => checkProofStatus(res.data.proofRecordId), 3500);
      }
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };

  const toggleAttr = (name) => {
    setSelectedAttrs((prev) => (prev.includes(name) ? prev.filter((a) => a !== name) : [...prev, name]));
  };

  return (
    <Layout title="Verify Fee Receipt & SSI Proof (Step 4)">
      <div className="page-header">
        <div>
          <h1>Receipt &amp; Proof Verification</h1>
          <p className="page-subtitle">Check receipt IDs/claimed values against SHA-256 hashes or request selective-disclosure SSI proofs from student wallets.</p>
        </div>
      </div>

      {err && <Alert type="error" title={err.code || 'Verification Error'} hint={err.hint} onClose={() => setErr(null)}>{err.message}</Alert>}

      <div className="tabs">
        <button type="button" className={`tab-btn${tab === 'receipt' ? ' active' : ''}`} onClick={() => setTab('receipt')}>
          Receipt ID &amp; Tamper Check
        </button>
        <button type="button" className={`tab-btn${tab === 'ssi' ? ' active' : ''}`} onClick={() => setTab('ssi')}>
          Step 4: SSI Proof Request (QR Code)
        </button>
      </div>

      {tab === 'receipt' && (
        <div className="grid-2">
          <div className="card">
            <div className="card-header"><h3>Verify Fee Receipt Authenticity</h3></div>
            <form onSubmit={verifyReceipt} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="field">
                <label>Receipt ID *</label>
                <input required value={receiptForm.receiptId} onChange={(e) => setReceiptForm({ ...receiptForm, receiptId: e.target.value })} placeholder="RCPT-2026-DEMO01" />
              </div>
              <div className="field">
                <label>Claimed Roll Number (optional — catches altered printouts)</label>
                <input value={receiptForm.rollNumber} onChange={(e) => setReceiptForm({ ...receiptForm, rollNumber: e.target.value })} placeholder="23B-CSM-001" />
              </div>
              <div className="field">
                <label>Claimed Amount Paid (optional — catches edited amounts)</label>
                <input type="number" step="0.01" value={receiptForm.amountPaid} onChange={(e) => setReceiptForm({ ...receiptForm, amountPaid: e.target.value })} placeholder="2500.00" />
              </div>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? 'Checking integrity…' : 'Verify Authenticity'}
              </button>
            </form>
          </div>

          <div className="card">
            <div className="card-header"><h3>Verification Result</h3></div>
            {!receiptResult ? (
              <div className="empty-state">Enter a Receipt ID to verify its record, expiry, revocation status, and SHA-256 + HMAC integrity signature.</div>
            ) : receiptResult.valid ? (
              <div>
                <div className="verify-hero-valid">
                  <h3 style={{ color: '#047857' }}>✓ VALID &amp; UNMODIFIED RECEIPT</h3>
                  <p style={{ margin: '4px 0 0', fontSize: 13 }}>Institutional record and cryptographic signature match.</p>
                </div>
                <div className="form-grid mt-3">
                  <div><div className="text-muted" style={{ fontSize: 11.5 }}>STUDENT</div><strong>{receiptResult.receipt.studentName}</strong></div>
                  <div><div className="text-muted" style={{ fontSize: 11.5 }}>ROLL NO</div><strong>{receiptResult.receipt.rollNumber}</strong></div>
                  <div><div className="text-muted" style={{ fontSize: 11.5 }}>FEE TYPE</div><strong>{receiptResult.receipt.feeType}</strong></div>
                  <div><div className="text-muted" style={{ fontSize: 11.5 }}>AMOUNT</div><strong>{receiptResult.receipt.currency} {receiptResult.receipt.amountPaid}</strong></div>
                  <div><div className="text-muted" style={{ fontSize: 11.5 }}>PAYMENT DATE</div><strong>{receiptResult.receipt.paymentDate}</strong></div>
                  <div><div className="text-muted" style={{ fontSize: 11.5 }}>STATUS</div><StatusBadge status={receiptResult.receipt.status} /></div>
                </div>
              </div>
            ) : (
              <div className="verify-hero-invalid">
                <h3 style={{ color: '#b91c1c' }}>✕ {receiptResult.failureCode}</h3>
                <p style={{ margin: '6px 0 0', fontSize: 13.5 }}>{receiptResult.reason}</p>
                <div style={{ marginTop: 8, fontSize: 12 }}>Automatically recorded in Failed Verification &amp; Fraud Log.</div>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'ssi' && (
        <div className="grid-2">
          <div className="card">
            <div className="card-header"><h3>Create Proof Request (POST /verification/createproofRequest)</h3></div>
            <form onSubmit={createProof} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="field">
                <label>Accepted Credential Definition ID *</label>
                <input required value={credDefId} onChange={(e) => setCredDefId(e.target.value)} list="verifier-creddefs" placeholder="did:indy:bcovrin:test:.../CLAIM_DEF/..." />
                <datalist id="verifier-creddefs">
                  {credDefs.map((cd) => {
                    const id = cd.credDefId || cd.cred_def_id;
                    return <option key={id} value={id}>{cd.schema?.name || cd.schema_name}</option>;
                  })}
                </datalist>
              </div>

              <div className="field">
                <label>Selective Disclosure Attributes (wallet shares ONLY these)</label>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 4 }}>
                  {DEFAULT_ATTRS.map((a) => (
                    <label key={a} style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12.5, padding: '4px 8px', background: '#f8fafc', border: '1px solid #cbd5e1', borderRadius: 6 }}>
                      <input type="checkbox" checked={selectedAttrs.includes(a)} onChange={() => toggleAttr(a)} />
                      {a}
                    </label>
                  ))}
                </div>
                <input className="mt-2" value={customAttr} onChange={(e) => setCustomAttr(e.target.value)} placeholder="Extra comma-separated attributeNames (optional)" />
              </div>

              <div className="field">
                <label>Optional Predicate (zero-knowledge numeric check)</label>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 80px 100px', gap: 6 }}>
                  <input value={predicate.name} onChange={(e) => setPredicate({ ...predicate, name: e.target.value })} placeholder="e.g. amountPaid" />
                  <select value={predicate.pType} onChange={(e) => setPredicate({ ...predicate, pType: e.target.value })}>
                    <option value=">=">&gt;=</option>
                    <option value="<=">&lt;=</option>
                    <option value=">">&gt;</option>
                    <option value="<">&lt;</option>
                  </select>
                  <input type="number" value={predicate.pValue} onChange={(e) => setPredicate({ ...predicate, pValue: e.target.value })} placeholder="1000" />
                </div>
              </div>

              <div className="field">
                <label>Comment Shown to Wallet Holder</label>
                <input value={comment} onChange={(e) => setComment(e.target.value)} />
              </div>

              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? 'Creating Proof QR…' : 'Generate Proof Request QR'}
              </button>
            </form>
          </div>

          <div className="card">
            <div className="card-header">
              <h3>Proof QR &amp; Live Result</h3>
              {proofSession?.proofRecordId && (
                <button type="button" className="btn btn-outline btn-sm" onClick={() => checkProofStatus(proofSession.proofRecordId)} disabled={polling}>
                  {polling ? 'Checking…' : 'Check Status'}
                </button>
              )}
            </div>

            {!proofSession ? (
              <div className="empty-state">
                Generate a proof request to show a QR code. A proof is accepted <strong>ONLY</strong> when both <code>verified: true</code> AND <code>issuerTrusted: true</code> (IDS trust registry).
              </div>
            ) : (
              <div>
                <div className="qr-box">
                  <StatusBadge status={proofStatus?.outcome || proofStatus?.state || 'request-sent'} />
                  {proofSession.qrDataUrl && <img src={proofSession.qrDataUrl} alt="Proof Request QR" />}
                  <div className="mono" style={{ fontSize: 11.5 }}>{proofSession.shortUrl}</div>
                  <div className="text-muted" style={{ fontSize: 12 }}>Proof Record ID: <span className="mono">{proofSession.proofRecordId}</span></div>
                </div>

                {proofStatus?.state === 'done' && (
                  <div className="mt-3">
                    {proofStatus.accepted ? (
                      <div className="verify-hero-valid">
                        <h4 style={{ color: '#047857' }}>✓ ACCEPTED — TRUSTED_ISSUER</h4>
                        <p style={{ margin: '4px 0 0', fontSize: 13 }}><code>verified: true</code> &amp; <code>issuerTrusted: true</code></p>
                      </div>
                    ) : proofStatus.verified && !proofStatus.issuerTrusted ? (
                      <div className="verify-hero-warning">
                        <h4 style={{ color: '#b45309' }}>⚠ CRYPTOGRAPHICALLY_VALID_UNTRUSTED_ISSUER</h4>
                        <p style={{ margin: '4px 0 0', fontSize: 13 }}>
                          Math checks out (<code>verified: true</code>), but issuer is NOT in the IDS trust registry (<code>issuerTrusted: false</code>).
                          {proofStatus.reason && ` Reason: ${proofStatus.reason}`}
                        </p>
                      </div>
                    ) : (
                      <div className="verify-hero-invalid">
                        <h4 style={{ color: '#b91c1c' }}>✕ PROOF FAILED</h4>
                        <p style={{ margin: '4px 0 0', fontSize: 13 }}>{proofStatus.reason || 'Proof did not pass verification.'}</p>
                      </div>
                    )}

                    {proofStatus.revealedAttributes && (
                      <div className="mt-3">
                        <strong style={{ fontSize: 12.5 }}>Revealed Attributes:</strong>
                        <pre className="mono" style={{ background: '#f8fafc', padding: 10, borderRadius: 6, border: '1px solid #e2e8f0' }}>
                          {JSON.stringify(proofStatus.revealedAttributes, null, 2)}
                        </pre>
                      </div>
                    )}
                  </div>
                )}

                {proofStatus?.state === 'abandoned' && (
                  <div className="mt-3">
                    <Alert type="warning" title="Proof Declined">The holder declined or abandoned this proof request. Send a new request.</Alert>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </Layout>
  );
}
