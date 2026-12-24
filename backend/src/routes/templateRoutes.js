const express = require('express');
const { query } = require('../db/pool');
const { authenticate } = require('../middleware/auth');
const { requirePermission } = require('../middleware/rbac');
const { templateUpload } = require('../middleware/upload');
const eidstack = require('../services/eidstackClient');
const { extractPlaceholders, renderTemplateHtml } = require('../services/templateService');
const { generateQrDataUrl } = require('../services/qrService');
const { logAudit } = require('../services/auditService');

const router = express.Router();

// ==================== Document Templates (/template) ====================

router.get('/documents', authenticate, requirePermission('template:read'), async (req, res, next) => {
  try {
    const localRes = await query(`SELECT * FROM document_templates ORDER BY created_at DESC`);
    if (!eidstack.isConfigured('read')) {
      return res.json({
        success: true,
        source: 'local',
        eidstackConfigured: false,
        data: { documents: localRes.rows },
      });
    }
    try {
      const live = await eidstack.listDocumentTemplates();
      const docs = (live?.data?.documents || []).map((doc) => ({
        ...doc,
        publicViewUrl: doc.key ? eidstack.getDocumentTemplatePublicViewUrl(doc.key) : null,
      }));
      return res.json({ success: true, source: 'eidstack', eidstackConfigured: true, data: { documents: docs } });
    } catch (liveErr) {
      return res.json({
        success: true,
        source: 'local_fallback',
        eidstackConfigured: true,
        warning: liveErr.message,
        data: { documents: localRes.rows },
      });
    }
  } catch (err) {
    next(err);
  }
});

router.post('/documents/upload', authenticate, requirePermission('template:manage'), templateUpload.single('file'), async (req, res, next) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'Please attach a PDF, Word, PNG, JPEG, or HTML file (max 10 MB).' });
    }
    const resp = await eidstack.uploadDocumentTemplate({
      fileBuffer: req.file.buffer,
      fileName: req.file.originalname,
      mimeType: req.file.mimetype,
    });
    const d = resp?.data || {};
    if (d.key) {
      await query(
        `INSERT INTO document_templates (doc_key, file_name, content_type, size_bytes, uploaded_by)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (doc_key) DO NOTHING`,
        [d.key, req.file.originalname, d.contentType || req.file.mimetype, Number(d.size || req.file.size), req.user.id]
      );
    }
    await logAudit({
      req,
      action: 'DOCUMENT_TEMPLATE_UPLOADED',
      entityType: 'document_template',
      entityId: d.key,
      details: { fileName: req.file.originalname, size: d.size },
    });
    res.status(201).json({
      ...resp,
      data: { ...d, publicViewUrl: d.key ? eidstack.getDocumentTemplatePublicViewUrl(d.key) : null },
    });
  } catch (err) {
    next(err);
  }
});

// Get private 15-minute download URL (key passed as query param to handle full key cleanly)
router.get('/documents/download', authenticate, requirePermission('template:read'), async (req, res, next) => {
  try {
    const { key } = req.query;
    if (!key) return res.status(400).json({ success: false, message: 'key query parameter is required.' });
    const resp = await eidstack.getDocumentTemplateDownloadUrl(String(key));
    res.json({
      ...resp,
      publicViewUrl: eidstack.getDocumentTemplatePublicViewUrl(String(key)),
    });
  } catch (err) {
    next(err);
  }
});

router.delete('/documents', authenticate, requirePermission('template:manage'), async (req, res, next) => {
  try {
    const { key } = req.query;
    if (!key) return res.status(400).json({ success: false, message: 'key query parameter is required.' });
    const resp = await eidstack.deleteDocumentTemplate(String(key));
    await query(`DELETE FROM document_templates WHERE doc_key = $1`, [String(key)]);
    await logAudit({ req, action: 'DOCUMENT_TEMPLATE_DELETED', entityType: 'document_template', entityId: String(key) });
    res.json(resp);
  } catch (err) {
    next(err);
  }
});

