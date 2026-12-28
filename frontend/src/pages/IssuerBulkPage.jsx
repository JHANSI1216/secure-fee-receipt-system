import React, { useEffect, useState, useCallback } from 'react';
import Layout from '../components/Layout';
import Alert from '../components/Alert';
import StatusBadge from '../components/StatusBadge';
import { apiRequest, downloadAuthenticatedFile } from '../services/api';

export default function IssuerBulkPage() {
  const [mode, setMode] = useState('local'); // local | eidstack
  const [file, setFile] = useState(null);
  const [credDefs, setCredDefs] = useState([]);
  const [credDefId, setCredDefId] = useState('');
  const [issueSsiOffer, setIssueSsiOffer] = useState(false);
  const [flowType, setFlowType] = useState('OOB');

  const [generatedReceipts, setGeneratedReceipts] = useState([]);
  const [jobs, setJobs] = useState([]);
  const [validationErrors, setValidationErrors] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [msg, setMsg] = useState(null);

  const loadMeta = useCallback(async () => {
    try {
      const [cdRes, jRes] = await Promise.all([
        apiRequest('/api/ssi/credential-definitions'),
        apiRequest('/api/bulk/jobs'),
      ]);
      setCredDefs(cdRes?.data?.items || []);
      setJobs(jRes?.data?.items || []);
      if (!credDefId && cdRes.defaultCredDefId) setCredDefId(cdRes.defaultCredDefId);
    } catch {
      // ignore if eidStack list unavailable
    }
  }, [credDefId]);

  useEffect(() => { loadMeta(); }, [loadMeta]);

  const handleLocalCsvUpload = async (e) => {
    e.preventDefault();
    if (!file) return;
    setBusy(true);
    setErr(null);
    setMsg(null);
    setValidationErrors(null);
    setGeneratedReceipts([]);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('issueSsiOffer', String(issueSsiOffer));
      if (credDefId) fd.append('credDefId', credDefId);

      const res = await apiRequest('/api/bulk/local-csv', {
        method: 'POST',
        body: fd,
        isFormData: true,
      });
      setMsg(res.message);
      setGeneratedReceipts(res.data?.items || []);
      setFile(null);
    } catch (e) {
      if (e.details?.errors) setValidationErrors(e.details.errors);
      setErr(e);
    } finally {
      setBusy(false);
    }
  };

  const handleEidstackBulkUpload = async (e) => {
    e.preventDefault();
    if (!file || !credDefId) return;
    setBusy(true);
    setErr(null);
    setMsg(null);
    setValidationErrors(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('credDefId', credDefId);
      fd.append('flowType', flowType);

      const res = await apiRequest('/api/bulk/upload', {
        method: 'POST',
        body: fd,
        isFormData: true,
      });
      setMsg(`eidStack bulk job ${res.data.jobId} started (${res.data.totalRows} rows).`);
      setFile(null);
      loadMeta();
    } catch (e) {
      if (e.details?.errors) setValidationErrors(e.details.errors);
      setErr(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Layout title="Bulk Receipt Generation (CSV Upload)">
      <div className="page-header">
        <div>
          <h1>Bulk Receipt Generation via CSV</h1>
          <p className="page-subtitle">Upload a CSV file to generate multiple tamper-evident fee receipts at once or dispatch bulk eidStack wallet offers.</p>
        </div>
        <button
          type="button"
          className="btn btn-outline btn-sm"
          onClick={() => downloadAuthenticatedFile(`/api/bulk/sample-csv?mode=${mode === 'local' ? 'receipts' : 'eidstack'}`, `bulk-sample-${mode}.csv`)}
        >
          ↓ Download Sample CSV
        </button>
      </div>

      {err && <Alert type="error" title={err.code || 'Upload Error'} hint={err.hint} onClose={() => setErr(null)}>{err.message}</Alert>}
      {msg && <Alert type="success" onClose={() => setMsg(null)}>{msg}</Alert>}

      <div className="tabs">
        <button type="button" className={`tab-btn${mode === 'local' ? ' active' : ''}`} onClick={() => { setMode('local'); setValidationErrors(null); }}>
          Instant CSV Receipt Generation
        </button>
        <button type="button" className={`tab-btn${mode === 'eidstack' ? ' active' : ''}`} onClick={() => { setMode('eidstack'); setValidationErrors(null); }}>
          eidStack SSI Bulk Issuance
        </button>
      </div>

      {validationErrors && (
        <div className="card mb-4">
          <div className="card-header"><h3>CSV Validation Errors ({validationErrors.length})</h3></div>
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

      {mode === 'local' && (
        <>
          <div className="card">
            <div className="card-header"><h3>Upload CSV to Generate Fee Receipts</h3></div>
            <form onSubmit={handleLocalCsvUpload} className="form-grid">
              <div className="field">
                <label>CSV File (columns: studentName, rollNumber, feeType, amountPaid)</label>
                <input type="file" accept=".csv" required onChange={(e) => setFile(e.target.files?.[0] || null)} />
              </div>
              <div className="field">
                <label>Credential Definition (optional, for SSI offer)</label>
                <select value={credDefId} onChange={(e) => setCredDefId(e.target.value)}>
                  <option value="">-- Local receipts only --</option>
                  {credDefs.map((cd) => {
                    const id = cd.credDefId || cd.cred_def_id;
                    return <option key={id} value={id}>{cd.schema?.name || cd.schema_name || id}</option>;
                  })}
                </select>
              </div>
              <div className="field full">
                <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <input type="checkbox" style={{ width: 'auto' }} checked={issueSsiOffer} onChange={(e) => setIssueSsiOffer(e.target.checked)} />
                  Also send eidStack OOB wallet offers for each row
                </label>
              </div>
              <div className="full">
                <button type="submit" className="btn btn-primary" disabled={busy}>
                  {busy ? 'Generating receipts…' : 'Upload CSV & Generate Receipts'}
                </button>
              </div>
            </form>
          </div>

          {generatedReceipts.length > 0 && (
            <div className="card mt-4">
              <div className="card-header"><h3>Generated Receipts ({generatedReceipts.length})</h3></div>
              <div className="table-wrap">
                <table className="data-table">
                  <thead><tr><th>Receipt ID</th><th>Student</th><th>Roll No</th><th>Fee Type</th><th>Amount</th><th>Status</th><th>SSI</th></tr></thead>
                  <tbody>
                    {generatedReceipts.map((r) => (
                      <tr key={r.receipt_id}>
                        <td className="mono"><strong>{r.receipt_id}</strong></td>
                        <td>{r.student_name}</td>
                        <td>{r.roll_number}</td>
                        <td>{r.fee_type}</td>
                        <td>INR {Number(r.amount_paid).toFixed(2)}</td>
                        <td><StatusBadge status={r.status} /></td>
                        <td><StatusBadge status={r.ssi_status} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      {mode === 'eidstack' && (
        <>
          <div className="card">
            <div className="card-header"><h3>eidStack Bulk Upload (.csv, .xlsx, .xls)</h3></div>
            <form onSubmit={handleEidstackBulkUpload} className="form-grid">
              <div className="field">
                <label>CSV / Excel File (max 3 MB, 2,000 rows)</label>
                <input type="file" accept=".csv,.xlsx,.xls" required onChange={(e) => setFile(e.target.files?.[0] || null)} />
              </div>
              <div className="field">
                <label>Credential Definition ID *</label>
                <input required value={credDefId} onChange={(e) => setCredDefId(e.target.value)} list="bulk-cds" placeholder="did:indy:bcovrin:test:.../CLAIM_DEF/..." />
                <datalist id="bulk-cds">
                  {credDefs.map((cd) => {
                    const id = cd.credDefId || cd.cred_def_id;
                    return <option key={id} value={id}>{cd.schema?.name || cd.schema_name}</option>;
                  })}
                </datalist>
              </div>
              <div className="field">
                <label>Flow Type</label>
                <select value={flowType} onChange={(e) => setFlowType(e.target.value)}>
                  <option value="OOB">OOB (email link)</option>
                  <option value="ConnectionId">ConnectionId</option>
                </select>
              </div>
              <div className="full">
                <button type="submit" className="btn btn-primary" disabled={busy}>
                  {busy ? 'Uploading…' : 'Start eidStack Bulk Job'}
                </button>
              </div>
            </form>
          </div>

          <div className="card mt-4">
            <div className="card-header">
              <h3>eidStack Bulk Jobs ({jobs.length})</h3>
              <button type="button" className="btn btn-outline btn-sm" onClick={loadMeta}>↻ Refresh</button>
            </div>
            <div className="table-wrap">
              <table className="data-table">
                <thead><tr><th>Job ID</th><th>File</th><th>Status</th><th>Progress</th><th>Export</th></tr></thead>
                <tbody>
                  {jobs.length === 0 ? (
                    <tr><td colSpan={5} className="empty-state">No eidStack bulk jobs yet.</td></tr>
                  ) : (
                    jobs.map((j) => {
                      const id = j.jobId || j.job_id;
                      return (
                        <tr key={id}>
                          <td className="mono">{id}</td>
                          <td>{j.fileName || j.file_name}</td>
                          <td><StatusBadge status={j.status} /></td>
                          <td>{j.processedCount ?? j.processed_count ?? 0} / {j.totalRows ?? j.total_rows ?? 0}</td>
                          <td>
                            <button type="button" className="btn btn-outline btn-sm" onClick={() => downloadAuthenticatedFile(`/api/bulk/jobs/${encodeURIComponent(id)}/export`, `bulk-${id}.csv`)}>
                              Export CSV
                            </button>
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
    </Layout>
  );
}
