const express = require('express');
const { query } = require('../db/pool');
const { authenticate } = require('../middleware/auth');
const { requirePermission } = require('../middleware/rbac');
const eidstack = require('../services/eidstackClient');
const { logAudit } = require('../services/auditService');

const router = express.Router();

// Standard recommended College Fee Receipt schema blueprint
const RECOMMENDED_FEE_SCHEMA = {
  name: 'College Fee Receipt',
  version: '1.0.0',
  attributes: [
    { attributeName: 'studentName', schemaDataType: 'string', displayName: 'Student Name' },
    { attributeName: 'rollNumber', schemaDataType: 'string', displayName: 'Roll Number' },
    { attributeName: 'receiptId', schemaDataType: 'string', displayName: 'Receipt ID' },
    { attributeName: 'feeType', schemaDataType: 'string', displayName: 'Fee Type' },
    { attributeName: 'academicYear', schemaDataType: 'string', displayName: 'Academic Year' },
    { attributeName: 'amountPaid', schemaDataType: 'string', displayName: 'Amount Paid' },
    { attributeName: 'paymentDate', schemaDataType: 'string', displayName: 'Payment Date' },
    { attributeName: 'paymentRef', schemaDataType: 'string', displayName: 'Payment Reference' },
    { attributeName: 'department', schemaDataType: 'string', displayName: 'Department' },
    { attributeName: 'status', schemaDataType: 'string', displayName: 'Status' },
  ],
};

router.get('/recommended', authenticate, (req, res) => {
  res.json({ success: true, data: RECOMMENDED_FEE_SCHEMA });
});

// List schemas (tries live eidStack, merges/falls back to local DB mirror)
router.get('/schemas', authenticate, requirePermission('schema:read'), async (req, res, next) => {
  try {
    const { page = 1, limit = 20, source = 'auto' } = req.query;
    const localRes = await query(`SELECT * FROM schemas ORDER BY created_at DESC`);

    if (source === 'local' || !eidstack.isConfigured('read')) {
      return res.json({
        success: true,
        source: 'local',
        eidstackConfigured: eidstack.isConfigured('read'),
        data: { items: localRes.rows, total: localRes.rowCount, page: 1, limit: localRes.rowCount || 20 },
      });
    }

    try {
      const live = await eidstack.listSchemas({ page, limit });
      const items = live?.data?.items || [];

      // Sync remote schemas into local mirror for quick lookup
      for (const s of items) {
        const schemaId = s.schemaId || s.id;
        if (!schemaId) continue;
        const attrs = s.schema?.attrNames || s.attributes || s.attrNames || [];
        await query(
          `INSERT INTO schemas (schema_id, name, version, issuer_did, attributes, state)
           VALUES ($1, $2, $3, $4, $5::jsonb, 'finished')
           ON CONFLICT (schema_id) DO NOTHING`,
          [
            schemaId,
            s.name || s.schema?.name || 'Unnamed Schema',
            s.version || s.schema?.version || '1.0.0',
            s.issuerId || s.schema?.issuerId || null,
            JSON.stringify(attrs),
          ]
        );
      }

      return res.json({
        success: true,
        source: 'eidstack',
        eidstackConfigured: true,
        data: live.data,
      });
    } catch (liveErr) {
      if (source === 'eidstack') throw liveErr;
      return res.json({
        success: true,
        source: 'local_fallback',
        eidstackConfigured: true,
        warning: liveErr.message,
        data: { items: localRes.rows, total: localRes.rowCount, page: 1, limit: localRes.rowCount || 20 },
      });
    }
  } catch (err) {
    next(err);
  }
});

// Get one schema by ID (properly URL-encoded to eidStack)
router.get('/schemas/:schemaId', authenticate, requirePermission('schema:read'), async (req, res, next) => {
  try {
    const schemaId = decodeURIComponent(req.params.schemaId);
    const resp = await eidstack.getSchemaById(schemaId);
    res.json(resp);
  } catch (err) {
    next(err);
  }
});

