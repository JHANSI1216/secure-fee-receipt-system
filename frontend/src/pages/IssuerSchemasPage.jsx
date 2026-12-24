import React, { useEffect, useState, useCallback } from 'react';
import Layout from '../components/Layout';
import Alert from '../components/Alert';
import StatusBadge from '../components/StatusBadge';
import { apiRequest } from '../services/api';

const EMPTY_ATTR = { attributeName: '', schemaDataType: 'string', displayName: '' };

export default function IssuerSchemasPage() {
  const [schemas, setSchemas] = useState([]);
  const [credDefs, setCredDefs] = useState([]);
  const [defaultCredDefId, setDefaultCredDefId] = useState('');
  const [sourceNote, setSourceNote] = useState('');

  // Step 1 form
  const [schemaName, setSchemaName] = useState('');
  const [schemaVersion, setSchemaVersion] = useState('1.0.0');
  const [attributes, setAttributes] = useState([
    { attributeName: 'studentName', schemaDataType: 'string', displayName: 'Student Name' },
    { attributeName: 'rollNumber', schemaDataType: 'string', displayName: 'Roll Number' },
    { attributeName: 'receiptId', schemaDataType: 'string', displayName: 'Receipt ID' },
  ]);

  // Step 2 form
  const [selectedSchemaId, setSelectedSchemaId] = useState('');
  const [tag, setTag] = useState('default');
  const [setAsDefault, setSetAsDefault] = useState(true);

  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [msg, setMsg] = useState(null);

  const loadAll = useCallback(async () => {
    try {
      const [sRes, cdRes] = await Promise.all([
        apiRequest('/api/ssi/schemas'),
        apiRequest('/api/ssi/credential-definitions'),
      ]);
      const sItems = sRes?.data?.items || [];
      const cdItems = cdRes?.data?.items || [];
      setSchemas(sItems);
      setCredDefs(cdItems);
      setDefaultCredDefId(cdRes?.defaultCredDefId || '');
      if (sRes.warning || cdRes.warning) {
        setSourceNote(`Showing local PostgreSQL mirror (${sRes.warning || cdRes.warning}).`);
      } else if (!sRes.eidstackConfigured) {
        setSourceNote('eidStack API key is not configured — showing local mirror.');
      } else {
        setSourceNote('');
      }
      if (!selectedSchemaId && sItems.length > 0) {
        setSelectedSchemaId(sItems[0].schemaId || sItems[0].schema_id || '');
      }
    } catch (e) {
      setErr(e);
    }
  }, [selectedSchemaId]);

  useEffect(() => { loadAll(); }, [loadAll]);

  const loadRecommended = async () => {
    try {
      const res = await apiRequest('/api/ssi/recommended');
      setSchemaName(res.data.name);
      setSchemaVersion(res.data.version);
      setAttributes(res.data.attributes);
      setMsg('Loaded standard College Fee Receipt schema blueprint.');
    } catch (e) {
      setErr(e);
    }
  };

  const handleCreateSchema = async (e) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const res = await apiRequest('/api/ssi/schemas', {
        method: 'POST',
        body: { name: schemaName, version: schemaVersion, attributes },
      });
      const id = res?.data?.schemaId;
      setMsg(`Schema published to BCOVRIN Testnet: ${id}`);
      if (id) setSelectedSchemaId(id);
      await loadAll();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };

  const handleCreateCredDef = async (e) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const res = await apiRequest('/api/ssi/credential-definitions', {
        method: 'POST',
        body: { schemaId: selectedSchemaId, tag, setAsDefault },
      });
      const id = res?.data?.credentialDefinitionId || res?.data?.credDefId;
      const existed = res?.data?.alreadyExisted ? ' (alreadyExisted: true)' : '';
      setMsg(`Credential Definition ready${existed}: ${id}`);
      await loadAll();
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };

  const markDefault = async (cd) => {
    const credDefId = cd.credDefId || cd.cred_def_id;
    const schemaId = cd.schemaId || cd.schema_id || '';
    try {
      await apiRequest('/api/ssi/credential-definitions/set-default', {
        method: 'POST',
        body: { credDefId, schemaId },
      });
      setDefaultCredDefId(credDefId);
      setMsg(`Default Fee Receipt Credential Definition set to ${credDefId}`);
    } catch (e) {
      setErr(e);
    }
  };

  return (
    <Layout title="Schemas & Credential Definitions (Steps 1 & 2)">
      <div className="page-header">
        <div>
          <h1>SSI Setup: Schemas &amp; Credential Definitions</h1>
          <p className="page-subtitle">Publish permanent credential schemas and signing setups on BCOVRIN Testnet via eidStack.</p>
        </div>
        <button type="button" className="btn btn-outline btn-sm" onClick={loadAll}>↻ Refresh Lists</button>
      </div>

      {sourceNote && <Alert type="warning">{sourceNote}</Alert>}
      {err && <Alert type="error" title={err.code || 'Request Failed'} hint={err.hint} onClose={() => setErr(null)}>{err.message}</Alert>}
      {msg && <Alert type="success" onClose={() => setMsg(null)}>{msg}</Alert>}

      <div className="grid-2">
        {/* Step 1: Create Schema */}
        <div className="card">
          <div className="card-header">
            <h3>Step 1: Create Schema (POST /issuance/schema)</h3>
            <button type="button" className="btn btn-outline btn-sm" onClick={loadRecommended}>
              Use Fee Receipt Blueprint
            </button>
          </div>
          <p className="text-muted" style={{ fontSize: 12.5, marginTop: 0 }}>
            Schemas are written to the permanent public ledger and cannot be edited or deleted. Takes 10–60 seconds.
          </p>
          <form onSubmit={handleCreateSchema} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="form-grid">
              <div className="field">
                <label>Schema Name</label>
                <input required value={schemaName} onChange={(e) => setSchemaName(e.target.value)} placeholder="College Fee Receipt" />
              </div>
              <div className="field">
                <label>Version (X.Y or X.Y.Z)</label>
                <input required pattern="^\d+\.\d+(\.\d+)?$" value={schemaVersion} onChange={(e) => setSchemaVersion(e.target.value)} placeholder="1.0.0" />
              </div>
            </div>

            <div>
              <label style={{ fontSize: 12.5, fontWeight: 600, color: '#475569' }}>Attributes (no spaces in attributeName)</label>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 6 }}>
                {attributes.map((attr, idx) => (
                  <div key={idx} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr auto', gap: 6 }}>
                    <input
                      required
                      value={attr.attributeName}
                      placeholder="attributeName"
                      style={{ padding: '7px 9px', border: '1px solid #cbd5e1', borderRadius: 6, fontSize: 12.5 }}
                      onChange={(e) => {
                        const copy = [...attributes];
                        copy[idx] = { ...copy[idx], attributeName: e.target.value.replace(/\s+/g, '') };
                        setAttributes(copy);
                      }}
                    />
                    <input
                      required
                      value={attr.displayName}
                      placeholder="Display Name"
                      style={{ padding: '7px 9px', border: '1px solid #cbd5e1', borderRadius: 6, fontSize: 12.5 }}
                      onChange={(e) => {
                        const copy = [...attributes];
                        copy[idx] = { ...copy[idx], displayName: e.target.value };
                        setAttributes(copy);
                      }}
                    />
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      disabled={attributes.length <= 1}
                      onClick={() => setAttributes(attributes.filter((_, i) => i !== idx))}
                    >
                      ✕
                    </button>
                  </div>
                ))}
              </div>
              <button type="button" className="btn btn-outline btn-sm mt-2" onClick={() => setAttributes([...attributes, { ...EMPTY_ATTR }])}>
                + Add Attribute
              </button>
            </div>

            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? 'Publishing to ledger (10–60s)…' : 'Publish Schema'}
            </button>
          </form>
        </div>

        {/* Step 2: Create Credential Definition */}
        <div className="card">
          <div className="card-header">
            <h3>Step 2: Create Credential Definition</h3>
          </div>
          <p className="text-muted" style={{ fontSize: 12.5, marginTop: 0 }}>
            Creates your organisation's signing setup for a schema. <code>supportRevocation</code> is locked to <code>false</code> per eidStack guide.
          </p>
          <form onSubmit={handleCreateCredDef} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="field">
              <label>Schema ID (from Step 1)</label>
              <input
                required
                value={selectedSchemaId}
                onChange={(e) => setSelectedSchemaId(e.target.value)}
                list="schema-id-options"
                placeholder="did:indy:bcovrin:test:.../anoncreds/v0/SCHEMA/..."
              />
              <datalist id="schema-id-options">
                {schemas.map((s) => {
                  const id = s.schemaId || s.schema_id;
                  return <option key={id} value={id}>{s.name || s.schema?.name}</option>;
                })}
              </datalist>
            </div>
            <div className="field">
              <label>Tag</label>
              <input required value={tag} onChange={(e) => setTag(e.target.value)} placeholder="default" />
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
              <input type="checkbox" checked={setAsDefault} onChange={(e) => setSetAsDefault(e.target.checked)} />
              Set as default Credential Definition for automatic student fee receipt issuance
            </label>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? 'Creating on ledger (up to 60s)…' : 'Create Credential Definition'}
            </button>
            <div className="field-hint">
              If a 504 Gateway Timeout occurs, wait 1 minute and click again — eidStack returns <code>alreadyExisted: true</code> without duplicating.
            </div>
          </form>
        </div>
      </div>

      {/* Tables */}
      <div className="card mt-4">
        <div className="card-header"><h3>Your Schemas ({schemas.length})</h3></div>
        <div className="table-wrap">
          <table className="data-table">
            <thead><tr><th>Name</th><th>Version</th><th>Schema ID</th><th>Attributes</th><th>Action</th></tr></thead>
            <tbody>
              {schemas.length === 0 ? (
                <tr><td colSpan={5} className="empty-state">No schemas found yet.</td></tr>
              ) : (
                schemas.map((s) => {
                  const id = s.schemaId || s.schema_id;
                  const attrs = s.schema?.attrNames || s.attributes || s.attrNames || [];
                  const names = Array.isArray(attrs) ? attrs.map((a) => (typeof a === 'string' ? a : a.attributeName)) : [];
                  return (
                    <tr key={id}>
                      <td><strong>{s.name || s.schema?.name}</strong></td>
                      <td>{s.version || s.schema?.version}</td>
                      <td className="mono" style={{ maxWidth: 320 }}>{id}</td>
                      <td style={{ fontSize: 12 }}>{names.join(', ')}</td>
                      <td>
                        <button type="button" className="btn btn-outline btn-sm" onClick={() => setSelectedSchemaId(id)}>
                          Use in Step 2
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

      <div className="card mt-4">
        <div className="card-header"><h3>Your Credential Definitions ({credDefs.length})</h3></div>
        <div className="table-wrap">
          <table className="data-table">
            <thead><tr><th>Schema</th><th>Tag</th><th>CredDef ID</th><th>Revocation</th><th>Default</th></tr></thead>
            <tbody>
              {credDefs.length === 0 ? (
                <tr><td colSpan={5} className="empty-state">No credential definitions yet.</td></tr>
              ) : (
                credDefs.map((cd) => {
                  const id = cd.credDefId || cd.cred_def_id;
                  const isDefault = defaultCredDefId === id || cd.is_default_fee_receipt;
                  return (
                    <tr key={id}>
                      <td><strong>{cd.schema?.name || cd.schema_name || '—'}</strong> {cd.schema?.version || cd.schema_version || ''}</td>
                      <td>{cd.tag}</td>
                      <td className="mono" style={{ maxWidth: 360 }}>{id}</td>
                      <td><StatusBadge status="local_only" label="false" /></td>
                      <td>
                        {isDefault ? (
                          <span className="badge badge-success">✓ Default Fee CredDef</span>
                        ) : (
                          <button type="button" className="btn btn-outline btn-sm" onClick={() => markDefault(cd)}>
                            Set Default
                          </button>
                        )}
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
