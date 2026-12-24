const express = require('express');
const { query } = require('../db/pool');
const { authenticate, optionalAuth } = require('../middleware/auth');
const { requirePermission } = require('../middleware/rbac');
const { verifyReceiptProof, formatDateOnly } = require('../services/cryptoService');
const { generateQrDataUrl } = require('../services/qrService');
const eidstack = require('../services/eidstackClient');
const { getClientIp, logAudit, logFailedVerification } = require('../services/auditService');

const router = express.Router();

// Reusable receipt verification engine (checks existence, status, expiration, SHA-256 + HMAC integrity, and logs failures)
async function performReceiptVerification({ receiptId, expectedFields = null, verificationType = 'RECEIPT_ID', req }) {
  const cleanId = String(receiptId || '').trim();
  if (!cleanId) {
    return { status: 400, payload: { success: false, message: 'Receipt ID is required.' } };
  }

  const res = await query(`SELECT * FROM receipts WHERE receipt_id = $1`, [cleanId]);
  const ip = getClientIp(req);

  if (res.rowCount === 0) {
    const rec = await query(
      `INSERT INTO verification_requests (verification_type, receipt_id, state, verified, integrity_valid, outcome, reason, verified_by, verifier_ip)
       VALUES ($1, $2, 'done', FALSE, FALSE, 'FAILED', $3, $4, $5)
       RETURNING id`,
      [verificationType, cleanId, 'No matching receipt exists in the institutional ledger (possible fake receipt).', req?.user?.id || null, ip]
    );
    await logFailedVerification({
      req,
      verificationRequestId: rec.rows[0].id,
      verificationType,
      submittedReceiptId: cleanId,
      failureCode: 'FAKE_RECEIPT',
      severity: 'HIGH',
      reason: `Receipt ID "${cleanId}" does not exist in the system.`,
      submittedPayload: expectedFields,
    });
    return {
      status: 200,
      payload: {
        success: true,
        data: {
          valid: false,
          outcome: 'FAILED',
          failureCode: 'FAKE_RECEIPT',
          reason: 'Receipt not found. This receipt ID is invalid or fake.',
          receiptId: cleanId,
          checkedAt: new Date().toISOString(),
        },
      },
    };
  }

  const receipt = res.rows[0];
  const proofCheck = verifyReceiptProof(receipt);

  // Check if receipt fields were tampered in DB
  if (!proofCheck.valid) {
    const rec = await query(
      `INSERT INTO verification_requests (verification_type, receipt_id, state, verified, integrity_valid, outcome, reason, verified_by, verifier_ip)
       VALUES ($1, $2, 'done', FALSE, FALSE, 'FAILED', $3, $4, $5)
       RETURNING id`,
      [verificationType, cleanId, 'Cryptographic SHA-256 / HMAC mismatch detected. Receipt data has been tampered or modified.', req?.user?.id || null, ip]
    );
    await logFailedVerification({
      req,
      verificationRequestId: rec.rows[0].id,
      verificationType,
      submittedReceiptId: cleanId,
      failureCode: 'TAMPERED_DATA',
      severity: 'CRITICAL',
      reason: `Integrity hash mismatch for ${cleanId}. Stored hash does not match computed hash.`,
      submittedPayload: { storedHash: proofCheck.storedHash, computedHash: proofCheck.computedHash },
    });
    return {
      status: 200,
      payload: {
        success: true,
        data: {
          valid: false,
          outcome: 'FAILED',
          failureCode: 'TAMPERED_DATA',
          reason: 'TAMPERING DETECTED: Receipt fields do not match the original cryptographic SHA-256/HMAC signature.',
          receiptId: cleanId,
          integrityValid: false,
          checkedAt: new Date().toISOString(),
        },
      },
    };
  }

  // Optional comparison if verifier typed claimed amount/rollNumber to catch altered printouts!
  if (expectedFields && typeof expectedFields === 'object') {
    const mismatches = [];
    if (expectedFields.amountPaid !== undefined && expectedFields.amountPaid !== '') {
      if (Number(expectedFields.amountPaid).toFixed(2) !== Number(receipt.amount_paid).toFixed(2)) {
        mismatches.push(`Amount mismatch (claimed: ${expectedFields.amountPaid}, official: ${Number(receipt.amount_paid).toFixed(2)})`);
      }
    }
    if (expectedFields.rollNumber && String(expectedFields.rollNumber).trim().toUpperCase() !== String(receipt.roll_number).trim().toUpperCase()) {
      mismatches.push(`Roll number mismatch (claimed: ${expectedFields.rollNumber}, official: ${receipt.roll_number})`);
    }
    if (mismatches.length > 0) {
      const reason = `Printed/submitted receipt details were altered: ${mismatches.join('; ')}`;
      const rec = await query(
        `INSERT INTO verification_requests (verification_type, receipt_id, state, verified, integrity_valid, outcome, reason, verified_by, verifier_ip)
         VALUES ($1, $2, 'done', FALSE, FALSE, 'FAILED', $3, $4, $5)
         RETURNING id`,
        [verificationType, cleanId, reason, req?.user?.id || null, ip]
      );
      await logFailedVerification({
        req,
        verificationRequestId: rec.rows[0].id,
        verificationType,
        submittedReceiptId: cleanId,
        failureCode: 'ALTERED_DOCUMENT_VALUES',
        severity: 'CRITICAL',
        reason,
        submittedPayload: expectedFields,
      });
      return {
        status: 200,
        payload: {
          success: true,
          data: {
            valid: false,
            outcome: 'FAILED',
            failureCode: 'ALTERED_DOCUMENT_VALUES',
            reason,
            receiptId: cleanId,
            checkedAt: new Date().toISOString(),
          },
        },
      };
    }
  }

  // Check revocation
  if (receipt.status === 'REVOKED') {
    const rec = await query(
      `INSERT INTO verification_requests (verification_type, receipt_id, state, verified, integrity_valid, outcome, reason, verified_by, verifier_ip)
       VALUES ($1, $2, 'done', FALSE, TRUE, 'FAILED', 'Receipt has been revoked by the issuer.', $3, $4)
       RETURNING id`,
      [verificationType, cleanId, req?.user?.id || null, ip]
    );
    await logFailedVerification({
      req,
      verificationRequestId: rec.rows[0].id,
      verificationType,
      submittedReceiptId: cleanId,
      failureCode: 'REVOKED_RECEIPT',
      severity: 'HIGH',
      reason: `Receipt ${cleanId} was revoked by the issuing department.`,
    });
    return {
      status: 200,
      payload: {
        success: true,
        data: {
          valid: false,
          outcome: 'FAILED',
          failureCode: 'REVOKED_RECEIPT',
          reason: 'This fee receipt has been REVOKED by the issuing authority.',
          receiptId: cleanId,
          checkedAt: new Date().toISOString(),
        },
      },
    };
  }

  // Check expiration
  if (receipt.status === 'EXPIRED' || new Date(receipt.expires_at).getTime() < Date.now()) {
    const rec = await query(
      `INSERT INTO verification_requests (verification_type, receipt_id, state, verified, integrity_valid, outcome, reason, verified_by, verifier_ip)
       VALUES ($1, $2, 'done', FALSE, TRUE, 'FAILED', 'Receipt has expired.', $3, $4)
       RETURNING id`,
      [verificationType, cleanId, req?.user?.id || null, ip]
    );
    await logFailedVerification({
      req,
      verificationRequestId: rec.rows[0].id,
      verificationType,
      submittedReceiptId: cleanId,
      failureCode: 'EXPIRED_RECEIPT',
      severity: 'MEDIUM',
      reason: `Receipt ${cleanId} expired on ${new Date(receipt.expires_at).toISOString().slice(0, 10)}.`,
    });
    return {
      status: 200,
      payload: {
        success: true,
        data: {
          valid: false,
          outcome: 'FAILED',
          failureCode: 'EXPIRED_RECEIPT',
          reason: `This fee receipt expired on ${new Date(receipt.expires_at).toISOString().slice(0, 10)}.`,
          receiptId: cleanId,
          checkedAt: new Date().toISOString(),
        },
      },
    };
  }

  // Valid receipt!
  await query(
    `INSERT INTO verification_requests (verification_type, receipt_id, cred_def_id, state, verified, integrity_valid, outcome, reason, revealed_attributes, verified_by, verifier_ip)
     VALUES ($1, $2, $3, 'done', TRUE, TRUE, 'VALID', 'Receipt integrity hash and institutional record verified.', $4::jsonb, $5, $6)`,
    [
      verificationType,
      cleanId,
      receipt.cred_def_id || null,
      JSON.stringify({
        receiptId: receipt.receipt_id,
        studentName: receipt.student_name,
        rollNumber: receipt.roll_number,
        department: receipt.department,
        feeType: receipt.fee_type,
        academicYear: receipt.academic_year,
        amountPaid: Number(receipt.amount_paid).toFixed(2),
        currency: receipt.currency,
        paymentDate: formatDateOnly(receipt.payment_date),
        status: receipt.status,
      }),
      req?.user?.id || null,
      ip,
    ]
  );

  return {
    status: 200,
    payload: {
      success: true,
      data: {
        valid: true,
        outcome: 'VALID',
        integrityValid: true,
        receipt: {
          receiptId: receipt.receipt_id,
          studentName: receipt.student_name,
          rollNumber: receipt.roll_number,
          department: receipt.department,
          feeType: receipt.fee_type,
          academicYear: receipt.academic_year,
          amountPaid: Number(receipt.amount_paid).toFixed(2),
          currency: receipt.currency,
          paymentDate: formatDateOnly(receipt.payment_date),
          paymentRef: receipt.payment_ref,
          status: receipt.status,
          ssiStatus: receipt.ssi_status,
          issuerDid: receipt.issuer_did,
          credDefId: receipt.cred_def_id,
          expiresAt: receipt.expires_at,
          integrityHash: receipt.integrity_hash,
        },
        checkedAt: new Date().toISOString(),
      },
    },
  };
}

