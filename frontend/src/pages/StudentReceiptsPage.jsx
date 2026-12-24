import React, { useEffect, useState, useCallback, useRef } from 'react';
import Layout from '../components/Layout';
import StatusBadge from '../components/StatusBadge';
import Alert from '../components/Alert';
import QrModal from '../components/QrModal';
import { apiRequest } from '../services/api';

export default function StudentReceiptsPage() {
  const [receipts, setReceipts] = useState([]);
  const [selectedDetail, setSelectedDetail] = useState(null);
  const [qrModal, setQrModal] = useState(null);
  const [polling, setPolling] = useState(false);
  const [err, setErr] = useState(null);
  const pollRef = useRef(null);

  const load = useCallback(async () => {
    try {
      const res = await apiRequest('/api/receipts');
      setReceipts(res.data.items || []);
    } catch (e) {
      setErr(e.message);
    }
  }, []);

  useEffect(() => {
    load();
    return () => clearInterval(pollRef.current);
  }, [load]);

  const viewReceipt = async (receiptId) => {
    try {
      const res = await apiRequest(`/api/receipts/${encodeURIComponent(receiptId)}`);
      setSelectedDetail(res.data);
    } catch (e) {
      setErr(e.message);
    }
  };

  const checkOffer = async (exchangeId) => {
    setPolling(true);
    try {
      const res = await apiRequest(`/api/receipts/offer-status?credentialExchangeId=${encodeURIComponent(exchangeId)}`);
      const st = res?.data?.state;
      setQrModal((m) => (m ? { ...m, status: st } : m));
      if (st === 'done' || st === 'abandoned') {
        clearInterval(pollRef.current);
        load();
      }
    } catch (e) {
      setErr(e.message);
      clearInterval(pollRef.current);
    } finally {
      setPolling(false);
    }
  };

  const openQr = async (receiptId, mode) => {
    try {
      const res = await apiRequest(`/api/receipts/${encodeURIComponent(receiptId)}`);
      const { receipt: r, verifyQr, walletQr } = res.data;
      const isWallet = mode === 'wallet' && r.short_url;
      setQrModal({
        title: isWallet ? `Add to Wallet — ${r.receipt_id}` : `Share Verification QR — ${r.receipt_id}`,
        subtitle: `${r.fee_type} • INR ${Number(r.amount_paid).toFixed(2)}`,
        qrDataUrl: isWallet ? walletQr : verifyQr,
        linkUrl: isWallet ? r.short_url : r.verify_url,
        status: isWallet ? r.ssi_status : r.status,
        exchangeId: isWallet ? r.credential_exchange_id : null,
      });
      if (isWallet && r.credential_exchange_id && r.ssi_status !== 'done' && r.ssi_status !== 'abandoned') {
        clearInterval(pollRef.current);
        pollRef.current = setInterval(() => checkOffer(r.credential_exchange_id), 3500);
      }
    } catch (e) {
      setErr(e.message);
    }
  };

  const printHtmlReceipt = (html) => {
    const win = window.open('', '_blank', 'width=820,height=680');
    if (!win) return;
    win.document.open();
    win.document.write(html);
    win.document.close();
    win.focus();
    setTimeout(() => win.print(), 300);
  };

  return (
    <Layout title="My Fee Receipts">
      <div className="page-header">
        <div>
          <h1>My Digital Fee Receipts</h1>
          <p className="page-subtitle">View formatted receipts, accept SSI wallet offers, or share your QR verification link.</p>
        </div>
        <button type="button" className="btn btn-outline btn-sm" onClick={load}>↻ Refresh</button>
      </div>

      {err && <Alert type="error" onClose={() => setErr(null)}>{err}</Alert>}

      <div className="card">
        <div className="table-wrap">
          <table className="data-table">
            <thead><tr><th>Receipt ID</th><th>Fee Type</th><th>Academic Year</th><th>Amount</th><th>Status</th><th>Wallet</th><th>Actions</th></tr></thead>
            <tbody>
              {receipts.length === 0 ? (
                <tr><td colSpan={7} className="empty-state">No fee receipts found yet.</td></tr>
              ) : (
                receipts.map((r) => (
                  <tr key={r.receipt_id}>
                    <td className="mono"><strong>{r.receipt_id}</strong></td>
                    <td>{r.fee_type}</td>
                    <td>{r.academic_year}</td>
                    <td>{r.currency} {Number(r.amount_paid).toFixed(2)}</td>
                    <td><StatusBadge status={r.status} /></td>
                    <td><StatusBadge status={r.ssi_status} /></td>
                    <td>
                      <div className="btn-row">
                        <button type="button" className="btn btn-outline btn-sm" onClick={() => viewReceipt(r.receipt_id)}>View Receipt</button>
                        <button type="button" className="btn btn-outline btn-sm" onClick={() => openQr(r.receipt_id, 'verify')}>Verify QR</button>
                        {r.short_url && (
                          <button type="button" className="btn btn-primary btn-sm" onClick={() => openQr(r.receipt_id, 'wallet')}>Wallet QR</button>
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

      {selectedDetail && (
        <div className="modal-backdrop" onClick={() => setSelectedDetail(null)}>
          <div className="modal wide" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <div>
                <h3>Digital Fee Receipt — {selectedDetail.receipt.receipt_id}</h3>
                <div className="text-muted" style={{ fontSize: 12 }}>SHA-256: <span className="mono">{selectedDetail.receipt.integrity_hash}</span></div>
              </div>
              <div className="btn-row">
                {selectedDetail.renderedHtml && (
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => printHtmlReceipt(selectedDetail.renderedHtml)}>
                    Print / Save PDF
                  </button>
                )}
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSelectedDetail(null)}>✕ Close</button>
              </div>
            </div>
            {selectedDetail.renderedHtml ? (
              <iframe title="Formatted Receipt" className="iframe-preview" sandbox="allow-same-origin" srcDoc={selectedDetail.renderedHtml} />
            ) : (
              <Alert type="info">No HTML template attached to this receipt.</Alert>
            )}
          </div>
        </div>
      )}

      {qrModal && (
        <QrModal
          {...qrModal}
          refreshing={polling}
          onRefreshStatus={qrModal.exchangeId ? () => checkOffer(qrModal.exchangeId) : null}
          onClose={() => { clearInterval(pollRef.current); setQrModal(null); }}
        />
      )}
    </Layout>
  );
}
