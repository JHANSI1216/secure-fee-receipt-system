import React from 'react';
import Layout from '../components/Layout';
import { useAuth } from '../context/AuthContext';

export default function ProfilePage() {
  const { user } = useAuth();

  return (
    <Layout title="Profile & Access Control">
      <div className="page-header">
        <div>
          <h1>Account Profile</h1>
          <p className="page-subtitle">Your assigned role and live PostgreSQL RBAC permissions.</p>
        </div>
      </div>

      <div className="grid-2">
        <div className="card">
          <div className="card-header">
            <h3>User Details</h3>
            <span className="badge badge-role">{user?.role}</span>
          </div>
          <div className="form-grid">
            <div><div className="text-muted" style={{ fontSize: 11.5 }}>FULL NAME</div><strong>{user?.full_name}</strong></div>
            <div><div className="text-muted" style={{ fontSize: 11.5 }}>EMAIL</div><strong>{user?.email}</strong></div>
            <div><div className="text-muted" style={{ fontSize: 11.5 }}>ROLE</div><strong>{user?.role_display_name || user?.role}</strong></div>
            <div><div className="text-muted" style={{ fontSize: 11.5 }}>DEPARTMENT</div><strong>{user?.department || '—'}</strong></div>
            <div><div className="text-muted" style={{ fontSize: 11.5 }}>ROLL NUMBER</div><strong>{user?.roll_number || '—'}</strong></div>
            <div><div className="text-muted" style={{ fontSize: 11.5 }}>PHONE</div><strong>{user?.phone || '—'}</strong></div>
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <h3>Active Permissions ({user?.permissions?.length || 0})</h3>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {(user?.permissions || []).map((p) => (
              <span key={p} className="badge badge-info mono">{p}</span>
            ))}
          </div>
        </div>
      </div>
    </Layout>
  );
}
