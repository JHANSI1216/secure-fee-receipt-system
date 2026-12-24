import React, { useEffect, useState } from 'react';
import Layout from '../components/Layout';
import Alert from '../components/Alert';
import { apiRequest } from '../services/api';

export default function AdminPermissionsPage() {
  const [roles, setRoles] = useState([]);
  const [permissions, setPermissions] = useState([]);
  const [rolePerms, setRolePerms] = useState({});
  const [activeRole, setActiveRole] = useState('issuer');
  const [msg, setMsg] = useState(null);
  const [err, setErr] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    apiRequest('/api/admin/roles-permissions')
      .then((res) => {
        setRoles(res.data.roles);
        setPermissions(res.data.permissions);
        setRolePerms(res.data.rolePermissions);
      })
      .catch((e) => setErr(e.message));
  }, []);

  const currentList = rolePerms[activeRole] || [];

  const toggle = (code) => {
    const next = currentList.includes(code)
      ? currentList.filter((c) => c !== code)
      : [...currentList, code];
    setRolePerms({ ...rolePerms, [activeRole]: next });
  };

  const save = async () => {
    setSaving(true);
    setMsg(null);
    setErr(null);
    try {
      const res = await apiRequest(`/api/admin/roles/${activeRole}/permissions`, {
        method: 'PUT',
        body: { permissionCodes: currentList },
      });
      setRolePerms({ ...rolePerms, [activeRole]: res.data.permissionCodes });
      setMsg(res.message);
    } catch (e) {
      setErr(e.message);
    } finally {
      setSaving(false);
    }
  };

  const grouped = permissions.reduce((acc, p) => {
    acc[p.category] = acc[p.category] || [];
    acc[p.category].push(p);
    return acc;
  }, {});

  return (
    <Layout title="Role-Based Permissions (RBAC)">
      <div className="page-header">
        <div>
          <h1>Role Permission Matrix</h1>
          <p className="page-subtitle">Changes take effect immediately on the next API request (verified live against PostgreSQL).</p>
        </div>
        <button type="button" className="btn btn-primary" onClick={save} disabled={saving}>
          {saving ? 'Saving…' : `Save '${activeRole}' Permissions`}
        </button>
      </div>

      {err && <Alert type="error" onClose={() => setErr(null)}>{err}</Alert>}
      {msg && <Alert type="success" onClose={() => setMsg(null)}>{msg}</Alert>}

      <div className="tabs">
        {roles.map((r) => (
          <button
            key={r.name}
            type="button"
            className={`tab-btn${activeRole === r.name ? ' active' : ''}`}
            onClick={() => { setActiveRole(r.name); setMsg(null); }}
          >
            {r.display_name} ({(rolePerms[r.name] || []).length})
          </button>
        ))}
      </div>

      <div className="grid-2">
        {Object.entries(grouped).map(([category, items]) => (
          <div key={category} className="perm-group" style={{ background: '#fff' }}>
            <h4>{category}</h4>
            {items.map((p) => {
              const locked = activeRole === 'admin' && p.code.startsWith('admin:');
              return (
                <label key={p.code} className="perm-item" style={{ cursor: locked ? 'not-allowed' : 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={currentList.includes(p.code)}
                    disabled={locked}
                    onChange={() => toggle(p.code)}
                  />
                  <div>
                    <strong>{p.label}</strong> <span className="mono text-muted">({p.code})</span>
                    <div className="field-hint">{p.description}</div>
                  </div>
                </label>
              );
            })}
          </div>
        ))}
      </div>
    </Layout>
  );
}