// Step 1: Create schema on BCOVRIN Testnet via eidStack POST /issuance/schema
router.post('/schemas', authenticate, requirePermission('schema:create'), async (req, res, next) => {
  try {
    const { name, version, attributes } = req.body || {};
    if (!name || !version || !Array.isArray(attributes) || attributes.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'name, version (X.Y or X.Y.Z), and at least one attribute are required.',
      });
    }
    if (!/^\d+\.\d+(\.\d+)?$/.test(String(version).trim())) {
      return res.status(400).json({
        success: false,
        error: 'INVALID_VERSION',
        message: 'Version must be in format X.Y or X.Y.Z (e.g. 1.0.0).',
      });
    }

    const sanitizedAttrs = attributes.map((a) => {
      const attrName = String(a.attributeName || '').trim();
      if (!attrName || /\s/.test(attrName)) {
        throw Object.assign(new Error(`attributeName "${attrName}" cannot be empty or contain spaces.`), { statusCode: 400 });
      }
      return {
        attributeName: attrName,
        schemaDataType: 'string',
        displayName: String(a.displayName || attrName).trim(),
      };
    });

    const resp = await eidstack.createSchema({ name, version, attributes: sanitizedAttrs });
    const data = resp?.data || {};
    const schemaId = data.schemaId;

    await query(
      `INSERT INTO schemas (schema_id, name, version, issuer_did, attributes, state, created_by)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7)
       ON CONFLICT (schema_id) DO NOTHING`,
      [
        schemaId,
        String(name).trim(),
        String(version).trim(),
        data.schema?.issuerId || null,
        JSON.stringify(sanitizedAttrs),
        data.state || 'finished',
        req.user.id,
      ]
    );

    await logAudit({
      req,
      action: 'SCHEMA_CREATED',
      entityType: 'schema',
      entityId: schemaId,
      details: { name, version, attributeCount: sanitizedAttrs.length },
    });

    res.status(201).json(resp);
  } catch (err) {
    next(err);
  }
});

// List credential definitions
router.get('/credential-definitions', authenticate, requirePermission('schema:read'), async (req, res, next) => {
  try {
    const { page = 1, limit = 20, search = '', source = 'auto' } = req.query;
    const localRes = await query(`SELECT * FROM credential_definitions ORDER BY created_at DESC`);
    const defaultSetting = await query(`SELECT value FROM system_settings WHERE key = 'default_cred_def_id'`);
    const defaultCredDefId = defaultSetting.rows[0]?.value || '';

    if (source === 'local' || !eidstack.isConfigured('read')) {
      return res.json({
        success: true,
        source: 'local',
        eidstackConfigured: eidstack.isConfigured('read'),
        defaultCredDefId,
        data: { items: localRes.rows, total: localRes.rowCount, page: 1, limit: localRes.rowCount || 20 },
      });
    }

    try {
      const live = await eidstack.listCredentialDefinitions({ page, limit, search });
      const items = live?.data?.items || [];

      for (const cd of items) {
        const credDefId = cd.credDefId || cd.credentialDefinitionId;
        if (!credDefId) continue;
        await query(
          `INSERT INTO credential_definitions (cred_def_id, schema_id, schema_name, schema_version, tag, issuer_did, support_revocation, state)
           VALUES ($1, $2, $3, $4, $5, $6, FALSE, 'finished')
           ON CONFLICT (cred_def_id) DO NOTHING`,
          [
            credDefId,
            cd.schemaId || '',
            cd.schema?.name || null,
            cd.schema?.version || null,
            cd.tag || 'default',
            cd.issuerId || null,
          ]
        );
      }

      return res.json({
        success: true,
        source: 'eidstack',
        eidstackConfigured: true,
        defaultCredDefId,
        data: live.data,
      });
    } catch (liveErr) {
      if (source === 'eidstack') throw liveErr;
      return res.json({
        success: true,
        source: 'local_fallback',
        eidstackConfigured: true,
        defaultCredDefId,
        warning: liveErr.message,
        data: { items: localRes.rows, total: localRes.rowCount, page: 1, limit: localRes.rowCount || 20 },
      });
    }
  } catch (err) {
    next(err);
  }
});

