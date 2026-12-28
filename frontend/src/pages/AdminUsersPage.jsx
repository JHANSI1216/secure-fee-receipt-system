import React, { useEffect, useState, useCallback } from 'react';
import Layout from '../components/Layout';
import Alert from '../components/Alert';
import StatusBadge from '../components/StatusBadge';
import { apiRequest } from '../services/api';

export default function AdminUsersPage() {
  const [users, setUsers] = useState([]);
  const [roleFilter, setRoleFilter] = useState('');
  const [search, setSearch] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState({ fullName: '', email: '', password: '', role: 'issuer', rollNumber: '', department: '', phone: '' });
  const [msg, setMsg] = useState(null);
  const [err, setErr] = useState(null);

  const loadUsers = useCallback(async () => {
    try {
      const qs = new URLSearchParams();
      if (roleFilter) qs.set('role', roleFilter);
      if (search) qs.set('search', search);
      const res = await apiRequest(`/api/admin/users?${qs.toString()}`);
      setUsers(res.data.items);
    } catch (e) {
      setErr(e.message);
    }
  }, [roleFilter, search]);

  useEffect(() => { loadUsers(); }, [loadUsers]);

  const handleCreate = async (e) => {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    try {
      await apiRequest('/api/admin/users', { method: 'POST', body: form });
      setMsg(`User ${form.email} created successfully with role '${form.role}'.`);
      setForm({ fullName: '', email: '', password: '', role: 'issuer', rollNumber: '', department: '', phone: '' });
      setShowCreate(false);
      loadUsers();
    } catch (e) {
      setErr(e.message);
    }
  };

  const updateUser = async (id, patch) => {
    setErr(null);
    setMsg(null);
    try {
      await apiRequest(`/api/admin/users/${id}`, { method: 'PATCH', body: patch });
      setMsg('User updated.');
      loadUsers();
    } catch (e) {
      setErr(e.message);
    }
  };

  return (
    <Layout title="User & Role Management">
      <div className="page-header">
        <div>
          <h1>Users &amp; Role Assignment</h1>
          <p className="page-subtitle">Create Admin, Issuer, Verifier, and Student accounts or update access status.</p>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => setShowCreate((v) => !v)}>
          {showCreate ? 'Cancel' : '+ Create User'}
        </button>
      </div>

      {err && <Alert type="error" onClose={() => setErr(null)}>{err}</Alert>}
      {msg && <Alert type="success" onClose={() => setMsg(null)}>{msg}</Alert>}

      {showCreate && (
        <div className="card mb-4">
          <div className="card-header"><h3>Create New User Account</h3></div>
          <form onSubmit={handleCreate} className="form-grid">
            <div className="field"><label>Full Name</label><input required value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} /></div>
            <div className="field"><label>Email</label><input type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></div>
            <div className="field"><label>Password (optional for QR-only)</label><input type="password" minLength={6} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} placeholder="Min 6 chars" /></div>
            <div className="field">
              <label>Role</label>
              <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
                <option value="admin">admin</option>
                <option value="issuer">issuer</option>
                <option value="verifier">verifier</option>
                <option value="student">student</option>
              </select>
            </div>
            <div className="field"><label>Department</label><input value={form.department} onChange={(e) => setForm({ ...form, department: e.target.value })} /></div>
            <div className="field"><label>Roll Number (for students)</label><input value={form.rollNumber} onChange={(e) => setForm({ ...form, rollNumber: e.target.value })} /></div>
            <div className="field"><label>Phone (optional)</label><input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></div>
            <div className="full"><button type="submit" className="btn btn-primary">Create Account</button></div>
          </form>
        </div>
      )}

      <div className="card">
        <div className="card-header">
          <h3>Directory ({users.length})</h3>
          <div className="btn-row">
            <select value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)} style={{ padding: '6px 10px', borderRadius: 6, border: '1px solid #cbd5e1' }}>
              <option value="">All roles</option>
              <option value="admin">admin</option>
              <option value="issuer">issuer</option>
              <option value="verifier">verifier</option>
              <option value="student">student</option>
            </select>
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name/email/roll…" style={{ padding: '6px 10px', borderRadius: 6, border: '1px solid #cbd5e1' }} />
          </div>
        </div>

        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr><th>Name</th><th>Email</th><th>Roll No</th><th>Department</th><th>Role</th><th>Status</th><th>Actions</th></tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id}>
                  <td><strong>{u.full_name}</strong></td>
                  <td>{u.email}</td>
                  <td>{u.roll_number || '—'}</td>
                  <td>{u.department || '—'}</td>
                  <td>
                    <select
                      value={u.role}
                      onChange={(e) => updateUser(u.id, { role: e.target.value })}
                      style={{ padding: '4px 8px', borderRadius: 6, border: '1px solid #cbd5e1' }}
                    >
                      <option value="admin">admin</option>
                      <option value="issuer">issuer</option>
                      <option value="verifier">verifier</option>
                      <option value="student">student</option>
                    </select>
                  </td>
                  <td><StatusBadge status={u.is_active ? 'ACTIVE' : 'INACTIVE'} /></td>
                  <td>
                    <button
                      type="button"
                      className={`btn btn-sm ${u.is_active ? 'btn-outline' : 'btn-success'}`}
                      onClick={() => updateUser(u.id, { isActive: !u.is_active })}
                    >
                      {u.is_active ? 'Deactivate' : 'Activate'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </Layout>
  );
}
