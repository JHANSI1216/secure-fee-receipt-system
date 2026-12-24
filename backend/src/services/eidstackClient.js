/**
 * eidStack API v1 Client (BCOVRIN Testnet + Credo-TS SSI)
 * Implements every endpoint documented in the eidStack API Guide PDF.
 *
 * Security rules enforced:
 *  - API key is kept strictly server-side (never returned to frontend).
 *  - Sends `Authorization: Bearer <key>` on every call.
 *  - NEVER sends `x-tenant-id` header (avoiding TENANT_MISMATCH 403).
 *  - URL-encodes schemaId and credDefId when placed in path segments.
 *  - Strips leading `e-id-templates/` prefix for /template/{key} path calls.
 */
const env = require('../config/env');

class EidStackError extends Error {
  constructor(message, { statusCode = 500, errorCode = 'EIDSTACK_ERROR', details = null, hint = null } = {}) {
    super(message);
    this.name = 'EidStackError';
    this.statusCode = statusCode;
    this.errorCode = errorCode;
    this.details = details;
    this.hint = hint;
  }
}

const ERROR_HINTS = {
  API_KEY_INVALID: 'Copy the full API key starting with eid_test_ into backend/.env (EIDSTACK_API_KEY).',
  API_KEY_EXPIRED: 'Your eidStack API key expired. Regenerate it in the IDS portal and update backend/.env.',
  API_KEY_REVOKED: 'Your eidStack API key was revoked. Generate a new key in the IDS portal.',
  API_KEY_SCOPE: 'This API key lacks the required scope (issuance, verification, or read) for this route.',
  TENANT_MISMATCH: 'Remove any x-tenant-id header; the Bearer API key determines the tenant.',
  API_KEY_CHECK_UNAVAILABLE: 'eidStack could not verify the key right now. Retry after a few seconds.',
};

function getKeyForScope(scope = 'any') {
  if (scope === 'issuance') return env.eidstackIssuanceKey || env.eidstackApiKey;
  if (scope === 'verification') return env.eidstackVerificationKey || env.eidstackApiKey;
  if (scope === 'read') return env.eidstackReadKey || env.eidstackIssuanceKey || env.eidstackVerificationKey || env.eidstackApiKey;
  return env.eidstackApiKey || env.eidstackIssuanceKey || env.eidstackVerificationKey || env.eidstackReadKey;
}

function isConfigured(scope = 'any') {
  return Boolean(getKeyForScope(scope));
}

