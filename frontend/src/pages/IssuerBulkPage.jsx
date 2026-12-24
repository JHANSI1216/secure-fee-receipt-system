import React, { useEffect, useState, useRef, useCallback } from 'react';
import Layout from '../components/Layout';
import Alert from '../components/Alert';
import StatusBadge from '../components/StatusBadge';
import { apiRequest, downloadAuthenticatedFile, subscribeBulkProgress } from '../services/api';

export default function IssuerBulkPage() {
  const [credDefs, setCredDefs] = useState([]);
  const [jobs, setJobs] = useState([]);
  const [file, setFile] = useState(null);
  const [credDefId, setCredDefId] = useState('');
  const [flowType, setFlowType] = useState('OOB');
  const [documentKey, setDocumentKey] = useState('');

  const [activeJob, setActiveJob] = useState(null);
  const [jobDetails, setJobDetails] = useState(null);
  const [validationErrors, setValidationErrors] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [msg, setMsg] = useState(null);
  const sseAbortRef = useRef(null);

  const loadMeta = useCallback(async () => {
    try {
      const [cdRes, jRes] = await Promise.all([
        apiRequest('/api/ssi/credential-definitions'),
        apiRequest('/api/bulk/jobs'),
      ]);
      const cds = cdRes?.data?.items || [];
      setCredDefs(cds);
      setJobs(jRes?.data?.items || []);
      if (!credDefId && cdRes.defaultCredDefId) setCredDefId(cdRes.defaultCredDefId);
    } catch (e) {
      setErr(e);
    }
  }, [credDefId]);

  useEffect(() => { loadMeta(); }, [loadMeta]);
  useEffect(() => () => sseAbortRef.current?.abort(), []);

  const watchJobLive = (jobId) => {
    sseAbortRef.current?.abort();
    const controller = new AbortController();
    sseAbortRef.current = controller;

    subscribeBulkProgress(jobId, {
      signal: controller.signal,
      onUpdate: (evt) => {
        setActiveJob((prev) => ({ ...(prev || {}), ...evt }));
        if (['completed', 'failed', 'cancelled'].includes(evt.status)) {
          loadMeta();
          inspectDetails(jobId);
        }
      },
      onError: () => {
        // Fallback single poll
        pollJob(jobId);
      },
      onClose: () => {
        loadMeta();
      },
    });
  };

  const pollJob = async (jobId) => {
    try {
      const res = await apiRequest(`/api/bulk/jobs/${encodeURIComponent(jobId)}`);
      setActiveJob(res.data);
    } catch (e) {
      setErr(e);
    }
  };

  const inspectDetails = async (jobId) => {
    try {
      const res = await apiRequest(`/api/bulk/jobs/${encodeURIComponent(jobId)}/details`);
      setJobDetails(res.data);
      setActiveJob(res.data);
    } catch (e) {
      setErr(e);
    }
  };

  const handleUpload = async (e) => {
    e.preventDefault();
    if (!file || !credDefId) return;
    setBusy(true);
    setErr(null);
    setMsg(null);
    setValidationErrors(null);
    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('credDefId', credDefId);
      formData.append('flowType', flowType);
      if (documentKey.trim()) formData.append('documentKey', documentKey.trim());

      const res = await apiRequest('/api/bulk/upload', {
        method: 'POST',
        body: formData,
        isFormData: true,
      });
      const { jobId, totalRows } = res.data;
      setMsg(`Bulk issuance job ${jobId} created (${totalRows} rows). Streaming live progress…`);
      setActiveJob({ jobId, status: 'pending', totalRows, processedCount: 0, successCount: 0, failedCount: 0 });
      watchJobLive(jobId);
      loadMeta();
    } catch (e) {
      if (e.details?.errors) {
        setValidationErrors(e.details.errors);
      }
      setErr(e);
    } finally {
      setBusy(false);
    }
  };

  const handleRetry = async (jobId) => {
    try {
      await apiRequest(`/api/bulk/jobs/${encodeURIComponent(jobId)}/retry`, { method: 'POST' });
      setMsg(`Retrying failed rows for job ${jobId}…`);
      watchJobLive(jobId);
    } catch (e) {
      setErr(e);
    }
  };

  const handleCancel = async (jobId) => {
    try {
      await apiRequest(`/api/bulk/jobs/${encodeURIComponent(jobId)}`, { method: 'DELETE' });
      setMsg(`Cancelled job ${jobId}.`);
      sseAbortRef.current?.abort();
      loadMeta();
    } catch (e) {
      setErr(e);
    }
  };

  const pct = activeJob?.totalRows ? Math.round((Number(activeJob.processedCount || 0) / Number(activeJob.totalRows)) * 100) : 0;

  return (
    <Layout title="Bulk Credential Issuance (CSV / Excel)">
      <div className="page-header">
        <div>
          <h1>Bulk Fee Receipt Issuance</h1>
          <p className="page-subtitle">Upload .csv, .xlsx, or .xls (up to 3 MB, 2,000 rows). Uses server-side SSE proxy to keep your API key hidden.</p>
        </div>
        <button
          type="button"
          className="btn btn-outline btn-sm"
          onClick={() => downloadAuthenticatedFile(`/api/bulk/sample-csv?flowType=${flowType}`, `fee-receipts-sample-${flowType}.csv`)}
        >
          ↓ Download Sample CSV
        </button>
      </div>

      {err && <Alert type="error" title={err.code || 'Bulk Upload Error'} hint={err.hint} onClose={() => setErr(null)}>{err.message}</Alert>}
      {msg && <Alert type="success" onClose={() => setMsg(null)}>{msg}</Alert>}

      {validationErrors && (
        <div className="card mb-4">
          <div className="card-header"><h3>Row Validation Errors ({validationErrors.length}) — Nothing Was Issued</h3></div>
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Row #</th><th>Field</th><th>Problem</th></tr></thead>
              <tbody>
                {validationErrors.map((ve, i) => (
                  <tr key={i}>
                    <td><strong>{ve.rowNumber}</strong></td>
                    <td className="mono">{ve.field}</td>
                    <td>{ve.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="card">
        <div className="card-header"><h3>Upload Bulk File (POST /issuance/bulk/upload)</h3></div>
        <form onSubmit={handleUpload} className="form-grid">
          <div className="field">
            <label>CSV / Excel File (.csv, .xlsx, .xls — max 3 MB)</label>
            <input type="file" accept=".csv,.xlsx,.xls" required onChange={(e) => setFile(e.target.files?.[0] || null)} />
          </div>
          <div className="field">
            <label>Credential Definition ID (your own org)</label>
            <input required value={credDefId} onChange={(e) => setCredDefId(e.target.value)} list="bulk-creddefs" placeholder="did:indy:bcovrin:test:.../CLAIM_DEF/..." />
            <datalist id="bulk-creddefs">
              {credDefs.map((cd) => {
                const id = cd.credDefId || cd.cred_def_id;
                return <option key={id} value={id}>{cd.schema?.name || cd.schema_name}</option>;
              })}
            </datalist>
          </div>
          <div className="field">
            <label>Flow Type</label>
            <select value={flowType} onChange={(e) => setFlowType(e.target.value)}>
              <option value="OOB">OOB (requires email column; emails each student a link)</option>
              <option value="ConnectionId">ConnectionId (requires connectionId column)</option>
            </select>
          </div>
          <div className="field">
            <label>Document Template Key (optional)</label>
            <input value={documentKey} onChange={(e) => setDocumentKey(e.target.value)} placeholder="e-id-templates/tn-...-cert.pdf" />
          </div>
          <div className="full">
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? 'Validating & uploading…' : 'Upload & Start Bulk Issuance'}
            </button>
          </div>
        </form>
      </div>

      {activeJob && (
        <div className="card mt-4">
          <div className="card-header">
            <h3>Active Job: <span className="mono">{activeJob.jobId}</span></h3>
            <div className="btn-row">
              <StatusBadge status={activeJob.status} />
              <button type="button" className="btn btn-outline btn-sm" onClick={() => pollJob(activeJob.jobId)}>Poll</button>
              <button type="button" className="btn btn-outline btn-sm" onClick={() => inspectDetails(activeJob.jobId)}>Row Details</button>
              <button type="button" className="btn btn-outline btn-sm" onClick={() => downloadAuthenticatedFile(`/api/bulk/jobs/${encodeURIComponent(activeJob.jobId)}/export`, `bulk-results-${activeJob.jobId}.csv`)}>
                Export CSV
              </button>
              {Number(activeJob.failedCount || 0) > 0 && (
                <button type="button" className="btn btn-primary btn-sm" onClick={() => handleRetry(activeJob.jobId)}>Retry Failed</button>
              )}
              {['pending', 'processing'].includes(activeJob.status) && (
                <button type="button" className="btn btn-danger btn-sm" onClick={() => handleCancel(activeJob.jobId)}>Cancel</button>
              )}
            </div>
          </div>
          <div className="progress-track"><div className="progress-fill" style={{ width: `${pct}%` }} /></div>
          <div style={{ display: 'flex', gap: 18, marginTop: 10, fontSize: 13 }}>
            <span><strong>{pct}%</strong> ({activeJob.processedCount || 0}/{activeJob.totalRows || 0})</span>
            <span style={{ color: '#047857' }}>Success: <strong>{activeJob.successCount || 0}</strong></span>
            <span style={{ color: '#b91c1c' }}>Failed: <strong>{activeJob.failedCount || 0}</strong></span>
          </div>
        </div>
      )}

      {jobDetails?.items && (
        <div className="card mt-4">
          <div className="card-header"><h3>Row-by-Row Results ({jobDetails.items.length})</h3></div>
          <div className="table-wrap">
            <table className="data-table">
              <thead><tr><th>Row</th><th>Email</th><th>Status</th><th>Email Status</th><th>Short URL</th><th>Error</th></tr></thead>
              <tbody>
                {jobDetails.items.map((item) => (
                  <tr key={item.rowNumber}>
                    <td>{item.rowNumber}</td>
                    <td>{item.email || item.connectionId || '—'}</td>
                    <td><StatusBadge status={item.status} /></td>
                    <td>{item.emailStatus || '—'}</td>
                    <td className="mono">{item.shortUrl ? <a href={item.shortUrl} target="_blank" rel="noreferrer">{item.shortUrl}</a> : '—'}</td>
                    <td style={{ color: '#b91c1c', fontSize: 12 }}>{item.errorMessage || item.emailError || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="card mt-4">
        <div className="card-header">
          <h3>Bulk Job History ({jobs.length})</h3>
          <button type="button" className="btn btn-outline btn-sm" onClick={loadMeta}>↻ Refresh</button>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead><tr><th>Job ID</th><th>File</th><th>Flow</th><th>Status</th><th>Progress</th><th>Actions</th></tr></thead>
            <tbody>
              {jobs.length === 0 ? (
                <tr><td colSpan={6} className="empty-state">No bulk issuance jobs yet.</td></tr>
              ) : (
                jobs.map((j) => {
                  const id = j.jobId || j.job_id;
                  return (
                    <tr key={id}>
                      <td className="mono">{id}</td>
                      <td>{j.fileName || j.file_name}</td>
                      <td>{j.flowType || j.flow_type}</td>
                      <td><StatusBadge status={j.status} /></td>
                      <td>{j.processedCount ?? j.processed_count ?? 0} / {j.totalRows ?? j.total_rows ?? 0}</td>
                      <td>
                        <div className="btn-row">
                          <button type="button" className="btn btn-outline btn-sm" onClick={() => inspectDetails(id)}>Inspect</button>
                          <button type="button" className="btn btn-outline btn-sm" onClick={() => downloadAuthenticatedFile(`/api/bulk/jobs/${encodeURIComponent(id)}/export`, `bulk-${id}.csv`)}>CSV</button>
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
    </Layout>
  );
}
