import React, { useEffect, useState, useCallback } from 'react';
import Layout from '../components/Layout';
import Alert from '../components/Alert';
import QrModal from '../components/QrModal';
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
  const [tab, setTab] = useState('receipts'); // receipts | documents
  const [templates, setTemplates] = useState([]);
  const [documents, setDocuments] = useState([]);
  const [credDefs, setCredDefs] = useState([]);

  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState({
    templateName: '',
    templateVersion: '1.0',
    credentialType: 'standard',
    credDefId: '',
    schemaId: '',
    documentKey: '',
    templateContent: STARTER_HTML,
    isDefault: false,
    syncToEidstack: false,
  });
  const [previewHtml, setPreviewHtml] = useState('');
  const [docFile, setDocFile] = useState(null);

  const [err, setErr] = useState(null);
  const [msg, setMsg] = useState(null);
  const [qrModal, setQrModal] = useState(null);

  const loadAll = useCallback(async () => {
    try {
      const [tRes, dRes, cdRes] = await Promise.all([
        apiRequest('/api/templates/receipts'),
        apiRequest('/api/templates/documents'),
        apiRequest('/api/ssi/credential-definitions'),
      ]);
      setTemplates(tRes?.data?.items || []);
      setDocuments(dRes?.data?.documents || []);
      setCredDefs(cdRes?.data?.items || []);
    } catch (e) {
      setErr(e);
    }
  }, []);

  useEffect(() => { loadAll(); }, [loadAll]);

  const updatePreview = async (html) => {
    try {
      const res = await apiRequest('/api/templates/receipts/preview', {
        method: 'POST',
        body: { templateContent: html },
      });
      setPreviewHtml(res.data.html);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    const t = setTimeout(() => updatePreview(form.templateContent), 250);
    return () => clearTimeout(t);
  }, [form.templateContent]);

  const handleSaveTemplate = async (e) => {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    try {
      if (editingId) {
        await apiRequest(`/api/templates/receipts/${editingId}`, { method: 'PUT', body: form });
        setMsg('Template updated successfully.');
      } else {
        await apiRequest('/api/templates/receipts', { method: 'POST', body: form });
        setMsg('Receipt template created successfully.');
      }
      setEditingId(null);
      setForm({ ...form, templateName: '', templateVersion: '1.0', isDefault: false, syncToEidstack: false });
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
      credentialType: t.credential_type,
      credDefId: t.cred_def_id || '',
      schemaId: t.schema_id || '',
      documentKey: t.document_key || '',
      templateContent: t.template_content,
      isDefault: t.is_default,
      syncToEidstack: false,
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

  const issueFromEidstackTemplate = async (t) => {
    if (!t.eidstack_template_id) return;
    const studentName = window.prompt('Student Full Name:', 'Asha Patil');
    if (!studentName) return;
    const rollNumber = window.prompt('Roll Number:', '23B-CSM-099') || '23B-CSM-099';
    try {
      const res = await apiRequest(`/api/templates/predefined/${t.eidstack_template_id}/issue-oob`, {
        method: 'POST',
        body: {
          attributes: {
            studentName,
            rollNumber,
            receiptId: `RCPT-TPL-${Date.now().toString().slice(-5)}`,
            feeType: 'Tuition Fee',
            academicYear: '2026-27',
            amountPaid: '45000.00',
            paymentDate: new Date().toISOString().slice(0, 10),
            paymentRef: `PAY-TPL-${Date.now().toString().slice(-5)}`,
            department: 'CSE (AIML)',
            status: 'ISSUED',
          },
        },
      });
      setQrModal({
        title: `Issued from Template #${t.eidstack_template_id}`,
        subtitle: studentName,
        qrDataUrl: res.data.qrDataUrl,
        linkUrl: res.data.shortUrl,
        status: res.data.credentialExchange?.state,
      });
    } catch (e) {
      setErr(e);
    }
  };

  const handleUploadDocument = async (e) => {
    e.preventDefault();
    if (!docFile) return;
    setErr(null);
    setMsg(null);
    try {
      const fd = new FormData();
      fd.append('file', docFile);
      const res = await apiRequest('/api/templates/documents/upload', { method: 'POST', body: fd, isFormData: true });
      setMsg(`Uploaded document template! Key: ${res.data.key}`);
      setDocFile(null);
      loadAll();
    } catch (e) {
      setErr(e);
    }
  };

  const openDocDownload = async (key) => {
    try {
      const res = await apiRequest(`/api/templates/documents/download?key=${encodeURIComponent(key)}`);
      const url = res?.data?.url || res?.url || res?.publicViewUrl;
      if (url) window.open(url, '_blank', 'noreferrer');
    } catch (e) {
      setErr(e);
    }
  };

  const deleteDoc = async (key) => {
    if (!window.confirm('Delete this document template from eidStack?')) return;
    try {
      await apiRequest(`/api/templates/documents?key=${encodeURIComponent(key)}`, { method: 'DELETE' });
      setMsg('Document template deleted.');
      loadAll();
    } catch (e) {
      setErr(e);
    }
  };

  return (
    <Layout title="Receipt & Document Templates">
      <div className="page-header">
        <div>
          <h1>Fee Receipt Templates</h1>
          <p className="page-subtitle">Design reusable HTML receipt layouts (<code>/predefined-templates</code>) and upload PDF/image designs (<code>/template</code>).</p>
        </div>
      </div>

      {err && <Alert type="error" title={err.code || 'Template Error'} hint={err.hint} onClose={() => setErr(null)}>{err.message}</Alert>}
      {msg && <Alert type="success" onClose={() => setMsg(null)}>{msg}</Alert>}

      <div className="tabs">
        <button type="button" className={`tab-btn${tab === 'receipts' ? ' active' : ''}`} onClick={() => setTab('receipts')}>
          Credential / HTML Receipt Templates ({templates.length})
        </button>
        <button type="button" className={`tab-btn${tab === 'documents' ? ' active' : ''}`} onClick={() => setTab('documents')}>
          Document Templates ({documents.length})
        </button>
      </div>

      {tab === 'receipts' && (
        <>
          <div className="grid-2">
            <div className="card">
              <div className="card-header">
                <h3>{editingId ? `Edit Template #${editingId}` : 'Create Receipt Template'}</h3>
                {editingId && <button type="button" className="btn btn-outline btn-sm" onClick={() => setEditingId(null)}>New Template</button>}
              </div>
              <form onSubmit={handleSaveTemplate} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div className="form-grid">
                  <div className="field"><label>Template Name</label><input required value={form.templateName} onChange={(e) => setForm({ ...form, templateName: e.target.value })} placeholder="Semester Fee Receipt Card" /></div>
                  <div className="field"><label>Version</label><input value={form.templateVersion} onChange={(e) => setForm({ ...form, templateVersion: e.target.value })} /></div>
                  <div className="field">
                    <label>Credential Type</label>
                    <select value={form.credentialType} onChange={(e) => setForm({ ...form, credentialType: e.target.value })}>
                      <option value="standard">standard</option>
                      <option value="micro">micro (Skills tab)</option>
                    </select>
                  </div>
                  <div className="field">
                    <label>Linked CredDef (required to sync)</label>
                    <select value={form.credDefId} onChange={(e) => setForm({ ...form, credDefId: e.target.value })}>
                      <option value="">-- Optional --</option>
                      {credDefs.map((cd) => {
                        const id = cd.credDefId || cd.cred_def_id;
                        return <option key={id} value={id}>{cd.schema?.name || cd.schema_name || id}</option>;
                      })}
                    </select>
                  </div>
                  <div className="field full">
                    <label>Document Template Key (optional)</label>
                    <input value={form.documentKey} onChange={(e) => setForm({ ...form, documentKey: e.target.value })} placeholder="e-id-templates/tn-...-cert.pdf" />
                  </div>
                </div>

                <div className="field">
                  <label>HTML Template Content (max 50 KB — use <code>{'{{fieldName}}'}</code> placeholders)</label>
                  <textarea rows={11} required value={form.templateContent} onChange={(e) => setForm({ ...form, templateContent: e.target.value })} />
                </div>

                <div className="btn-row">
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
                    <input type="checkbox" checked={form.isDefault} onChange={(e) => setForm({ ...form, isDefault: e.target.checked })} />
                    Set as default receipt layout
                  </label>
                  {!editingId && (
                    <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
                      <input type="checkbox" checked={form.syncToEidstack} onChange={(e) => setForm({ ...form, syncToEidstack: e.target.checked })} />
                      Also save to eidStack <code>/predefined-templates</code>
                    </label>
                  )}
                </div>

                <button type="submit" className="btn btn-primary">{editingId ? 'Update Template' : 'Save Template'}</button>
              </form>
            </div>

            <div className="card">
              <div className="card-header"><h3>Live Sandboxed Preview</h3></div>
              <iframe title="Receipt Preview" className="iframe-preview" sandbox="allow-same-origin" srcDoc={previewHtml} />
            </div>
          </div>

          <div className="card mt-4">
            <div className="card-header"><h3>Saved Templates ({templates.length})</h3></div>
            <div className="table-wrap">
              <table className="data-table">
                <thead><tr><th>Name</th><th>Version</th><th>Type</th><th>eidStack ID</th><th>Default</th><th>Actions</th></tr></thead>
                <tbody>
                  {templates.map((t) => (
                    <tr key={t.id}>
                      <td><strong>{t.template_name}</strong></td>
                      <td>v{t.template_version}</td>
                      <td>{t.credential_type}</td>
                      <td className="mono">{t.eidstack_template_id || 'local'}</td>
                      <td>{t.is_default ? <span className="badge badge-success">Default</span> : '—'}</td>
                      <td>
                        <div className="btn-row">
                          <button type="button" className="btn btn-outline btn-sm" onClick={() => startEdit(t)}>Edit</button>
                          {t.eidstack_template_id && (
                            <button type="button" className="btn btn-primary btn-sm" onClick={() => issueFromEidstackTemplate(t)}>Issue OOB</button>
                          )}
                          <button type="button" className="btn btn-danger btn-sm" onClick={() => deleteTemplate(t.id)}>Delete</button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {tab === 'documents' && (
        <>
          <div className="card">
            <div className="card-header"><h3>Upload Document Template (POST /template/upload)</h3></div>
            <form onSubmit={handleUploadDocument} className="btn-row">
              <input type="file" accept=".pdf,.doc,.docx,.png,.jpg,.jpeg,.html,.htm" required onChange={(e) => setDocFile(e.target.files?.[0] || null)} />
              <button type="submit" className="btn btn-primary btn-sm">Upload (max 10 MB)</button>
            </form>
            <div className="field-hint mt-2">Returns a storage <code>key</code> starting with <code>e-id-templates/tn-...</code> to attach as <code>documentKey</code> when issuing credentials.</div>
          </div>

          <div className="card mt-4">
            <div className="card-header"><h3>Uploaded Documents ({documents.length})</h3></div>
            <div className="table-wrap">
              <table className="data-table">
                <thead><tr><th>Key</th><th>Type / Size</th><th>Actions</th></tr></thead>
                <tbody>
                  {documents.length === 0 ? (
                    <tr><td colSpan={3} className="empty-state">No document templates uploaded yet.</td></tr>
                  ) : (
                    documents.map((doc) => {
                      const key = doc.key || doc.doc_key;
                      return (
                        <tr key={key}>
                          <td className="mono">{key}</td>
                          <td>{doc.contentType || doc.content_type || '—'} ({doc.size || doc.size_bytes || 0} B)</td>
                          <td>
                            <div className="btn-row">
                              <button type="button" className="btn btn-outline btn-sm" onClick={() => openDocDownload(key)}>Download (15m)</button>
                              {doc.publicViewUrl && <a className="btn btn-outline btn-sm" href={doc.publicViewUrl} target="_blank" rel="noreferrer">Wallet View ↗</a>}
                              <button type="button" className="btn btn-danger btn-sm" onClick={() => deleteDoc(key)}>Delete</button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {qrModal && <QrModal {...qrModal} onClose={() => setQrModal(null)} />}
    </Layout>
  );
}
