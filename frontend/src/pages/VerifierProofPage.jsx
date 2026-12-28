import React, { useEffect, useState, useRef, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import Layout from '../components/Layout';
import Alert from '../components/Alert';
import StatusBadge from '../components/StatusBadge';
import { apiRequest } from '../services/api';

const DEFAULT_ATTRS = ['studentName', 'rollNumber', 'receiptId', 'feeType', 'amountPaid', 'status'];

function extractReceiptIdFromQrText(rawText) {
  const text = String(rawText || '').trim();
  if (!text) return '';
  try {
    const url = new URL(text);
    const fromParam = url.searchParams.get('receiptId');
    if (fromParam) return fromParam.trim();
  } catch {
    // Not a URL — use raw scanned value
  }
  return text;
}

export default function VerifierProofPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  // Dropdown mode: 'camera' | 'upload' | 'ssi'
  const [qrMode, setQrMode] = useState('camera');
  const [credDefs, setCredDefs] = useState([]);

  const [receiptResult, setReceiptResult] = useState(null);
  const [scanning, setScanning] = useState(false);
  const [scanNote, setScanNote] = useState(null);
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const scanLoopRef = useRef(null);

  // SSI Proof Request QR state
  const [credDefId, setCredDefId] = useState('');
  const [selectedAttrs, setSelectedAttrs] = useState(['studentName', 'rollNumber', 'amountPaid', 'status']);
  const [comment, setComment] = useState('Show your official fee receipt to verify payment status');
  const [proofSession, setProofSession] = useState(null);
  const [proofStatus, setProofStatus] = useState(null);
  const [polling, setPolling] = useState(false);

  const [err, setErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const pollRef = useRef(null);

  const stopCamera = useCallback(() => {
    cancelAnimationFrame(scanLoopRef.current);
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setScanning(false);
  }, []);

  const verifyQrReceiptId = useCallback(async (rawQrText) => {
    const clean = extractReceiptIdFromQrText(rawQrText);
    if (!clean) return;
    setErr(null);
    setReceiptResult(null);
    setBusy(true);
    try {
      const res = await apiRequest('/api/verification/verify-receipt', {
        method: 'POST',
        body: { receiptId: clean, verificationType: 'RECEIPT_QR' },
      });
      setReceiptResult(res.data);
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    apiRequest('/api/ssi/credential-definitions')
      .then((res) => {
        setCredDefs(res?.data?.items || []);
        if (res.defaultCredDefId) setCredDefId(res.defaultCredDefId);
      })
      .catch(() => {});
    return () => {
      clearInterval(pollRef.current);
      stopCamera();
    };
  }, [stopCamera]);

  // Auto-verify if opened via QR deep-link ?receiptId=...
  useEffect(() => {
    const fromUrl = searchParams.get('receiptId');
    if (fromUrl) {
      verifyQrReceiptId(fromUrl);
    }
  }, [searchParams, verifyQrReceiptId]);

  const handleModeChange = (nextMode) => {
    stopCamera();
    setQrMode(nextMode);
    setErr(null);
    setScanNote(null);
  };

  const startCameraScan = async () => {
    setErr(null);
    setScanNote(null);
    if (!('BarcodeDetector' in window)) {
      setScanNote('Live camera QR scanning requires Chrome or Edge. Switch the dropdown to "Upload Receipt QR Image" instead.');
      return;
    }
    try {
      const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      streamRef.current = stream;
      setScanning(true);
      setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
      }, 50);

      const tick = async () => {
        if (!streamRef.current) return;
        if (videoRef.current && videoRef.current.readyState >= 2) {
          try {
            const codes = await detector.detect(videoRef.current);
            if (codes.length > 0 && codes[0].rawValue) {
              const extracted = extractReceiptIdFromQrText(codes[0].rawValue);
              stopCamera();
              setSearchParams({ receiptId: extracted });
              verifyQrReceiptId(extracted);
              return;
            }
          } catch {
            // continue scanning
          }
        }
        scanLoopRef.current = requestAnimationFrame(tick);
      };
      scanLoopRef.current = requestAnimationFrame(tick);
    } catch (e) {
      setErr({ message: `Camera access failed: ${e.message}` });
      stopCamera();
    }
  };

  const handleQrImageUpload = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setErr(null);
    setScanNote(null);

    if (!('BarcodeDetector' in window)) {
      setScanNote('QR image decoding requires Chrome or Edge.');
      return;
    }

    try {
      const bitmap = await createImageBitmap(file);
      const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
      const codes = await detector.detect(bitmap);
      bitmap.close?.();
      if (codes.length === 0 || !codes[0].rawValue) {
        setErr({ message: 'No QR code detected in the uploaded image.' });
        return;
      }
      const extracted = extractReceiptIdFromQrText(codes[0].rawValue);
      setSearchParams({ receiptId: extracted });
      await verifyQrReceiptId(extracted);
    } catch (e) {
      setErr({ message: `Failed to decode QR image: ${e.message}` });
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
      const res = await apiRequest('/api/verification/proof-request', {
        method: 'POST',
        body: { credDefId, attributes: selectedAttrs, comment },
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
    <Layout title="QR Credential Verification (Admin / Verifier Only)">
      <div className="page-header">
        <div>
          <h1>QR Code Verification</h1>
          <p className="page-subtitle">Choose a QR verification method from the dropdown to verify fee receipt credentials.</p>
        </div>
      </div>

      {err && <Alert type="error" title={err.code || 'Verification Error'} hint={err.hint} onClose={() => setErr(null)}>{err.message}</Alert>}
      {scanNote && <Alert type="info" onClose={() => setScanNote(null)}>{scanNote}</Alert>}

      <div className="card mb-4">
        <div className="field" style={{ maxWidth: 420 }}>
          <label>Select QR Verification Option</label>
          <select value={qrMode} onChange={(e) => handleModeChange(e.target.value)}>
            <option value="camera">Scan Receipt QR (Camera)</option>
            <option value="upload">Upload Receipt QR Image</option>
            <option value="ssi">Generate SSI Proof Request QR (eidStack Wallet)</option>
          </select>
        </div>
      </div>

      {qrMode !== 'ssi' ? (
        <div className="grid-2">
          <div className="card">
            <div className="card-header">
              <h3>{qrMode === 'camera' ? 'Camera QR Scanner' : 'Upload QR Code Image'}</h3>
            </div>

            {qrMode === 'camera' && (
              <div>
                <div className="btn-row mb-3">
                  {!scanning ? (
                    <button type="button" className="btn btn-primary" onClick={startCameraScan} disabled={busy}>
                      Start Camera QR Scan
                    </button>
                  ) : (
                    <button type="button" className="btn btn-danger" onClick={stopCamera}>
                      Stop Camera
                    </button>
                  )}
                </div>
                {scanning ? (
                  <div style={{ textAlign: 'center', background: '#0f172a', borderRadius: 8, padding: 10 }}>
                    <video ref={videoRef} playsInline muted style={{ width: '100%', maxHeight: 260, borderRadius: 6 }} />
                    <div style={{ color: '#cbd5e1', fontSize: 12, marginTop: 6 }}>Point camera at the Receipt QR code…</div>
                  </div>
                ) : (
                  <div className="empty-state">Click &quot;Start Camera QR Scan&quot; to verify a student&apos;s receipt QR code.</div>
                )}
              </div>
            )}

            {qrMode === 'upload' && (
              <div>
                <label className="btn btn-primary" style={{ cursor: 'pointer' }}>
                  {busy ? 'Verifying QR…' : 'Choose Receipt QR Image (.png / .jpg)'}
                  <input type="file" accept="image/*" hidden onChange={handleQrImageUpload} disabled={busy} />
                </label>
                <div className="field-hint mt-2">
                  Upload a screenshot or photo of the student&apos;s receipt QR code to verify its authenticity.
                </div>
              </div>
            )}
          </div>

          <div className="card">
            <div className="card-header"><h3>QR Verification Result</h3></div>
            {!receiptResult ? (
              <div className="empty-state">Scan or upload a Receipt QR code to view verification status.</div>
            ) : receiptResult.valid ? (
              <div>
                <div className="verify-hero-valid">
                  <h3 style={{ color: '#047857' }}>✓ VALID &amp; UNMODIFIED RECEIPT</h3>
                  <p style={{ margin: '4px 0 0', fontSize: 13 }}>Cryptographic SHA-256 &amp; HMAC signature verified.</p>
                </div>
                <div className="form-grid mt-3">
                  <div><div className="text-muted" style={{ fontSize: 11.5 }}>RECEIPT ID</div><strong className="mono">{receiptResult.receipt.receiptId}</strong></div>
                  <div><div className="text-muted" style={{ fontSize: 11.5 }}>STATUS</div><StatusBadge status={receiptResult.receipt.status} /></div>
                  <div><div className="text-muted" style={{ fontSize: 11.5 }}>STUDENT</div><strong>{receiptResult.receipt.studentName}</strong></div>
                  <div><div className="text-muted" style={{ fontSize: 11.5 }}>ROLL NO</div><strong>{receiptResult.receipt.rollNumber}</strong></div>
                  <div><div className="text-muted" style={{ fontSize: 11.5 }}>FEE TYPE</div><strong>{receiptResult.receipt.feeType}</strong></div>
                  <div><div className="text-muted" style={{ fontSize: 11.5 }}>AMOUNT</div><strong>{receiptResult.receipt.currency} {receiptResult.receipt.amountPaid}</strong></div>
                  <div><div className="text-muted" style={{ fontSize: 11.5 }}>PAYMENT DATE</div><strong>{receiptResult.receipt.paymentDate}</strong></div>
                  <div><div className="text-muted" style={{ fontSize: 11.5 }}>PAYMENT REF</div><span className="mono">{receiptResult.receipt.paymentRef}</span></div>
                </div>
              </div>
            ) : (
              <div className="verify-hero-invalid">
                <h3 style={{ color: '#b91c1c' }}>✕ {receiptResult.failureCode}</h3>
                <p style={{ margin: '6px 0 0', fontSize: 13.5 }}>{receiptResult.reason}</p>
                <div style={{ marginTop: 8, fontSize: 12 }}>Logged in Failed Verification &amp; Fraud Log.</div>
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="grid-2">
          <div className="card">
            <div className="card-header"><h3>Generate SSI Proof Request QR</h3></div>
            <form onSubmit={createProof} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="field">
                <label>Credential Definition ID *</label>
                <input required value={credDefId} onChange={(e) => setCredDefId(e.target.value)} list="verifier-creddefs" placeholder="did:indy:bcovrin:test:.../CLAIM_DEF/..." />
                <datalist id="verifier-creddefs">
                  {credDefs.map((cd) => {
                    const id = cd.credDefId || cd.cred_def_id;
                    return <option key={id} value={id}>{cd.schema?.name || cd.schema_name}</option>;
                  })}
                </datalist>
              </div>

              <div className="field">
                <label>Attributes to Request</label>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 4 }}>
                  {DEFAULT_ATTRS.map((a) => (
                    <label key={a} style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12.5, padding: '4px 8px', background: '#f8fafc', border: '1px solid #cbd5e1', borderRadius: 6 }}>
                      <input type="checkbox" checked={selectedAttrs.includes(a)} onChange={() => toggleAttr(a)} />
                      {a}
                    </label>
                  ))}
                </div>
              </div>

              <div className="field">
                <label>Comment Shown in Student Wallet</label>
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
                Generate a proof request QR for the student to scan with their eidStack app. Accepted <strong>ONLY</strong> when <code>verified: true</code> AND <code>issuerTrusted: true</code>.
              </div>
            ) : (
              <div>
                <div className="qr-box">
                  <StatusBadge status={proofStatus?.outcome || proofStatus?.state || 'request-sent'} />
                  {proofSession.qrDataUrl && <img src={proofSession.qrDataUrl} alt="Proof Request QR" />}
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
                    <Alert type="warning" title="Proof Declined">The student declined or abandoned this proof request. Send a new request.</Alert>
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
