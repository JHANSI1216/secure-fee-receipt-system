import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import Layout from '../components/Layout';
import StatusBadge from '../components/StatusBadge';
import { apiRequest } from '../services/api';
import { useAuth } from '../context/AuthContext';

export default function StudentDashboard() {
  const { user } = useAuth();
  const [data, setData] = useState(null);

  useEffect(() => {
    apiRequest('/api/dashboard').then((res) => setData(res.data)).catch(() => {});
  }, []);

  return (
    <Layout title="Student Dashboard">
      <div className="page-header">
        <div>
          <h1>Welcome, {user?.full_name}</h1>
          <p className="page-subtitle">Roll No: <strong>{user?.roll_number || '—'}</strong> &bull; {user?.department || 'CSE (AIML)'}</p>
        </div>
        <div className="btn-row">
          <Link to="/student/pay" className="btn btn-primary btn-sm">₹ Pay Fee Online</Link>
          <Link to="/student/receipts" className="btn btn-outline btn-sm">My Receipts</Link>
        </div>
      </div>

      <div className="stats-grid">
        <div className="stat-card">
          <div className="stat-label">My Fee Receipts</div>
          <div className="stat-value">{data?.student?.total_receipts ?? '—'}</div>
          <div className="stat-hint">Tamper-evident digital receipts</div>
        </div>
        <div className="stat-card success">
          <div className="stat-label">Total Fees Paid</div>
          <div className="stat-value">₹{Number(data?.student?.total_paid || 0).toLocaleString('en-IN')}</div>
          <div className="stat-hint">Confirmed transactions</div>
        </div>
        <div className="stat-card warning">
          <div className="stat-label">Stored in Wallet</div>
          <div className="stat-value">{data?.student?.in_wallet ?? '—'}</div>
          <div className="stat-hint">{data?.student?.pending_wallet ?? 0} pending scan</div>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <h3>Recent Fee Receipts</h3>
          <Link to="/student/receipts" style={{ fontSize: 12.5 }}>View all receipts →</Link>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead><tr><th>Receipt ID</th><th>Fee Type</th><th>Academic Year</th><th>Amount</th><th>Status</th><th>Wallet State</th><th>Date</th></tr></thead>
            <tbody>
              {(data?.recentReceipts || []).length === 0 ? (
                <tr><td colSpan={7} className="empty-state">No receipts yet. Pay a fee to generate your first digital receipt!</td></tr>
              ) : (
                data.recentReceipts.map((r) => (
                  <tr key={r.receipt_id}>
                    <td className="mono"><strong>{r.receipt_id}</strong></td>
                    <td>{r.fee_type}</td>
                    <td>{r.academic_year}</td>
                    <td>{r.currency} {Number(r.amount_paid).toFixed(2)}</td>
                    <td><StatusBadge status={r.status} /></td>
                    <td><StatusBadge status={r.ssi_status} /></td>
                    <td className="text-muted">{String(r.payment_date).slice(0, 10)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </Layout>
  );
}
