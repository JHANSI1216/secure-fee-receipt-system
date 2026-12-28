import React, { useEffect, useState, useCallback } from 'react';
import { Link } from 'react-router-dom';
import Layout from '../components/Layout';
import StatusBadge from '../components/StatusBadge';
import Alert from '../components/Alert';
import QrModal from '../components/QrModal';
import { apiRequest } from '../services/api';

export default function StudentReceiptsPage() {
  const [receipts, setReceipts] = useState([]);
  const [qrModal, setQrModal] = useState(null);
  const [err, setErr] = useState(null);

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
  }, [load]);

  const openQr = async (receiptId, mode = 'verify') => {
    try {
      const res = await apiRequest(`/api/receipts/${encodeURIComponent(receiptId)}`);
      const { receipt: r, verifyQr, walletQr } = res.data;
      const isWallet = mode === 'wallet' && r.short_url;
      setQrModal({
        title: isWallet ? `Wallet QR — ${r.receipt_id}` : `Receipt QR — ${r.receipt_id}`,
        subtitle: `${r.fee_type} • INR ${Number(r.amount_paid).toFixed(2)}`,
        qrDataUrl: isWallet ? walletQr : verifyQr,
        status: r.status,
      });
    } catch (e) {
      setErr(e.message);
    }
  };

  return (
    <Layout title="Confirmed Payments & QR Codes">
      <div className="page-header">
        <div>
          <h1>Confirmed Payments &amp; QR Codes</h1>
          <p className="page-subtitle">View your confirmed fee payments and generated QR codes.</p>
        </div>
        <div className="btn-row">
          <Link to="/student/pay" className="btn btn-primary btn-sm">₹ Pay New Fee</Link>
          <button type="button" className="btn btn-outline btn-sm" onClick={load}>↻ Refresh</button>
        </div>
      </div>

      {err && <Alert type="error" onClose={() => setErr(null)}>{err}</Alert>}

      <div className="card">
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr><th>Receipt ID</th><th>Fee Type</th><th>Amount</th><th>Payment Status</th><th>QR Code</th></tr>
            </thead>
            <tbody>
              {receipts.length === 0 ? (
                <tr><td colSpan={5} className="empty-state">No confirmed payments yet. Go to Pay Fee &amp; Generate QR to pay.</td></tr>
              ) : (
                receipts.map((r) => (
                  <tr key={r.receipt_id}>
                    <td className="mono"><strong>{r.receipt_id}</strong></td>
                    <td>{r.fee_type}</td>
                    <td>{r.currency} {Number(r.amount_paid).toFixed(2)}</td>
                    <td><StatusBadge status="CONFIRMED" label="Payment Confirmed" /></td>
                    <td>
                      <div className="btn-row">
                        <button type="button" className="btn btn-primary btn-sm" onClick={() => openQr(r.receipt_id, 'verify')}>
                          Show Receipt QR
                        </button>
                        {r.short_url && (
                          <button type="button" className="btn btn-outline btn-sm" onClick={() => openQr(r.receipt_id, 'wallet')}>
                            Wallet QR
                          </button>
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

      {qrModal && (
        <QrModal
          {...qrModal}
          onClose={() => setQrModal(null)}
        />
      )}
    </Layout>
  );
}