// ==================== Receipt / Credential Templates (Local + /predefined-templates) ====================

router.get('/receipts', authenticate, requirePermission('template:read'), async (req, res, next) => {
  try {
    const localRes = await query(`SELECT * FROM receipt_templates ORDER BY is_default DESC, updated_at DESC`);
    res.json({ success: true, data: { items: localRes.rows, total: localRes.rowCount } });
  } catch (err) {
    next(err);
  }
});

router.post('/receipts', authenticate, requirePermission('template:manage'), async (req, res, next) => {
  try {
    const {
      templateName,
      templateContent,
      credDefId = '',
      schemaId = '',
      documentKey = '',
      credentialType = 'standard',
      templateVersion = '1.0',
      isDefault = false,
      syncToEidstack = false,
    } = req.body || {};

    if (!templateName || !templateContent) {
      return res.status(400).json({ success: false, message: 'templateName and templateContent (HTML) are required.' });
    }
    if (Buffer.byteLength(templateContent, 'utf8') > 50 * 1024) {
      return res.status(400).json({ success: false, message: 'templateContent must be 50 KB or smaller.' });
    }

    let eidstackTemplateId = null;
    if (syncToEidstack && credDefId) {
      const apiRes = await eidstack.createPredefinedTemplate({
        templateName,
        templateContent,
        credDefId,
        schemaId: schemaId || undefined,
        documentKey: documentKey || undefined,
        credentialType,
        templateVersion,
      });
      eidstackTemplateId = apiRes?.data?.id || null;
    }

    const fieldsMeta = extractPlaceholders(templateContent);
    if (isDefault) {
      await query(`UPDATE receipt_templates SET is_default = FALSE`);
    }

    const inserted = await query(
      `INSERT INTO receipt_templates
        (eidstack_template_id, template_name, template_version, credential_type, cred_def_id, schema_id, document_key, template_content, fields_meta, is_default, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10,$11)
       RETURNING *`,
      [
        eidstackTemplateId,
        String(templateName).trim(),
        String(templateVersion || '1.0').trim(),
        credentialType === 'micro' ? 'micro' : 'standard',
        credDefId || null,
        schemaId || null,
        documentKey || null,
        templateContent,
        JSON.stringify(fieldsMeta),
        Boolean(isDefault),
        req.user.id,
      ]
    );

    await logAudit({
      req,
      action: 'RECEIPT_TEMPLATE_CREATED',
      entityType: 'receipt_template',
      entityId: inserted.rows[0].id,
      details: { templateName, eidstackTemplateId, syncToEidstack },
    });

    res.status(201).json({ success: true, data: { template: inserted.rows[0] } });
  } catch (err) {
    next(err);
  }
});

router.put('/receipts/:id', authenticate, requirePermission('template:manage'), async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const existing = await query(`SELECT * FROM receipt_templates WHERE id = $1`, [id]);
    if (existing.rowCount === 0) {
      return res.status(404).json({ success: false, message: 'Receipt template not found.' });
    }
    const row = existing.rows[0];
    const {
      templateName = row.template_name,
      templateContent = row.template_content,
      credDefId = row.cred_def_id,
      schemaId = row.schema_id,
      documentKey = row.document_key,
      credentialType = row.credential_type,
      templateVersion = row.template_version,
      isDefault,
    } = req.body || {};

    if (Buffer.byteLength(templateContent, 'utf8') > 50 * 1024) {
      return res.status(400).json({ success: false, message: 'templateContent must be 50 KB or smaller.' });
    }

    if (row.eidstack_template_id && eidstack.isConfigured('issuance')) {
      await eidstack.updatePredefinedTemplate(row.eidstack_template_id, {
        templateName,
        templateContent,
        credDefId: credDefId || undefined,
        schemaId: schemaId || undefined,
        documentKey: documentKey || undefined,
        credentialType,
        templateVersion,
      });
    }

    if (isDefault === true) {
      await query(`UPDATE receipt_templates SET is_default = FALSE`);
    }

    const fieldsMeta = extractPlaceholders(templateContent);
    const updated = await query(
      `UPDATE receipt_templates
       SET template_name = $1, template_version = $2, credential_type = $3,
           cred_def_id = $4, schema_id = $5, document_key = $6,
           template_content = $7, fields_meta = $8::jsonb,
           is_default = COALESCE($9, is_default), updated_at = NOW()
       WHERE id = $10
       RETURNING *`,
      [
        templateName,
        templateVersion,
        credentialType === 'micro' ? 'micro' : 'standard',
        credDefId || null,
        schemaId || null,
        documentKey || null,
        templateContent,
        JSON.stringify(fieldsMeta),
        typeof isDefault === 'boolean' ? isDefault : null,
        id,
      ]
    );

    await logAudit({ req, action: 'RECEIPT_TEMPLATE_UPDATED', entityType: 'receipt_template', entityId: id });
    res.json({ success: true, data: { template: updated.rows[0] } });
  } catch (err) {
    next(err);
  }
});

