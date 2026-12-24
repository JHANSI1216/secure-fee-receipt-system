const express = require('express');
const { query, withTransaction } = require('../db/pool');
const { authenticate } = require('../middleware/auth');
const { requirePermission } = require('../middleware/rbac');
const { generatePaymentRef, formatDateOnly } = require('../services/cryptoService');
const { createReceiptForPayment, issueOobOfferForReceipt } = require('../services/receiptService');
const { generateQrDataUrl } = require('../services/qrService');
const { renderTemplateHtml } = require('../services/templateService');
const eidstack = require('../services/eidstackClient');
const { logAudit } = require('../services/auditService');

const router = express.Router();

// List receipts (students see own, issuer/admin/verifier see all)
router.get('/', authenticate, async (req, res, next) => {
  try {
    const canViewAll =
      (req.user.permissions || []).includes('receipt:read_all') ||
      req.user.role === 'verifier';
    const { search, status, ssiStatus } = req.query;
    const conds = [];
    const params = [];

    if (!canViewAll) {
      params.push(req.user.id);
      conds.push(`r.student_id = $${params.length}`);
    }
    if (status) {
      params.push(String(status).toUpperCase());
      conds.push(`r.status = $${params.length}`);
    }
    if (ssiStatus) {
      params.push(String(ssiStatus));
      conds.push(`r.ssi_status = $${params.length}`);
    }
    if (search) {
      params.push(`%${String(search).trim()}%`);
      conds.push(`(r.receipt_id ILIKE $${params.length} OR r.student_name ILIKE $${params.length} OR r.roll_number ILIKE $${params.length} OR r.payment_ref ILIKE $${params.length})`);
    }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';

    const result = await query(
      `SELECT r.*, t.template_name
       FROM receipts r
       LEFT JOIN receipt_templates t ON t.id = r.template_id
       ${where}
       ORDER BY r.created_at DESC
       LIMIT 150`,
      params
    );

    res.json({ success: true, data: { items: result.rows, total: result.rowCount } });
  } catch (err) {
    next(err);
  }
});

// Get list of students for issuer dropdown
router.get('/students', authenticate, requirePermission('issuance:single'), async (req, res, next) => {
  try {
    const result = await query(
      `SELECT u.id, u.full_name, u.email, u.roll_number, u.department
       FROM users u
       JOIN roles r ON r.id = u.role_id
       WHERE r.name = 'student' AND u.is_active = TRUE
       ORDER BY u.full_name ASC`
    );
    res.json({ success: true, data: { items: result.rows } });
  } catch (err) {
    next(err);
  }
});

// List issued credentials directly from eidStack GET /issuance/issued-credentials
router.get('/eidstack/issued', authenticate, requirePermission('issuance:single', 'schema:read'), async (req, res, next) => {
  try {
    const { page = 1, limit = 20, status = '' } = req.query;
    const resp = await eidstack.listIssuedCredentials({ page, limit, status });
    res.json(resp);
  } catch (err) {
    next(err);
  }
});

// Step 3: Poll eidStack GET /issuance/offerStatus?credentialExchangeId=...
router.get('/offer-status', authenticate, async (req, res, next) => {
  try {
    const { credentialExchangeId } = req.query;
    if (!credentialExchangeId) {
      return res.status(400).json({ success: false, message: 'credentialExchangeId query param is required.' });
    }
    const resp = await eidstack.getOfferStatus(String(credentialExchangeId));
    const state = resp?.data?.state;

    // Sync state into local receipts table
    if (state) {
      const receiptStatus = state === 'done' ? 'ACCEPTED' : undefined;
      if (receiptStatus) {
        await query(
          `UPDATE receipts SET ssi_status = $1, status = $2, updated_at = NOW() WHERE credential_exchange_id = $3`,
          [state, receiptStatus, String(credentialExchangeId)]
        );
      } else {
        await query(
          `UPDATE receipts SET ssi_status = $1, updated_at = NOW() WHERE credential_exchange_id = $2`,
          [state, String(credentialExchangeId)]
        );
      }
    }

    res.json(resp);
  } catch (err) {
    next(err);
  }
});

