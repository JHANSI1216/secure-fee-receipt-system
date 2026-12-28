import React, { useEffect, useState, useCallback } from 'react';
import Layout from '../components/Layout';
import Alert from '../components/Alert';
import { apiRequest } from '../services/api';

const STARTER_HTML = `<!DOCTYPE html>
<html><body style="font-family:Segoe UI,Arial;padding:20px;background:#f8fafc;">
  <div style="max-width:640px;margin:0 auto;background:#fff;border:2px solid #1d4ed8;border-radius:10px;padding:24px;">
    <h2 style="margin:0;color:#1e3a8a;">Fee Receipt — {{receiptId}}</h2>
    <p style="color:#475569;margin:4px 0 16px;">Student: <strong>{{studentName}}</strong> ({{rollNumber}})</p>
    <p>Department: {{department}} | Academic Year: {{academicYear}}</p>
    <p>Fee Type: <strong>{{feeType}}</strong> | Amount: <strong>INR {{amountPaid}}</strong></p>
    <p>Payment Date: {{paymentDate}} | Ref: {{paymentRef}}</p>
  </div>
</body></html>`;

export default function IssuerTemplatesPage() {
  const [templates, setTemplates] = useState([]);
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState({
    templateName: '',
    templateVersion: '1.0',
    templateContent: STARTER_HTML,
    isDefault: false,
  });
  const [previewHtml, setPreviewHtml] = useState('');
  const [err, setErr] = useState(null);
  const [msg, setMsg] = useState(null);

  const loadAll = useCallback(async () => {
    try {
      const res = await apiRequest('/api/templates/receipts');
      setTemplates(res?.data?.items || []);
    } catch (e) {
      setErr(e);
    }
  }, []);

  useEffect(() => { loadAll(); }, [loadAll]);

  useEffect(() => {
    const t = setTimeout(async () => {
      try {
        const res = await apiRequest('/api/templates/receipts/preview', {
          method: 'POST',
          body: { templateContent: form.templateContent },
        });
        setPreviewHtml(res.data.html);
      } catch {
        // ignore
      }
    }, 250);
    return () => clearTimeout(t);
  }, [form.templateContent]);

  const handleSave = async (e) => {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    try {
      if (editingId) {
        await apiRequest(`/api/templates/receipts/${editingId}`, { method: 'PUT', body: form });
        setMsg('Template updated.');
      } else {
        await apiRequest('/api/templates/receipts', { method: 'POST', body: form });
        setMsg('Receipt template created.');
      }
      setEditingId(null);
      setForm({ templateName: '', templateVersion: '1.0', templateContent: STARTER_HTML, isDefault: false });
      loadAll();
    } catch (e) {
      setErr(e);
    }
  };

  const startEdit = (t) => {
    setEditingId(t.id);
    setForm({
      templateName: t.template_name,
      templateVersion: t.template_version,
      templateContent: t.template_content,
      isDefault: t.is_default,
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const deleteTemplate = async (id) => {
    if (!window.confirm('Delete this receipt template?')) return;
    try {
      await apiRequest(`/api/templates/receipts/${id}`, { method: 'DELETE' });
      setMsg('Template deleted.');
      loadAll();
    } catch (e) {
      setErr(e);
    }
  };

  return (
    <Layout title="Receipt Templates">
      <div className="page-header">
        <div>
          <h1>Fee Receipt Templates</h1>
          <p className="page-subtitle">Create, edit, and preview reusable HTML fee receipt layouts with live placeholder rendering.</p>
        </div>
      </div>

      {err && <Alert type="error" onClose={() => setErr(null)}>{err.message}</Alert>}
      {msg && <Alert type="success" onClose={() => setMsg(null)}>{msg}</Alert>}

      <div className="grid-2">
        <div className="card">
          <div className="card-header">
            <h3>{editingId ? `Edit Template #${editingId}` : 'Create Receipt Template'}</h3>
            <div className="btn-row">
              <label className="btn btn-outline btn-sm" style={{ cursor: 'pointer' }}>
                Upload .html File
                <input
                  type="file"
                  accept=".html,.htm"
                  hidden
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (!file) return;
                    if (file.size > 50 * 1024) {
                      setErr(new Error('HTML file must be 50 KB or smaller.'));
                      return;
                    }
                    const text = await file.text();
                    setForm((f) => ({
                      ...f,
                      templateName: f.templateName || file.name.replace(/\.(html?|txt)$/i, ''),
                      templateContent: text,
                    }));
                    setMsg(`Loaded "${file.name}" into the editor. Click Save Template to store it.`);
                  }}
                />
              </label>
              {editingId && <button type="button" className="btn btn-outline btn-sm" onClick={() => setEditingId(null)}>New Template</button>}
            </div>
          </div>
          <form onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="form-grid">
              <div className="field"><label>Template Name</label><input required value={form.templateName} onChange={(e) => setForm({ ...form, templateName: e.target.value })} placeholder="Semester Fee Receipt" /></div>
              <div className="field"><label>Version</label><input value={form.templateVersion} onChange={(e) => setForm({ ...form, templateVersion: e.target.value })} /></div>
            </div>
            <div className="field">
              <label>HTML Template (use <code>{'{{receiptId}}'}</code>, <code>{'{{studentName}}'}</code>, <code>{'{{rollNumber}}'}</code>, <code>{'{{feeType}}'}</code>, <code>{'{{amountPaid}}'}</code>)</label>
              <textarea rows={11} required value={form.templateContent} onChange={(e) => setForm({ ...form, templateContent: e.target.value })} />
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
              <input type="checkbox" checked={form.isDefault} onChange={(e) => setForm({ ...form, isDefault: e.target.checked })} />
              Set as default receipt layout
            </label>
            <button type="submit" className="btn btn-primary">{editingId ? 'Update Template' : 'Save Template'}</button>
          </form>
        </div>

        <div className="card">
          <div className="card-header"><h3>Live Preview</h3></div>
          <iframe title="Receipt Preview" className="iframe-preview" sandbox="allow-same-origin" srcDoc={previewHtml} />
        </div>
      </div>

      <div className="card mt-4">
        <div className="card-header"><h3>Saved Templates ({templates.length})</h3></div>
        <div className="table-wrap">
          <table className="data-table">
            <thead><tr><th>Name</th><th>Version</th><th>Default</th><th>Actions</th></tr></thead>
            <tbody>
              {templates.map((t) => (
                <tr key={t.id}>
                  <td><strong>{t.template_name}</strong></td>
                  <td>v{t.template_version}</td>
                  <td>{t.is_default ? <span className="badge badge-success">Default</span> : '—'}</td>
                  <td>
                    <div className="btn-row">
                      <button type="button" className="btn btn-outline btn-sm" onClick={() => startEdit(t)}>Edit</button>
                      <button type="button" className="btn btn-danger btn-sm" onClick={() => deleteTemplate(t.id)}>Delete</button>
                    </div>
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