// Public QR Deep-Link Verification Endpoint (used by /verify?receiptId=...)
router.get('/public/receipt/:receiptId', optionalAuth, async (req, res, next) => {
  try {
    const result = await performReceiptVerification({
      receiptId: req.params.receiptId,
      verificationType: 'RECEIPT_QR',
      req,
    });
    res.status(result.status).json(result.payload);
  } catch (err) {
    next(err);
  }
});

// Authenticated Receipt ID / Claimed-Values Integrity Check
router.post('/verify-receipt', authenticate, requirePermission('verification:receipt'), async (req, res, next) => {
  try {
    const { receiptId, amountPaid, rollNumber, verificationType = 'RECEIPT_ID' } = req.body || {};
    const expectedFields = amountPaid !== undefined || rollNumber !== undefined ? { amountPaid, rollNumber } : null;
    const result = await performReceiptVerification({
      receiptId,
      expectedFields,
      verificationType,
      req,
    });
    res.status(result.status).json(result.payload);
  } catch (err) {
    next(err);
  }
});

// Step 4: Create SSI Proof Request (eidStack POST /verification/createproofRequest)
router.post('/proof-request', authenticate, requirePermission('verification:proof'), async (req, res, next) => {
  try {
    const { credDefId, attributes, predicates = [], comment = '' } = req.body || {};
    if (!credDefId || !Array.isArray(attributes) || attributes.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'credDefId and at least one attribute name are required.',
      });
    }

    const validPredicates = (predicates || []).filter((p) => p && p.name && ['>=', '<=', '>', '<'].includes(p.pType) && p.pValue !== '' && p.pValue !== undefined);

    const apiRes = await eidstack.createProofRequest({
      credDefId,
      attributes,
      predicates: validPredicates,
      comment,
    });

    const data = apiRes?.data || {};
    const qrDataUrl = data.shortUrl ? await generateQrDataUrl(data.shortUrl) : null;

    await query(
      `INSERT INTO verification_requests (
         proof_record_id, verification_type, cred_def_id, requested_attributes,
         requested_predicates, comment, short_url, invitation_url, out_of_band_id,
         state, outcome, verified_by, verifier_ip
       ) VALUES ($1,'SSI_PROOF',$2,$3::jsonb,$4::jsonb,$5,$6,$7,$8,$9,'PENDING',$10,$11)`,
      [
        data.proofRecordId || null,
        credDefId,
        JSON.stringify(attributes),
        JSON.stringify(validPredicates),
        comment || null,
        data.shortUrl || null,
        data.invitationUrl || null,
        data.outOfBandId || null,
        data.state || 'request-sent',
        req.user.id,
        getClientIp(req),
      ]
    );

    await logAudit({
      req,
      action: 'SSI_PROOF_REQUEST_CREATED',
      entityType: 'proof_request',
      entityId: data.proofRecordId,
      details: { credDefId, attributeCount: attributes.length, predicateCount: validPredicates.length },
    });

    res.status(201).json({
      success: true,
      data: { ...data, qrDataUrl },
    });
  } catch (err) {
    next(err);
  }
});

