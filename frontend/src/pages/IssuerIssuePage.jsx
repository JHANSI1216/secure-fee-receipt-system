import React, { useEffect, useState, useCallback, useRef } from 'react';
import Layout from '../components/Layout';
import Alert from '../components/Alert';
import StatusBadge from '../components/StatusBadge';
import QrModal from '../components/QrModal';
import { apiRequest } from '../services/api';

export default function IssuerIssuePage() {
  const [receipts, setReceipts] = useState([]);
  const [students, setStudents] = useState([]);
  const [credDefs, setCredDefs] = useState([]);
  const [templates, setTemplates] = useState([]);
  const [search, setSearch] = useState('');

  const [form, setForm] = useState({
    studentId: '',
    feeType: 'Tuition Fee (Semester)',
    academicYear: '2026-27',
    amount: '45000',
    paymentMethod: 'UPI',
    paymentRef: '',
    credDefId: '',
    schemaId: '',
    templateId: '',
    comment: '',
    issueSsiOffer: true,
  });

  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [msg, setMsg] = useState(null);
  const [modal, setModal] = useState(null);
  const [polling, setPolling] = useState(false);
  const pollTimerRef = useRef(null);

  const loadData = useCallback(async () => {
    try {
      const qs = search ? `?search=${encodeURIComponent(search)}` : '';
      const [rRes, sRes, cdRes, tRes] = await Promise.all([
        apiRequest(`/api/receipts${qs}`),
        apiRequest('/api/receipts/students'),
        apiRequest('/api/ssi/credential-definitions'),
        apiRequest('/api/templates/receipts'),
      ]);
      setReceipts(rRes.data.items || []);
      setStudents(sRes.data.items || []);
      const cds = cdRes?.data?.items || [];
      setCredDefs(cds);
      setTemplates(tRes?.data?.items || []);
      if (!form.credDefId && cdRes.defaultCredDefId) {
        setForm((f) => ({ ...f, credDefId: cdRes.defaultCredDefId }));
      }
    } catch (e) {
      setErr(e);
    }
  }, [search, form.credDefId]);

  useEffect(() => { loadData(); }, [loadData]);
  useEffect(() => () => clearInterval(pollTimerRef.current), []);

  const checkOfferStatus = async (exchangeId) => {
    if (!exchangeId) return;
    setPolling(true);
    try {
      const res = await apiRequest(`/api/receipts/offer-status?credentialExchangeId=${encodeURIComponent(exchangeId)}`);
      const st = res?.data?.state;
      setModal((m) => (m ? { ...m, status: st } : m));
      if (st === 'done' || st === 'abandoned') {
        clearInterval(pollTimerRef.current);
        loadData();
      }
    } catch (e) {
      setErr(e);
      clearInterval(pollTimerRef.current);
    } finally {
      setPolling(false);
    }
  };

  const startPollingOffer = (exchangeId) => {
    clearInterval(pollTimerRef.current);
    if (!exchangeId) return;
    pollTimerRef.current = setInterval(() => checkOfferStatus(exchangeId), 3500);
  };

  const handleIssue = async (e) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const res = await apiRequest('/api/receipts/issue', {
        method: 'POST',
        body: form,
      });
      const r = res.data.receipt;
      const ssi = res.data.ssi;
      setMsg(
        ssi?.issued
          ? `Fee receipt ${r.receipt_id} issued AND eidStack OOB wallet offer created!`
          : `Fee receipt ${r.receipt_id} generated locally. ${ssi?.message || ''}`
      );
      setModal({
        title: ssi?.issued ? `Wallet Offer QR — ${r.receipt_id}` : `Verification QR — ${r.receipt_id}`,
        subtitle: `${r.student_name} (${r.roll_number}) • ${r.fee_type}`,
        qrDataUrl: res.data.walletQr || res.data.verifyQr,
        linkUrl: r.short_url || r.verify_url,
        status: r.ssi_status,
        exchangeId: r.credential_exchange_id,
      });
      if (r.credential_exchange_id) startPollingOffer(r.credential_exchange_id);
      setForm((f) => ({ ...f, paymentRef: '' }));
      loadData();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };

  const openReceiptQr = async (receiptId, mode = 'wallet') => {
    try {
      const res = await apiRequest(`/api/receipts/${encodeURIComponent(receiptId)}`);
      const { receipt: r, verifyQr, walletQr } = res.data;
      const isWallet = mode === 'wallet' && r.short_url;
      setModal({
        title: isWallet ? `Wallet Offer QR — ${r.receipt_id}` : `Verification QR — ${r.receipt_id}`,
        subtitle: `${r.student_name} (${r.roll_number}) • INR ${Number(r.amount_paid).toFixed(2)}`,
        qrDataUrl: isWallet ? walletQr : verifyQr,
        linkUrl: isWallet ? r.short_url : r.verify_url,
        status: isWallet ? r.ssi_status : r.status,
        exchangeId: isWallet ? r.credential_exchange_id : null,
      });
      if (isWallet && r.credential_exchange_id && r.ssi_status !== 'done' && r.ssi_status !== 'abandoned') {
        startPollingOffer(r.credential_exchange_id);
      }
    } catch (e) {
      setErr(e);
    }
  };

  const sendSsiOffer = async (receiptId) => {
    setErr(null);
    setMsg(null);
    try {
      const res = await apiRequest(`/api/receipts/${encodeURIComponent(receiptId)}/send-offer`, {
        method: 'POST',
        body: { credDefId: form.credDefId || undefined, schemaId: form.schemaId || undefined },
      });
      if (res.data.issued) {
        setMsg(`OOB offer created for ${receiptId}!`);
        loadData();
        openReceiptQr(receiptId, 'wallet');
      } else {
        setErr({ message: res.data.message, code: res.data.reason });
      }
    } catch (e) {
      setErr(e);
    }
  };

  const revokeReceipt = async (receiptId) => {
    if (!window.confirm(`Revoke fee receipt ${receiptId}? Verifiers will immediately reject it.`)) return;
    try {
      await apiRequest(`/api/receipts/${encodeURIComponent(receiptId)}/revoke`, { method: 'POST', body: { reason: 'Revoked by issuer' } });
      setMsg(`Receipt ${receiptId} revoked.`);
      loadData();
    } catch (e) {
      setErr(e);
    }
  };

  return (
    <Layout title="Issue Single Fee Receipt (Step 3)">
      <div className="page-header">
        <div>
          <h1>Issue Fee Receipt &amp; OOB Offer</h1>
          <p className="page-subtitle">Generate tamper-evident fee receipts with unique IDs, duplicate payment protection, QR codes, and eidStack wallet offers.</p>
        </div>
      </div>

      {err && <Alert type="error" title={err.code || 'Error'} hint={err.hint} onClose={() => setErr(null)}>{err.message}</Alert>}
      {msg && <Alert type="success" onClose={() => setMsg(null)}>{msg}</Alert>}

      <div className="card">
        <div className="card-header"><h3>Issue New Fee Receipt</h3></div>
        <form onSubmit={handleIssue} className="form-grid">
          <div className="field">
            <label>Select Student</label>
            <select required value={form.studentId} onChange={(e) => setForm({ ...form, studentId: e.target.value })}>
              <option value="">-- Choose student --</option>
              {students.map((s) => (
                <option key={s.id} value={s.id}>{s.full_name} ({s.roll_number || s.email})</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>Fee Type</label>
            <input required value={form.feeType} onChange={(e) => setForm({ ...form, feeType: e.target.value })} />
          </div>
          <div className="field">
            <label>Amount (INR)</label>
            <input type="number" step="0.01" min="1" required value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
          </div>
          <div className="field">
            <label>Academic Year</label>
            <input required value={form.academicYear} onChange={(e) => setForm({ ...form, academicYear: e.target.value })} />
          </div>
          <div className="field">
            <label>Payment Method</label>
            <select value={form.paymentMethod} onChange={(e) => setForm({ ...form, paymentMethod: e.target.value })}>
              <option value="UPI">UPI</option>
              <option value="CARD">CARD</option>
              <option value="NET_BANKING">NET_BANKING</option>
              <option value="CHALLAN">CHALLAN</option>
              <option value="CASH">CASH</option>
            </select>
          </div>
          <div className="field">
            <label>Payment Reference (blank = auto-generate, prevents duplicates)</label>
            <input value={form.paymentRef} onChange={(e) => setForm({ ...form, paymentRef: e.target.value })} placeholder="Auto-generated if empty" />
          </div>
          <div className="field">
            <label>Credential Definition (for SSI OOB offer)</label>
            <select
              value={form.credDefId}
              onChange={(e) => {
                const val = e.target.value;
                const match = credDefs.find((c) => (c.credDefId || c.cred_def_id) === val);
                setForm({ ...form, credDefId: val, schemaId: match?.schemaId || match?.schema_id || '' });
              }}
            >
              <option value="">-- Use system default --</option>
              {credDefs.map((cd) => {
                const id = cd.credDefId || cd.cred_def_id;
                return <option key={id} value={id}>{cd.schema?.name || cd.schema_name || 'CredDef'} ({cd.tag})</option>;
              })}
            </select>
          </div>
          <div className="field">
            <label>Receipt HTML Template</label>
            <select value={form.templateId} onChange={(e) => setForm({ ...form, templateId: e.target.value })}>
              <option value="">-- Default template --</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>{t.template_name} (v{t.template_version})</option>
              ))}
            </select>
          </div>
          <div className="field full">
            <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <input type="checkbox" style={{ width: 'auto' }} checked={form.issueSsiOffer} onChange={(e) => setForm({ ...form, issueSsiOffer: e.target.checked })} />
              Also send eidStack OOB credential offer (POST /issuance/oob-offer, category: education)
            </label>
          </div>
          <div className="full">
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? 'Issuing receipt…' : 'Confirm Payment & Issue Receipt'}
            </button>
          </div>
        </form>
      </div>

      <div className="card mt-4">
        <div className="card-header">
          <h3>Issued Fee Receipts ({receipts.length})</h3>
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search ID, student, roll, ref…" style={{ padding: '6px 10px', borderRadius: 6, border: '1px solid #cbd5e1' }} />
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr><th>Receipt ID</th><th>Student</th><th>Roll No</th><th>Fee Type</th><th>Amount</th><th>Status</th><th>SSI Offer</th><th>Actions</th></tr>
            </thead>
            <tbody>
              {receipts.length === 0 ? (
                <tr><td colSpan={8} className="empty-state">No receipts issued yet.</td></tr>
              ) : (
                receipts.map((r) => (
                  <tr key={r.receipt_id}>
                    <td className="mono"><strong>{r.receipt_id}</strong></td>
                    <td>{r.student_name}</td>
                    <td>{r.roll_number}</td>
                    <td>{r.fee_type}</td>
                    <td>INR {Number(r.amount_paid).toFixed(2)}</td>
                    <td><StatusBadge status={r.status} /></td>
                    <td><StatusBadge status={r.ssi_status} /></td>
                    <td>
                      <div className="btn-row">
                        <button type="button" className="btn btn-outline btn-sm" onClick={() => openReceiptQr(r.receipt_id, 'verify')}>Verify QR</button>
                        {r.short_url ? (
                          <button type="button" className="btn btn-primary btn-sm" onClick={() => openReceiptQr(r.receipt_id, 'wallet')}>Wallet QR</button>
                        ) : (
                          <button type="button" className="btn btn-outline btn-sm" onClick={() => sendSsiOffer(r.receipt_id)}>Send SSI</button>
                        )}
                        {r.status !== 'REVOKED' && (
                          <button type="button" className="btn btn-danger btn-sm" onClick={() => revokeReceipt(r.receipt_id)}>Revoke</button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {modal && (
        <QrModal
          {...modal}
          refreshing={polling}
          onRefreshStatus={modal.exchangeId ? () => checkOfferStatus(modal.exchangeId) : null}
          onClose={() => { clearInterval(pollTimerRef.current); setModal(null); }}
        />
      )}
    </Layout>
  );
}
