const express = require('express');
const crypto = require('crypto');
const { query, withTransaction } = require('../db/pool');
const { authenticate } = require('../middleware/auth');
const { requirePermission } = require('../middleware/rbac');
const { generatePaymentRef } = require('../services/cryptoService');
const { createReceiptForPayment, issueOobOfferForReceipt } = require('../services/receiptService');
const { generateQrDataUrl } = require('../services/qrService');
const { logAudit } = require('../services/auditService');

const router = express.Router();

// Fee catalog (all authenticated users)
router.get('/catalog', authenticate, async (req, res, next) => {
  try {
    const result = await query(
      `SELECT id, code, name, description, amount, currency, academic_year, is_active
       FROM fee_catalog WHERE is_active = TRUE ORDER BY id`
    );
    res.json({ success: true, data: { items: result.rows } });
  } catch (err) {
    next(err);
  }
});

// List payments (students see own, issuer/admin see all)
router.get('/', authenticate, async (req, res, next) => {
  try {
    const canViewAll = (req.user.permissions || []).includes('receipt:read_all');
    const result = canViewAll
      ? await query(
          `SELECT p.*, u.full_name AS student_name, u.roll_number, u.email AS student_email,
                  r.receipt_id, r.ssi_status
           FROM payments p
           JOIN users u ON u.id = p.student_id
           LEFT JOIN receipts r ON r.payment_id = p.id
           ORDER BY p.created_at DESC
           LIMIT 100`
        )
      : await query(
          `SELECT p.*, u.full_name AS student_name, u.roll_number, u.email AS student_email,
                  r.receipt_id, r.ssi_status
           FROM payments p
           JOIN users u ON u.id = p.student_id
           LEFT JOIN receipts r ON r.payment_id = p.id
           WHERE p.student_id = $1
           ORDER BY p.created_at DESC
           LIMIT 100`,
          [req.user.id]
        );

    res.json({ success: true, data: { items: result.rows } });
  } catch (err) {
    next(err);
  }
});