// Step 4: Poll Proof Status (eidStack GET /verification/proofStatus?proofRecordId=...)
// Enforces PDF 1 rule: Accept ONLY when BOTH verified === true AND issuerTrusted === true!
router.get('/proof-status', authenticate, requirePermission('verification:proof'), async (req, res, next) => {
  try {
    const { proofRecordId } = req.query;
    if (!proofRecordId) {
      return res.status(400).json({ success: false, message: 'proofRecordId query param is required.' });
    }

    const apiRes = await eidstack.getProofStatus(String(proofRecordId));
    const d = apiRes?.data || {};

    let outcome = 'PENDING';
    let accepted = false;
    if (d.state === 'done') {
      if (d.verified === true && d.issuerTrusted === true) {
        outcome = 'VALID';
        accepted = true;
      } else if (d.verified === true && d.issuerTrusted === false) {
        outcome = 'UNTRUSTED_ISSUER';
      } else {
        outcome = 'FAILED';
      }
    } else if (d.state === 'abandoned') {
      outcome = 'ABANDONED';
    }

    const existing = await query(
      `SELECT id, outcome FROM verification_requests WHERE proof_record_id = $1`,
      [String(proofRecordId)]
    );

    await query(
      `UPDATE verification_requests
       SET state = $1,
           verified = $2,
           issuer_trusted = $3,
           assurance = $4,
           reason = $5,
           revealed_attributes = $6::jsonb,
           outcome = $7,
           updated_at = NOW()
       WHERE proof_record_id = $8`,
      [
        d.state || 'request-sent',
        typeof d.verified === 'boolean' ? d.verified : null,
        typeof d.issuerTrusted === 'boolean' ? d.issuerTrusted : null,
        d.assurance || null,
        d.reason || null,
        d.revealedAttributes ? JSON.stringify(d.revealedAttributes) : null,
        outcome,
        String(proofRecordId),
      ]
    );

    // Log failure/untrusted issuer once when transitioning from PENDING
    const prevOutcome = existing.rows[0]?.outcome;
    if (prevOutcome === 'PENDING' && ['UNTRUSTED_ISSUER', 'FAILED', 'ABANDONED'].includes(outcome)) {
      const failureCode =
        outcome === 'UNTRUSTED_ISSUER'
          ? 'UNTRUSTED_ISSUER'
          : outcome === 'ABANDONED'
            ? 'DECLINED_PROOF'
            : 'INVALID_CRYPTO_PROOF';
      const severity = outcome === 'FAILED' ? 'CRITICAL' : outcome === 'UNTRUSTED_ISSUER' ? 'HIGH' : 'LOW';
      await logFailedVerification({
        req,
        verificationRequestId: existing.rows[0]?.id || null,
        verificationType: 'SSI_PROOF',
        proofRecordId: String(proofRecordId),
        failureCode,
        severity,
        reason: d.reason || (outcome === 'UNTRUSTED_ISSUER'
          ? 'Credential is cryptographically valid, but issuer is NOT in the IDS trust registry.'
          : outcome === 'ABANDONED'
            ? 'Holder declined or abandoned the proof request.'
            : 'Cryptographic proof verification failed.'),
        submittedPayload: d,
      });
    }

    res.json({
      success: true,
      data: { ...d, outcome, accepted },
    });
  } catch (err) {
    next(err);
  }
});