function stripTemplatePrefix(key) {
  return String(key || '').replace(/^e-id-templates\//, '');
}

async function parseErrorResponse(res) {
  let body = null;
  const contentType = res.headers.get('content-type') || '';
  try {
    if (contentType.includes('application/json')) {
      body = await res.json();
    } else {
      const text = await res.text();
      body = { message: text || res.statusText };
    }
  } catch {
    body = { message: res.statusText || 'Unexpected error from eidStack' };
  }

  const errorCode = body?.error || (res.status === 504 ? 'GATEWAY_TIMEOUT' : res.status === 429 ? 'RATE_LIMITED' : 'EIDSTACK_ERROR');
  let hint = ERROR_HINTS[errorCode] || null;
  if (!hint && res.status === 504) {
    hint = 'A ledger write took too long. Wait a minute, check the list endpoint, then retry (CredDef returns alreadyExisted: true instead of duplicating).';
  }
  if (!hint && res.status === 429) {
    hint = 'Too many requests (bulk upload limit is 5/min). Wait a few seconds and retry.';
  }
  if (!hint && res.status === 404) {
    hint = 'Record not found in your organisation. Ensure IDs are properly URL-encoded.';
  }

  return new EidStackError(body?.message || `eidStack responded with HTTP ${res.status}`, {
    statusCode: body?.statusCode || res.status,
    errorCode,
    details: body?.errors ? { errors: body.errors, errorCount: body.errorCount } : body,
    hint,
  });
}

async function request(path, { method = 'GET', body = null, query = null, scope = 'any', isFormData = false, expectStream = false, expectText = false, timeoutMs = 90000 } = {}) {
  const apiKey = getKeyForScope(scope);
  if (!apiKey) {
    throw new EidStackError('eidStack API key is not configured on the server.', {
      statusCode: 503,
      errorCode: 'EIDSTACK_NOT_CONFIGURED',
      hint: 'Set EIDSTACK_API_KEY in backend/.env and restart the backend server.',
    });
  }

  let url = `${env.eidstackBaseUrl}${path}`;
  if (query && typeof query === 'object') {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== null && v !== '') {
        params.append(k, String(v));
      }
    }
    const qs = params.toString();
    if (qs) url += `${url.includes('?') ? '&' : '?'}${qs}`;
  }

  // Strictly NO x-tenant-id header!
  const headers = {
    Authorization: `Bearer ${apiKey}`,
  };

  let fetchBody;
  if (isFormData) {
    // Do NOT set Content-Type manually for FormData; fetch sets multipart boundary automatically.
    fetchBody = body;
  } else if (body !== null && body !== undefined) {
    headers['Content-Type'] = 'application/json';
    fetchBody = JSON.stringify(body);
  }

  const controller = new AbortController();
  const timer = expectStream ? null : setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(url, {
      method,
      headers,
      body: fetchBody,
      signal: controller.signal,
    });

    if (!res.ok) {
      throw await parseErrorResponse(res);
    }

    if (expectStream) {
      return res;
    }

    if (expectText) {
      const text = await res.text();
      return { text, headers: res.headers };
    }

    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      return res.json();
    }
    return { success: true, data: await res.text() };
  } catch (err) {
    if (err instanceof EidStackError) throw err;
    if (err.name === 'AbortError') {
      throw new EidStackError('eidStack request timed out waiting for ledger response.', {
        statusCode: 504,
        errorCode: 'GATEWAY_TIMEOUT',
        hint: 'Ledger writes can take 10-60 seconds. Wait a minute, check the list call, then retry.',
      });
    }
    throw new EidStackError(`Failed to reach eidStack API: ${err.message}`, {
      statusCode: 502,
      errorCode: 'EIDSTACK_NETWORK_ERROR',
      hint: `Verify network access to ${env.eidstackBaseUrl}.`,
    });
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// ---------- 0. Key Test ----------
async function whoami() {
  return request('/whoami', { method: 'GET', scope: 'any', timeoutMs: 15000 });
}

// ---------- 1. Schemas ----------
async function createSchema({ name, version, attributes }) {
  // Strictly whitelist fields accepted by eidStack POST /issuance/schema
  const payload = {
    name: String(name).trim(),
    version: String(version).trim(),
    attributes: attributes.map((a) => ({
      attributeName: String(a.attributeName).trim(),
      schemaDataType: 'string',
      displayName: String(a.displayName || a.attributeName).trim(),
    })),
  };
  return request('/issuance/schema', { method: 'POST', body: payload, scope: 'issuance', timeoutMs: 90000 });
}

async function listSchemas({ page = 1, limit = 10 } = {}) {
  return request('/issuance/schemas', { method: 'GET', query: { page, limit }, scope: 'read' });
}

async function getSchemaById(schemaId) {
  return request(`/issuance/schemas/${encodeURIComponent(schemaId)}`, { method: 'GET', scope: 'read' });
}

// ---------- 2. Credential Definitions ----------
async function createCredentialDefinition({ schemaId, tag = 'default' }) {
  // supportRevocation MUST remain false per eidStack guide
  const payload = {
    schemaId: String(schemaId).trim(),
    tag: String(tag || 'default').trim(),
    supportRevocation: false,
  };
  return request('/issuance/credential-definition', { method: 'POST', body: payload, scope: 'issuance', timeoutMs: 90000 });
}

async function listCredentialDefinitions({ page = 1, limit = 10, search = '' } = {}) {
  return request('/issuance/credential-definitions', { method: 'GET', query: { page, limit, search }, scope: 'read' });
}

async function getCredentialDefinitionById(credDefId) {
  return request(`/issuance/credential-definitions/${encodeURIComponent(credDefId)}`, { method: 'GET', scope: 'read' });
}

// ---------- 3. Single Credential Issuance (OOB Offer) ----------
async function createOobOffer({ credentialDefinitionId, schemaId, attributes, comment, category = 'education', autoAcceptCredential = true }) {
  const cleanAttributes = {};
  for (const [k, v] of Object.entries(attributes || {})) {
    cleanAttributes[k] = v === null || v === undefined ? '' : String(v);
  }
  const payload = {
    credentialDefinitionId: String(credentialDefinitionId).trim(),
    attributes: cleanAttributes,
    autoAcceptCredential: Boolean(autoAcceptCredential),
  };
  if (schemaId) payload.schemaId = String(schemaId).trim();
  if (comment) payload.comment = String(comment).trim();
  if (category) payload.category = String(category).trim();

  return request('/issuance/oob-offer', { method: 'POST', body: payload, scope: 'issuance', timeoutMs: 45000 });
}

async function getOfferStatus(credentialExchangeId) {
  return request('/issuance/offerStatus', { method: 'GET', query: { credentialExchangeId }, scope: 'read', timeoutMs: 20000 });
}

async function listIssuedCredentials({ page = 1, limit = 20, status = '' } = {}) {
  return request('/issuance/issued-credentials', { method: 'GET', query: { page, limit, status }, scope: 'read' });
}

// ---------- B. Bulk Issuance ----------
async function uploadBulkFile({ fileBuffer, fileName, mimeType, credDefId, flowType = 'OOB', documentKey = '' }) {
  const form = new FormData();
  const blob = new Blob([fileBuffer], { type: mimeType || 'text/csv' });
  form.append('file', blob, fileName);
  form.append('credDefId', String(credDefId).trim());
  form.append('flowType', String(flowType).trim());
  if (documentKey) {
    form.append('documentKey', String(documentKey).trim());
  }
  return request('/issuance/bulk/upload', { method: 'POST', body: form, isFormData: true, scope: 'issuance', timeoutMs: 60000 });
}

async function listBulkJobs({ page = 1, limit = 20, status = '' } = {}) {
  return request('/issuance/bulk/jobs', { method: 'GET', query: { page, limit, status }, scope: 'read' });
}

async function getBulkJobStatus(jobId) {
  return request(`/issuance/bulk/jobs/${encodeURIComponent(jobId)}`, { method: 'GET', scope: 'read' });
}

async function streamBulkJobProgress(jobId) {
  return request(`/issuance/bulk/jobs/${encodeURIComponent(jobId)}/progress`, {
    method: 'GET',
    scope: 'read',
    expectStream: true,
  });
}

async function getBulkJobDetails(jobId) {
  return request(`/issuance/bulk/jobs/${encodeURIComponent(jobId)}/details`, { method: 'GET', scope: 'read' });
}

async function exportBulkJobCsv(jobId) {
  return request(`/issuance/bulk/jobs/${encodeURIComponent(jobId)}/export`, {
    method: 'GET',
    scope: 'read',
    expectText: true,
  });
}

async function retryBulkJob(jobId) {
  return request(`/issuance/bulk/jobs/${encodeURIComponent(jobId)}/retry`, { method: 'POST', scope: 'issuance' });
}

async function cancelBulkJob(jobId) {
  return request(`/issuance/bulk/jobs/${encodeURIComponent(jobId)}`, { method: 'DELETE', scope: 'issuance' });
}

// ---------- T1/T2. Document Templates (/template) ----------
async function uploadDocumentTemplate({ fileBuffer, fileName, mimeType }) {
  const form = new FormData();
  const blob = new Blob([fileBuffer], { type: mimeType || 'application/octet-stream' });
  form.append('file', blob, fileName);
  return request('/template/upload', { method: 'POST', body: form, isFormData: true, scope: 'issuance', timeoutMs: 60000 });
}

async function listDocumentTemplates() {
  return request('/template', { method: 'GET', scope: 'read' });
}

async function getDocumentTemplateDownloadUrl(key) {
  const pathKey = stripTemplatePrefix(key);
  return request(`/template/${encodeURIComponent(pathKey)}`, { method: 'GET', scope: 'read' });
}

async function deleteDocumentTemplate(key) {
  const pathKey = stripTemplatePrefix(key);
  return request(`/template/${encodeURIComponent(pathKey)}`, { method: 'DELETE', scope: 'issuance' });
}

function getDocumentTemplatePublicViewUrl(key) {
  const pathKey = stripTemplatePrefix(key);
  return `${env.eidstackBaseUrl}/template/view/${encodeURIComponent(pathKey)}`;
}

// ---------- T3/T4. Credential Templates (/predefined-templates) ----------
async function createPredefinedTemplate({ templateName, templateContent, credDefId, schemaId, documentKey, credentialType = 'standard', templateVersion = '1.0' }) {
  const payload = {
    templateName: String(templateName).trim(),
    templateContent: String(templateContent),
    credDefId: String(credDefId).trim(),
    credentialType: credentialType === 'micro' ? 'micro' : 'standard',
    templateVersion: String(templateVersion || '1.0').trim(),
  };
  if (schemaId) payload.schemaId = String(schemaId).trim();
  if (documentKey) payload.documentKey = String(documentKey).trim();
  return request('/predefined-templates', { method: 'POST', body: payload, scope: 'issuance' });
}

async function listPredefinedTemplates({ page = 1, limit = 20 } = {}) {
  return request('/predefined-templates', { method: 'GET', query: { page, limit }, scope: 'read' });
}

async function getPredefinedTemplateById(id) {
  return request(`/predefined-templates/${encodeURIComponent(id)}`, { method: 'GET', scope: 'read' });
}

async function updatePredefinedTemplate(id, updates) {
  const allowed = ['templateName', 'templateContent', 'credDefId', 'schemaId', 'documentKey', 'credentialType', 'templateVersion'];
  const payload = {};
  for (const field of allowed) {
    if (updates[field] !== undefined && updates[field] !== null) {
      payload[field] = updates[field];
    }
  }
  return request(`/predefined-templates/${encodeURIComponent(id)}`, { method: 'PUT', body: payload, scope: 'issuance' });
}

async function deletePredefinedTemplate(id) {
  return request(`/predefined-templates/${encodeURIComponent(id)}`, { method: 'DELETE', scope: 'issuance' });
}

async function issueFromPredefinedTemplate(id, { attributes, comment, documentKey, label }) {
  const cleanAttributes = {};
  for (const [k, v] of Object.entries(attributes || {})) {
    cleanAttributes[k] = v === null || v === undefined ? '' : String(v);
  }
  const payload = { attributes: cleanAttributes };
  if (comment) payload.comment = String(comment).trim();
  if (documentKey) payload.documentKey = String(documentKey).trim();
  if (label) payload.label = String(label).trim();
  return request(`/predefined-templates/${encodeURIComponent(id)}/issue-oob`, { method: 'POST', body: payload, scope: 'issuance' });
}

// ---------- 4. Verification (Proof Requests) ----------
async function createProofRequest({ credDefId, attributes, predicates = [], comment = '' }) {
  const payload = {
    credDefId: String(credDefId).trim(),
    attributes: (attributes || []).map((a) => ({ name: typeof a === 'string' ? a.trim() : String(a.name).trim() })),
  };
  if (Array.isArray(predicates) && predicates.length > 0) {
    payload.predicates = predicates.map((p) => ({
      name: String(p.name).trim(),
      pType: p.pType,
      pValue: Number(p.pValue),
    }));
  }
  if (comment) payload.comment = String(comment).trim();
  return request('/verification/createproofRequest', { method: 'POST', body: payload, scope: 'verification', timeoutMs: 45000 });
}

async function getProofStatus(proofRecordId) {
  return request('/verification/proofStatus', { method: 'GET', query: { proofRecordId }, scope: 'verification', timeoutMs: 20000 });
}

module.exports = {
  EidStackError,
  isConfigured,
  stripTemplatePrefix,
  whoami,
  createSchema,
  listSchemas,
  getSchemaById,
  createCredentialDefinition,
  listCredentialDefinitions,
  getCredentialDefinitionById,
  createOobOffer,
  getOfferStatus,
  listIssuedCredentials,
  uploadBulkFile,
  listBulkJobs,
  getBulkJobStatus,
  streamBulkJobProgress,
  getBulkJobDetails,
  exportBulkJobCsv,
  retryBulkJob,
  cancelBulkJob,
  uploadDocumentTemplate,
  listDocumentTemplates,
  getDocumentTemplateDownloadUrl,
  deleteDocumentTemplate,
  getDocumentTemplatePublicViewUrl,
  createPredefinedTemplate,
  listPredefinedTemplates,
  getPredefinedTemplateById,
  updatePredefinedTemplate,
  deletePredefinedTemplate,
  issueFromPredefinedTemplate,
  createProofRequest,
  getProofStatus,
};
