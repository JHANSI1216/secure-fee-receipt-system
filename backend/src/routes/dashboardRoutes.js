const express = require('express');
const { query } = require('../db/pool');
const { authenticate } = require('../middleware/auth');
const eidstack = require('../services/eidstackClient');

const router = express.Router();

router.get('/', authenticate, async (req, res, next) => {
  try {
    const role = req.user.role;
    const data = { role, eidstackConfigured: eidstack.isConfigured('any') };

    if (role === 'admin' || role === 'issuer') {
      const [receiptStats, paymentStats, schemaCount, credDefCount, bulkCount, tplCount, verifStats] = await Promise.all([
        query(`
          SELECT
            COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE ssi_status = 'done')::int AS accepted_in_wallet,
            COUNT(*) FILTER (WHERE ssi_status = 'offer-sent')::int AS pending_wallet,
            COUNT(*) FILTER (WHERE status = 'REVOKED')::int AS revoked,
            COALESCE(SUM(amount_paid), 0)::numeric(14,2) AS total_amount
          FROM receipts
        `),
        query(`
          SELECT
            COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE payment_status = 'confirmed')::int AS confirmed,
            COUNT(*) FILTER (WHERE payment_status = 'pending')::int AS pending
          FROM payments
        `),
        query(`SELECT COUNT(*)::int AS total FROM schemas`),
        query(`SELECT COUNT(*)::int AS total FROM credential_definitions`),
        query(`SELECT COUNT(*)::int AS total FROM bulk_jobs`),
        query(`SELECT COUNT(*)::int AS total FROM receipt_templates`),
        query(`
          SELECT
            COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE outcome = 'VALID')::int AS valid,
            COUNT(*) FILTER (WHERE outcome = 'UNTRUSTED_ISSUER')::int AS untrusted,
            COUNT(*) FILTER (WHERE outcome = 'FAILED')::int AS failed
          FROM verification_requests
        `),
      ]);

      data.receipts = receiptStats.rows[0];
      data.payments = paymentStats.rows[0];
      data.schemasCount = schemaCount.rows[0].total;
      data.credDefsCount = credDefCount.rows[0].total;
      data.bulkJobsCount = bulkCount.rows[0].total;
      data.templatesCount = tplCount.rows[0].total;
      data.verifications = verifStats.rows[0];

      const recentReceipts = await query(
        `SELECT receipt_id, student_name, roll_number, fee_type, amount_paid, currency, status, ssi_status, payment_date, created_at
         FROM receipts ORDER BY created_at DESC LIMIT 6`
      );
      data.recentReceipts = recentReceipts.rows;
    }

    if (role === 'admin') {
      const [usersByRole, recentAudit, failedCount] = await Promise.all([
        query(`
          SELECT r.name AS role, COUNT(u.id)::int AS count
          FROM roles r LEFT JOIN users u ON u.role_id = r.id
          GROUP BY r.name ORDER BY r.name
        `),
        query(`SELECT id, user_email, user_role, action, status, created_at FROM audit_logs ORDER BY created_at DESC LIMIT 8`),
        query(`SELECT COUNT(*)::int AS total FROM failed_verifications`),
      ]);
      data.usersByRole = usersByRole.rows;
      data.recentAudit = recentAudit.rows;
      data.failedVerificationsCount = failedCount.rows[0].total;
    }

    if (role === 'verifier') {
      const [verifStats, failedByCode, recentChecks] = await Promise.all([
        query(`
          SELECT
            COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE outcome = 'VALID')::int AS valid,
            COUNT(*) FILTER (WHERE outcome = 'UNTRUSTED_ISSUER')::int AS untrusted,
            COUNT(*) FILTER (WHERE outcome = 'FAILED')::int AS failed,
            COUNT(*) FILTER (WHERE outcome = 'PENDING')::int AS pending,
            COUNT(*) FILTER (WHERE outcome = 'ABANDONED')::int AS abandoned
          FROM verification_requests
        `),
        query(`
          SELECT failure_code, COUNT(*)::int AS count
          FROM failed_verifications
          GROUP BY failure_code ORDER BY count DESC LIMIT 6
        `),
        query(`
          SELECT id, verification_type, receipt_id, proof_record_id, outcome, verified, issuer_trusted, assurance, created_at
          FROM verification_requests ORDER BY created_at DESC LIMIT 8
        `),
      ]);
      data.verifications = verifStats.rows[0];
      data.failedByCode = failedByCode.rows;
      data.recentChecks = recentChecks.rows;
    }

    if (role === 'student') {
      const [studentStats, recentReceipts, catalogCount] = await Promise.all([
        query(
          `SELECT
             COUNT(*)::int AS total_receipts,
             COALESCE(SUM(amount_paid), 0)::numeric(14,2) AS total_paid,
             COUNT(*) FILTER (WHERE ssi_status = 'done')::int AS in_wallet,
             COUNT(*) FILTER (WHERE ssi_status = 'offer-sent')::int AS pending_wallet
           FROM receipts WHERE student_id = $1`,
          [req.user.id]
        ),
        query(
          `SELECT receipt_id, fee_type, academic_year, amount_paid, currency, status, ssi_status, payment_date, created_at
           FROM receipts WHERE student_id = $1 ORDER BY created_at DESC LIMIT 6`,
          [req.user.id]
        ),
        query(`SELECT COUNT(*)::int AS total FROM fee_catalog WHERE is_active = TRUE`),
      ]);
      data.student = studentStats.rows[0];
      data.recentReceipts = recentReceipts.rows;
      data.availableFeesCount = catalogCount.rows[0].total;
    }

    res.json({ success: true, data });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