// Verification history
router.get('/history', authenticate, requirePermission('verification:receipt', 'verification:proof'), async (req, res, next) => {
  try {
    const { outcome, type } = req.query;
    const conds = [];
    const params = [];
    if (outcome) {
      params.push(String(outcome).toUpperCase());
      conds.push(`vr.outcome = $${params.length}`);
    }
    if (type) {
      params.push(String(type).toUpperCase());
      conds.push(`vr.verification_type = $${params.length}`);
    }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    const result = await query(
      `SELECT vr.*, u.email AS verifier_email
       FROM verification_requests vr
       LEFT JOIN users u ON u.id = vr.verified_by
       ${where}
       ORDER BY vr.created_at DESC
       LIMIT 150`,
      params
    );
    res.json({ success: true, data: { items: result.rows, total: result.rowCount } });
  } catch (err) {
    next(err);
  }
});

// Failed Verification & Fraud Records
router.get('/failed', authenticate, requirePermission('verification:failed_logs'), async (req, res, next) => {
  try {
    const { failureCode, severity } = req.query;
    const conds = [];
    const params = [];
    if (failureCode) {
      params.push(String(failureCode).toUpperCase());
      conds.push(`fv.failure_code = $${params.length}`);
    }
    if (severity) {
      params.push(String(severity).toUpperCase());
      conds.push(`fv.severity = $${params.length}`);
    }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    const result = await query(
      `SELECT fv.*, u.email AS checked_by_email
       FROM failed_verifications fv
       LEFT JOIN users u ON u.id = fv.checked_by
       ${where}
       ORDER BY fv.created_at DESC
       LIMIT 200`,
      params
    );
    res.json({ success: true, data: { items: result.rows, total: result.rowCount } });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