// Get single receipt detail with QR codes & rendered HTML preview
router.get('/:receiptId', authenticate, async (req, res, next) => {
  try {
    const { receiptId } = req.params;
    const result = await query(
      `SELECT r.*, t.template_name, t.template_content
       FROM receipts r
       LEFT JOIN receipt_templates t ON t.id = r.template_id
       WHERE r.receipt_id = $1`,
      [receiptId]
    );
    if (result.rowCount === 0) {
      return res.status(404).json({ success: false, message: 'Receipt not found.' });
    }
    const receipt = result.rows[0];
    const canViewAll =
      (req.user.permissions || []).includes('receipt:read_all') ||
      req.user.role === 'verifier';
    if (!canViewAll && receipt.student_id !== req.user.id) {
      return res.status(403).json({ success: false, message: 'You are not authorized to view this receipt.' });
    }

    const templateVars = {
      ...(receipt.attributes_json || {}),
      receiptId: receipt.receipt_id,
      paymentRef: receipt.payment_ref,
      studentName: receipt.student_name,
      rollNumber: receipt.roll_number,
      department: receipt.department,
      academicYear: receipt.academic_year,
      feeType: receipt.fee_type,
      amountPaid: Number(receipt.amount_paid).toFixed(2),
      paymentDate: formatDateOnly(receipt.payment_date),
      status: receipt.status,
    };

    const renderedHtml = receipt.template_content
      ? renderTemplateHtml(receipt.template_content, templateVars)
      : null;

    const [verifyQr, walletQr] = await Promise.all([
      generateQrDataUrl(receipt.verify_url),
      receipt.short_url ? generateQrDataUrl(receipt.short_url) : Promise.resolve(null),
    ]);

    const { template_content, ...safeReceipt } = receipt;
    res.json({
      success: true,
      data: { receipt: safeReceipt, renderedHtml, verifyQr, walletQr },
    });
  } catch (err) {
    next(err);
  }
});

// Issuer: Issue a brand-new Fee Receipt + optional direct eidStack OOB offer
router.post('/issue', authenticate, requirePermission('issuance:single'), async (req, res, next) => {
  try {
    const {
      studentId,
      studentName,
      rollNumber,
      department,
      email,
      feeType,
      academicYear = '2026-27',
      amount,
      paymentMethod = 'UPI',
      paymentRef,
      schemaId,
      credDefId,
      templateId,
      comment,
      issueSsiOffer = true,
    } = req.body || {};

    if (!feeType || !Number(amount) || Number(amount) <= 0) {
      return res.status(400).json({ success: false, message: 'feeType and a positive amount are required.' });
    }

    let student;
    if (studentId) {
      const sRes = await query(`SELECT id, full_name, email, roll_number, department FROM users WHERE id = $1`, [studentId]);
      if (sRes.rowCount === 0) return res.status(404).json({ success: false, message: 'Student not found.' });
      student = sRes.rows[0];
    } else if (studentName && rollNumber) {
      student = {
        id: null,
        full_name: String(studentName).trim(),
        roll_number: String(rollNumber).trim().toUpperCase(),
        department: String(department || 'CSE (AIML)').trim(),
        email: email ? String(email).trim().toLowerCase() : null,
      };
    } else {
      return res.status(400).json({ success: false, message: 'Select a student or provide studentName and rollNumber.' });
    }

    const finalPaymentRef = paymentRef ? String(paymentRef).trim() : generatePaymentRef('PAY');

    // Duplicate check on payment_ref
    const dup = await query(`SELECT receipt_id FROM receipts WHERE payment_ref = $1`, [finalPaymentRef]);
    if (dup.rowCount > 0) {
      return res.status(409).json({
        success: false,
        error: 'DUPLICATE_RECEIPT',
        message: `A receipt (${dup.rows[0].receipt_id}) already exists for payment reference ${finalPaymentRef}.`,
      });
    }

    const receipt = await withTransaction(async (client) => {
      let paymentRow = {
        id: null,
        payment_ref: finalPaymentRef,
        fee_type: String(feeType).trim(),
        academic_year: String(academicYear).trim(),
        amount: Number(amount),
        currency: 'INR',
        paid_at: new Date(),
      };
      if (student.id) {
        const payRes = await client.query(
          `INSERT INTO payments
            (payment_ref, student_id, fee_type, academic_year, amount, currency, payment_method, payment_status, confirmed_by)
           VALUES ($1, $2, $3, $4, $5, 'INR', $6, 'confirmed', $7)
           RETURNING *`,
          [finalPaymentRef, student.id, paymentRow.fee_type, paymentRow.academic_year, paymentRow.amount, paymentMethod, req.user.id]
        );
        paymentRow = payRes.rows[0];
      }
      return createReceiptForPayment(client, {
        payment: paymentRow,
        student,
        issuedByUserId: req.user.id,
        templateId: templateId ? Number(templateId) : null,
        schemaId: schemaId || '',
        credDefId: credDefId || '',
      });
    });

    let ssiResult = { issued: false };
    let finalReceipt = receipt;
    if (issueSsiOffer) {
      ssiResult = await issueOobOfferForReceipt(receipt, { schemaId, credDefId, comment });
      if (ssiResult.issued && ssiResult.receipt) finalReceipt = ssiResult.receipt;
    }

    const [verifyQr, walletQr] = await Promise.all([
      generateQrDataUrl(finalReceipt.verify_url),
      finalReceipt.short_url ? generateQrDataUrl(finalReceipt.short_url) : Promise.resolve(null),
    ]);

    await logAudit({
      req,
      action: 'RECEIPT_ISSUED',
      entityType: 'receipt',
      entityId: finalReceipt.receipt_id,
      details: { paymentRef: finalPaymentRef, ssiIssued: ssiResult.issued, credDefId },
    });

    res.status(201).json({
      success: true,
      data: { receipt: finalReceipt, verifyQr, walletQr, ssi: ssiResult },
    });
  } catch (err) {
    next(err);
  }
});