// Get one credential definition by ID
router.get('/credential-definitions/:credDefId', authenticate, requirePermission('schema:read'), async (req, res, next) => {
  try {
    const credDefId = decodeURIComponent(req.params.credDefId);
    const resp = await eidstack.getCredentialDefinitionById(credDefId);
    res.json(resp);
  } catch (err) {
    next(err);
  }
});

// Step 2: Create credential definition on eidStack POST /issuance/credential-definition
router.post('/credential-definitions', authenticate, requirePermission('schema:create'), async (req, res, next) => {
  try {
    const { schemaId, tag = 'default', setAsDefault = false } = req.body || {};
    if (!schemaId) {
      return res.status(400).json({ success: false, message: 'schemaId from Step 1 is required.' });
    }

    const resp = await eidstack.createCredentialDefinition({ schemaId, tag });
    const data = resp?.data || {};
    const credDefId = data.credentialDefinitionId || data.credDefId;
    const issuerDid = credDefId ? credDefId.split('/anoncreds/')[0] : null;

    const schemaLookup = await query(`SELECT name, version FROM schemas WHERE schema_id = $1`, [schemaId]);
    const schemaName = schemaLookup.rows[0]?.name || null;
    const schemaVersion = schemaLookup.rows[0]?.version || null;

    await query(
      `INSERT INTO credential_definitions
        (cred_def_id, schema_id, schema_name, schema_version, tag, issuer_did, support_revocation, state, is_default_fee_receipt, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, FALSE, $7, $8, $9)
       ON CONFLICT (cred_def_id) DO UPDATE SET state = EXCLUDED.state`,
      [credDefId, schemaId, schemaName, schemaVersion, tag || 'default', issuerDid, data.state || 'finished', Boolean(setAsDefault), req.user.id]
    );

    if (setAsDefault && credDefId) {
      await query(`UPDATE credential_definitions SET is_default_fee_receipt = (cred_def_id = $1)`, [credDefId]);
      await query(
        `INSERT INTO system_settings (key, value, updated_by, updated_at) VALUES ('default_cred_def_id', $1, $2, NOW())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
        [credDefId, req.user.id]
      );
      await query(
        `INSERT INTO system_settings (key, value, updated_by, updated_at) VALUES ('default_schema_id', $1, $2, NOW())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
        [schemaId, req.user.id]
      );
    }

    await logAudit({
      req,
      action: 'CRED_DEF_CREATED',
      entityType: 'credential_definition',
      entityId: credDefId,
      details: { schemaId, tag, setAsDefault, alreadyExisted: Boolean(data.alreadyExisted) },
    });

    res.status(201).json(resp);
  } catch (err) {
    next(err);
  }
});

// Mark a credDef as the active default used for automatic student fee receipt SSI issuance
router.post('/credential-definitions/set-default', authenticate, requirePermission('schema:create'), async (req, res, next) => {
  try {
    const { credDefId, schemaId = '' } = req.body || {};
    if (!credDefId) {
      return res.status(400).json({ success: false, message: 'credDefId is required.' });
    }
    await query(`UPDATE credential_definitions SET is_default_fee_receipt = (cred_def_id = $1)`, [credDefId]);
    await query(
      `INSERT INTO system_settings (key, value, updated_by, updated_at) VALUES ('default_cred_def_id', $1, $2, NOW())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
      [credDefId, req.user.id]
    );
    if (schemaId) {
      await query(
        `INSERT INTO system_settings (key, value, updated_by, updated_at) VALUES ('default_schema_id', $1, $2, NOW())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
        [schemaId, req.user.id]
      );
    }
    await logAudit({ req, action: 'DEFAULT_CRED_DEF_UPDATED', entityType: 'credential_definition', entityId: credDefId });
    res.json({ success: true, message: 'Default fee receipt Credential Definition updated.' });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