// Student pays fee -> backend validation -> confirm payment -> auto-generate receipt -> optional SSI OOB offer
router.post('/pay', authenticate, requirePermission('student:pay', 'issuance:single'), async (req, res, next) => {
  try {
    const {
      feeCatalogId,
      customFeeType,
      customAmount,
      academicYear = '2026-27',
      semester = 'Sem VI',
      paymentMethod = 'UPI',
      idempotencyKey,
      studentId: targetStudentId,
    } = req.body || {};

    const allowedMethods = new Set(['UPI', 'CARD', 'NET_BANKING', 'CHALLAN', 'CASH']);
    if (!allowedMethods.has(paymentMethod)) {
      return res.status(400).json({ success: false, message: 'Invalid payment method.' });
    }

    // Duplicate submission protection via idempotencyKey
    if (idempotencyKey) {
      const existingByIdem = await query(
        `SELECT p.*, r.receipt_id, r.verify_url, r.short_url, r.ssi_status
         FROM payments p LEFT JOIN receipts r ON r.payment_id = p.id
         WHERE p.idempotency_key = $1`,
        [String(idempotencyKey)]
      );
      if (existingByIdem.rowCount > 0) {
        return res.status(200).json({
          success: true,
          duplicatePrevented: true,
          message: 'Payment already processed; returning existing receipt.',
          data: {
            payment: existingByIdem.rows[0],
            receiptId: existingByIdem.rows[0].receipt_id,
          },
        });
      }
    }

    // Resolve student (only issuer/admin may record payment on behalf of another student)
    const canActForOthers = ['admin', 'issuer'].includes(req.user.role);
    const resolvedStudentId = canActForOthers && targetStudentId ? targetStudentId : req.user.id;
    const studentRes = await query(
      `SELECT id, full_name, email, roll_number, department FROM users WHERE id = $1`,
      [resolvedStudentId]
    );
    if (studentRes.rowCount === 0) {
      return res.status(404).json({ success: false, message: 'Student account not found.' });
    }
    const student = studentRes.rows[0];

    // Resolve fee item & authoritative amount from database (never trust client-supplied catalog amount!)
    let feeType = '';
    let amount = 0;
    let resolvedAcademicYear = academicYear;
    let resolvedCatalogId = null;

    if (feeCatalogId) {
      const feeRes = await query(
        `SELECT id, name, amount, academic_year FROM fee_catalog WHERE id = $1 AND is_active = TRUE`,
        [Number(feeCatalogId)]
      );
      if (feeRes.rowCount === 0) {
        return res.status(404).json({ success: false, message: 'Selected fee item not found.' });
      }
      resolvedCatalogId = feeRes.rows[0].id;
      feeType = feeRes.rows[0].name;
      amount = Number(feeRes.rows[0].amount);
      resolvedAcademicYear = feeRes.rows[0].academic_year;
    } else if (customFeeType && Number(customAmount) > 0 && canActForOthers) {
      feeType = String(customFeeType).trim();
      amount = Number(customAmount);
    } else {
      return res.status(400).json({ success: false, message: 'Please select a valid fee item from the catalog.' });
    }

    const paymentRef = generatePaymentRef('PAY');
    const gatewayTxnId = `${paymentMethod}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;

    // Atomic transaction: confirm payment + generate tamper-evident receipt
    const { payment, receipt } = await withTransaction(async (client) => {
      const payRes = await client.query(
        `INSERT INTO payments (
           payment_ref, idempotency_key, student_id, fee_catalog_id, fee_type,
           academic_year, semester, amount, currency, payment_method,
           payment_status, gateway_txn_id, confirmed_by
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'INR',$9,'confirmed',$10,$11)
         RETURNING *`,
        [
          paymentRef,
          idempotencyKey ? String(idempotencyKey) : null,
          student.id,
          resolvedCatalogId,
          feeType,
          resolvedAcademicYear,
          semester,
          amount,
          paymentMethod,
          gatewayTxnId,
          canActForOthers ? req.user.id : null,
        ]
      );
      const createdPayment = payRes.rows[0];
      const createdReceipt = await createReceiptForPayment(client, {
        payment: createdPayment,
        student,
        issuedByUserId: req.user.id,
      });
      return { payment: createdPayment, receipt: createdReceipt };
    });

    // Attempt automatic eidStack OOB credential issuance (non-fatal if eidStack is not yet configured)
    let ssiResult = { issued: false, reason: 'NOT_ATTEMPTED' };
    let finalReceipt = receipt;
    try {
      ssiResult = await issueOobOfferForReceipt(receipt);
      if (ssiResult.issued && ssiResult.receipt) {
        finalReceipt = ssiResult.receipt;
      }
    } catch (ssiErr) {
      console.warn('[Auto SSI Issuance] Deferred:', ssiErr.message);
      ssiResult = { issued: false, reason: ssiErr.errorCode || 'SSI_ERROR', message: ssiErr.message };
    }

    const verifyQr = await generateQrDataUrl(finalReceipt.verify_url);
    const walletQr = finalReceipt.short_url ? await generateQrDataUrl(finalReceipt.short_url) : null;

    await logAudit({
      req,
      action: 'PAYMENT_CONFIRMED_RECEIPT_ISSUED',
      entityType: 'receipt',
      entityId: finalReceipt.receipt_id,
      details: {
        paymentRef,
        amount,
        feeType,
        ssiIssued: ssiResult.issued,
      },
    });

    res.status(201).json({
      success: true,
      message: ssiResult.issued
        ? 'Payment confirmed, receipt generated, and SSI credential offer issued!'
        : 'Payment confirmed and tamper-evident digital fee receipt generated.',
      data: {
        payment,
        receipt: finalReceipt,
        verifyQr,
        walletQr,
        ssi: ssiResult,
      },
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
