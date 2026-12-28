import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import Layout from '../components/Layout';
import Alert from '../components/Alert';
import QrModal from '../components/QrModal';
import { apiRequest } from '../services/api';
import { useAuth } from '../context/AuthContext';

export default function StudentPayPage() {
  const { user } = useAuth();
  const [catalog, setCatalog] = useState([]);
  const [selectedFeeId, setSelectedFeeId] = useState(null);
  const [semester, setSemester] = useState('Sem VI');

  // Payment Gateway Checkout Modal state
  const [gatewayOpen, setGatewayOpen] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState('UPI');
  const [upiId, setUpiId] = useState('student@oksbi');
  const [cardNumber, setCardNumber] = useState('');
  const [cardExpiry, setCardExpiry] = useState('');
  const [cardCvv, setCardCvv] = useState('');
  const [cardName, setCardName] = useState('');
  const [bankName, setBankName] = useState('State Bank of India');
  const [gatewayStage, setGatewayStage] = useState('form'); // form | processing

  const [err, setErr] = useState(null);
  const [gatewayErr, setGatewayErr] = useState(null);
  const [result, setResult] = useState(null);

  useEffect(() => {
    apiRequest('/api/payments/catalog')
      .then((res) => {
        const items = res.data.items || [];
        setCatalog(items);
        if (items.length > 0) setSelectedFeeId(items[0].id);
      })
      .catch((e) => setErr(e.message));
  }, []);

  const selectedFee = catalog.find((f) => f.id === selectedFeeId);

  const openGateway = (e) => {
    e.preventDefault();
    if (!selectedFee) return;
    setErr(null);
    setGatewayErr(null);
    setGatewayStage('form');
    setGatewayOpen(true);
  };

  const handleGatewayPay = async (e) => {
    e.preventDefault();
    setGatewayErr(null);

    if (paymentMethod === 'UPI' && !/^[\w.-]+@[\w.-]+$/.test(upiId.trim())) {
      setGatewayErr('Enter a valid UPI ID (e.g. name@oksbi).');
      return;
    }
    if (paymentMethod === 'CARD') {
      const digits = cardNumber.replace(/\s+/g, '');
      if (digits.length < 12 || !/^\d{2}\/\d{2}$/.test(cardExpiry.trim()) || !/^\d{3,4}$/.test(cardCvv.trim())) {
        setGatewayErr('Enter valid card number (12-16 digits), expiry (MM/YY), and CVV.');
        return;
      }
    }

    setGatewayStage('processing');
    try {
      await new Promise((r) => setTimeout(r, 900));
      const idempotencyKey = `web-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      const res = await apiRequest('/api/payments/pay', {
        method: 'POST',
        body: {
          feeCatalogId: selectedFeeId,
          paymentMethod,
          semester,
          idempotencyKey,
        },
      });
      setGatewayOpen(false);
      setResult(res.data);
    } catch (e) {
      setGatewayStage('form');
      setGatewayErr(e.message);
    }
  };

  return (
    <Layout title="Pay College Fee Online">
      <div className="page-header">
        <div>
          <h1>Online Fee Payment</h1>
          <p className="page-subtitle">Select your fee item and pay through the secure FeeGateway checkout to auto-generate your digital receipt &amp; SSI credential.</p>
        </div>
      </div>

      {err && <Alert type="error" onClose={() => setErr(null)}>{err}</Alert>}

      <form onSubmit={openGateway}>
        <div className="card">
          <div className="card-header"><h3>1. Select Fee Category</h3></div>
          <div className="fee-grid">
            {catalog.map((fee) => (
              <div
                key={fee.id}
                className={`fee-card${selectedFeeId === fee.id ? ' selected' : ''}`}
                onClick={() => setSelectedFeeId(fee.id)}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                  <strong>{fee.name}</strong>
                  <span className="badge badge-neutral">{fee.academic_year}</span>
                </div>
                <div className="text-muted" style={{ fontSize: 12.5, marginTop: 6 }}>{fee.description}</div>
                <div className="fee-price">₹{Number(fee.amount).toLocaleString('en-IN')}</div>
              </div>
            ))}
          </div>
        </div>

        <div className="card mt-4">
          <div className="card-header"><h3>2. Review &amp; Proceed to Payment Gateway</h3></div>
          <div className="form-grid">
            <div className="field">
              <label>Student</label>
              <input value={`${user?.full_name || ''} (${user?.roll_number || 'N/A'})`} disabled />
            </div>
            <div className="field">
              <label>Semester</label>
              <select value={semester} onChange={(e) => setSemester(e.target.value)}>
                <option>Sem I</option><option>Sem II</option><option>Sem III</option>
                <option>Sem IV</option><option>Sem V</option><option>Sem VI</option>
                <option>Sem VII</option><option>Sem VIII</option>
              </select>
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 18, paddingTop: 14, borderTop: '1px solid #e2e8f0', flexWrap: 'wrap', gap: 12 }}>
            <div>
              <div className="text-muted" style={{ fontSize: 12 }}>TOTAL PAYABLE</div>
              <div style={{ fontSize: 24, fontWeight: 800, color: '#0f172a' }}>
                ₹{selectedFee ? Number(selectedFee.amount).toLocaleString('en-IN') : '0'}
              </div>
            </div>
            <button type="submit" className="btn btn-primary" disabled={!selectedFee}>
              Proceed to Pay ₹{selectedFee ? Number(selectedFee.amount).toLocaleString('en-IN') : '0'} →
            </button>
          </div>
        </div>
      </form>

      {/* Interactive Payment Gateway Checkout Modal */}
      {gatewayOpen && selectedFee && (
        <div className="modal-backdrop" onClick={() => gatewayStage !== 'processing' && setGatewayOpen(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header" style={{ background: '#0f172a', color: '#fff', margin: '-22px -24px 16px', padding: '16px 24px', borderRadius: '14px 14px 0 0' }}>
              <div>
                <h3 style={{ color: '#fff' }}>CampusPay Secure Gateway</h3>
                <div style={{ fontSize: 12, color: '#94a3b8' }}>
                  {selectedFee.name} &bull; {semester} &bull; <strong>₹{Number(selectedFee.amount).toLocaleString('en-IN')}</strong>
                </div>
              </div>
              {gatewayStage !== 'processing' && (
                <button type="button" className="btn btn-ghost btn-sm" style={{ color: '#cbd5e1' }} onClick={() => setGatewayOpen(false)}>
                  ✕
                </button>
              )}
            </div>

            {gatewayErr && <Alert type="error" onClose={() => setGatewayErr(null)}>{gatewayErr}</Alert>}

            {gatewayStage === 'processing' ? (
              <div style={{ textAlign: 'center', padding: '32px 16px' }}>
                <div style={{ fontSize: 28, marginBottom: 10 }}>⏳</div>
                <h3>Authorizing Payment &amp; Issuing Receipt…</h3>
                <p className="text-muted">Confirming transaction, computing SHA-256 signature, and issuing eidStack SSI credential offer.</p>
              </div>
            ) : (
              <form onSubmit={handleGatewayPay}>
                <div className="tabs">
                  <button type="button" className={`tab-btn${paymentMethod === 'UPI' ? ' active' : ''}`} onClick={() => setPaymentMethod('UPI')}>
                    UPI
                  </button>
                  <button type="button" className={`tab-btn${paymentMethod === 'CARD' ? ' active' : ''}`} onClick={() => setPaymentMethod('CARD')}>
                    Debit / Credit Card
                  </button>
                  <button type="button" className={`tab-btn${paymentMethod === 'NET_BANKING' ? ' active' : ''}`} onClick={() => setPaymentMethod('NET_BANKING')}>
                    Net Banking
                  </button>
                </div>

                {paymentMethod === 'UPI' && (
                  <div className="field">
                    <label>Enter UPI ID (GPay / PhonePe / Paytm)</label>
                    <input required value={upiId} onChange={(e) => setUpiId(e.target.value)} placeholder="yourname@oksbi" />
                    <div className="field-hint">Instant verification — receipt is generated immediately upon approval.</div>
                  </div>
                )}

                {paymentMethod === 'CARD' && (
                  <div className="form-grid">
                    <div className="field full">
                      <label>Cardholder Name</label>
                      <input required value={cardName} onChange={(e) => setCardName(e.target.value)} placeholder={user?.full_name || 'Name on card'} />
                    </div>
                    <div className="field full">
                      <label>Card Number</label>
                      <input required maxLength={19} value={cardNumber} onChange={(e) => setCardNumber(e.target.value)} placeholder="4111 1111 1111 1111" />
                    </div>
                    <div className="field">
                      <label>Expiry (MM/YY)</label>
                      <input required maxLength={5} value={cardExpiry} onChange={(e) => setCardExpiry(e.target.value)} placeholder="12/28" />
                    </div>
                    <div className="field">
                      <label>CVV</label>
                      <input type="password" required maxLength={4} value={cardCvv} onChange={(e) => setCardCvv(e.target.value)} placeholder="123" />
                    </div>
                  </div>
                )}

                {paymentMethod === 'NET_BANKING' && (
                  <div className="field">
                    <label>Select Bank</label>
                    <select value={bankName} onChange={(e) => setBankName(e.target.value)}>
                      <option>State Bank of India</option>
                      <option>HDFC Bank</option>
                      <option>ICICI Bank</option>
                      <option>Axis Bank</option>
                      <option>Union Bank of India</option>
                    </select>
                  </div>
                )}

                <div className="btn-row mt-4" style={{ justifyContent: 'space-between' }}>
                  <button type="button" className="btn btn-outline" onClick={() => setGatewayOpen(false)}>Cancel</button>
                  <button type="submit" className="btn btn-success">
                    Pay ₹{Number(selectedFee.amount).toLocaleString('en-IN')} Now
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {result?.receipt && (
        <QrModal
          title={`Receipt Issued — ${result.receipt.receipt_id}`}
          subtitle={`${result.receipt.fee_type} • INR ${Number(result.receipt.amount_paid).toFixed(2)} • Txn: ${result.payment?.gateway_txn_id || ''}`}
          qrDataUrl={result.walletQr || result.verifyQr}
          linkUrl={result.receipt.short_url || result.receipt.verify_url}
          status={result.receipt.ssi_status}
          extra={
            <div style={{ textAlign: 'center' }}>
              <Alert type={result.ssi?.issued ? 'success' : 'info'}>
                {result.ssi?.issued
                  ? 'Payment confirmed! Scan this QR code with your eidStack Wallet APK to accept your digital fee receipt credential.'
                  : result.ssi?.message || 'Payment confirmed and receipt generated with SHA-256 + HMAC integrity signature.'}
              </Alert>
              <Link to="/student/receipts" className="btn btn-primary btn-sm">Go to My Fee Receipts →</Link>
            </div>
          }
          onClose={() => setResult(null)}
        />
      )}
    </Layout>
  );
}