// Direct generic eidStack OOB Offer (Step 3 with arbitrary schema attributes)
router.post('/oob-offer', authenticate, requirePermission('issuance:single'), async (req, res, next) => {
  try {
    const { credentialDefinitionId, schemaId, attributes, comment, category = 'education', autoAcceptCredential = true } = req.body || {};
    if (!credentialDefinitionId || !attributes || typeof attributes !== 'object') {
      return res.status(400).json({ success: false, message: 'credentialDefinitionId and attributes object are required.' });
    }
    const resp = await eidstack.createOobOffer({
      credentialDefinitionId,
      schemaId,
      attributes,
      comment,
      category,
      autoAcceptCredential,
    });
    const qrDataUrl = resp?.data?.shortUrl ? await generateQrDataUrl(resp.data.shortUrl) : null;

    await logAudit({
      req,
      action: 'EIDSTACK_OOB_OFFER_CREATED',
      entityType: 'credential_exchange',
      entityId: resp?.data?.credentialExchange?.id,
      details: { credentialDefinitionId, category },
    });

    res.status(201).json({
      success: true,
      data: { ...resp.data, qrDataUrl },
    });
  } catch (err) {
    next(err);
  }
});

// Retry / send SSI offer for an existing local receipt
router.post('/:receiptId/send-offer', authenticate, requirePermission('issuance:single'), async (req, res, next) => {
  try {
    const { receiptId } = req.params;
    const { schemaId, credDefId, comment } = req.body || {};
    const existing = await query(`SELECT * FROM receipts WHERE receipt_id = $1`, [receiptId]);
    if (existing.rowCount === 0) {
      return res.status(404).json({ success: false, message: 'Receipt not found.' });
    }
    const ssiResult = await issueOobOfferForReceipt(existing.rows[0], { schemaId, credDefId, comment });
    const walletQr = ssiResult?.receipt?.short_url ? await generateQrDataUrl(ssiResult.receipt.short_url) : null;

    await logAudit({
      req,
      action: 'RECEIPT_SSI_OFFER_SENT',
      entityType: 'receipt',
      entityId: receiptId,
      details: { issued: ssiResult.issued },
    });

    res.json({ success: true, data: { ...ssiResult, walletQr } });
  } catch (err) {
    next(err);
  }
});

// Revoke a receipt (marks status = REVOKED so verifier flags it immediately)
router.post('/:receiptId/revoke', authenticate, requirePermission('receipt:revoke'), async (req, res, next) => {
  try {
    const { receiptId } = req.params;
    const { reason = 'Revoked by issuer' } = req.body || {};
    const upd = await query(
      `UPDATE receipts SET status = 'REVOKED', updated_at = NOW() WHERE receipt_id = $1 RETURNING *`,
      [receiptId]
    );
    if (upd.rowCount === 0) {
      return res.status(404).json({ success: false, message: 'Receipt not found.' });
    }
    await logAudit({
      req,
      action: 'RECEIPT_REVOKED',
      entityType: 'receipt',
      entityId: receiptId,
      details: { reason },
    });
    res.json({ success: true, message: 'Receipt revoked.', data: { receipt: upd.rows[0] } });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