router.delete('/receipts/:id', authenticate, requirePermission('template:manage'), async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const existing = await query(`SELECT * FROM receipt_templates WHERE id = $1`, [id]);
    if (existing.rowCount === 0) {
      return res.status(404).json({ success: false, message: 'Receipt template not found.' });
    }
    const row = existing.rows[0];
    if (row.eidstack_template_id && eidstack.isConfigured('issuance')) {
      await eidstack.deletePredefinedTemplate(row.eidstack_template_id);
    }
    await query(`DELETE FROM receipt_templates WHERE id = $1`, [id]);
    await logAudit({ req, action: 'RECEIPT_TEMPLATE_DELETED', entityType: 'receipt_template', entityId: id });
    res.json({ success: true, message: 'Template deleted.' });
  } catch (err) {
    next(err);
  }
});

// Safe live preview rendering
router.post('/receipts/preview', authenticate, requirePermission('template:read'), (req, res) => {
  const { templateContent = '', sampleAttributes = {} } = req.body || {};
  const defaults = {
    receiptId: 'RCPT-2026-SAMPLE',
    paymentRef: 'PAY-DEMO-001',
    studentName: 'K. Suma Sri',
    rollNumber: '23B-CSM-001',
    department: 'CSE (AIML)',
    academicYear: '2026-27',
    feeType: 'Tuition Fee (Semester)',
    amountPaid: '45000.00',
    paymentDate: '2026-12-24',
    status: 'ISSUED',
    ...sampleAttributes,
  };
  res.json({
    success: true,
    data: {
      html: renderTemplateHtml(templateContent, defaults),
      placeholders: extractPlaceholders(templateContent),
    },
  });
});

// Direct eidStack /predefined-templates list
router.get('/predefined', authenticate, requirePermission('template:read'), async (req, res, next) => {
  try {
    const { page = 1, limit = 20 } = req.query;
    const resp = await eidstack.listPredefinedTemplates({ page, limit });
    res.json(resp);
  } catch (err) {
    next(err);
  }
});

// Issue OOB directly from an eidStack predefined template (T4)
router.post('/predefined/:id/issue-oob', authenticate, requirePermission('issuance:single'), async (req, res, next) => {
  try {
    const { id } = req.params;
    const { attributes, comment, documentKey, label } = req.body || {};
    if (!attributes || typeof attributes !== 'object') {
      return res.status(400).json({ success: false, message: 'attributes object is required.' });
    }
    const resp = await eidstack.issueFromPredefinedTemplate(id, { attributes, comment, documentKey, label });
    const qrDataUrl = resp?.data?.shortUrl ? await generateQrDataUrl(resp.data.shortUrl) : null;
    await logAudit({
      req,
      action: 'TEMPLATE_OOB_ISSUED',
      entityType: 'predefined_template',
      entityId: id,
      details: { exchangeId: resp?.data?.credentialExchange?.id },
    });
    res.status(201).json({ success: true, data: { ...resp.data, qrDataUrl } });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
