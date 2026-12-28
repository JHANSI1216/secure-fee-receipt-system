const express = require('express');
const { query, withTransaction } = require('../db/pool');
const { authenticate } = require('../middleware/auth');
const { requirePermission } = require('../middleware/rbac');
const { bulkUpload } = require('../middleware/upload');
const { generatePaymentRef } = require('../services/cryptoService');
const { createReceiptForPayment, issueOobOfferForReceipt } = require('../services/receiptService');
const eidstack = require('../services/eidstackClient');
const { logAudit } = require('../services/auditService');

const router = express.Router();

function parseCsvText(csvText) {
  const lines = String(csvText || '')
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .filter((line) => line.trim() !== '');
  if (lines.length < 2) return { headers: [], rows: [] };

  const parseLine = (line) => {
    const cells = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === ',' && !inQuotes) {
        cells.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    cells.push(current.trim());
    return cells;
  };

  const headers = parseLine(lines[0]);
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const values = parseLine(lines[i]);
    const obj = {};
    headers.forEach((h, idx) => {
      obj[h] = values[idx] ?? '';
    });
    rows.push({ rowNumber: i, data: obj });
  }
  return { headers, rows };
}

// Download sample CSV for bulk receipt generation
router.get('/sample-csv', authenticate, requirePermission('issuance:bulk', 'issuance:single'), (req, res) => {
  const { mode = 'receipts' } = req.query;
  const csv =
    mode === 'eidstack'
      ? [
          'studentName,rollNumber,receiptId,feeType,academicYear,amountPaid,paymentDate,paymentRef,department,status,email',
          'K. Suma Sri,23B-CSM-001,RCPT-2026-BULK01,Tuition Fee (Semester),2026-27,45000.00,2026-12-28,PAY-BULK-001,CSE (AIML),ISSUED,student@college.edu',
          'P. Girisha,23B-CSM-002,RCPT-2026-BULK02,Laboratory & Computing Fee,2026-27,5000.00,2026-12-28,PAY-BULK-002,CSE (AIML),ISSUED,girisha@college.edu',
        ].join('\n') + '\n'
      : [
          'studentName,rollNumber,department,feeType,academicYear,amountPaid,paymentMethod,email',
          'K. Suma Sri,23B-CSM-001,CSE (AIML),Tuition Fee (Semester),2026-27,45000,UPI,student@college.edu',
          'P. Girisha,23B-CSM-002,CSE (AIML),Laboratory & Computing Fee,2026-27,5000,UPI,girisha@college.edu',
        ].join('\n') + '\n';

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="bulk-fee-receipts-${mode}.csv"`);
  res.send(csv);
});

// Bulk Receipt Generation from CSV (creates receipts in PostgreSQL + optional eidStack OOB offers)
router.post('/local-csv', authenticate, requirePermission('issuance:bulk', 'issuance:single'), bulkUpload.single('file'), async (req, res, next) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'Please attach a .csv file.' });
    }
    if (!req.file.originalname.toLowerCase().endsWith('.csv')) {
      return res.status(400).json({ success: false, message: 'Please upload a .csv file for instant bulk receipt generation.' });
    }

    const { issueSsiOffer = 'false', credDefId = '', schemaId = '' } = req.body || {};
    const shouldIssueSsi = String(issueSsiOffer) === 'true';

    const { headers, rows } = parseCsvText(req.file.buffer.toString('utf8'));
    if (rows.length === 0) {
      return res.status(400).json({ success: false, message: 'CSV file must contain a header row and at least one data row.' });
    }
    if (rows.length > 2000) {
      return res.status(400).json({ success: false, message: 'Maximum 2,000 rows allowed per CSV upload.' });
    }

    const requiredCols = ['studentName', 'rollNumber', 'feeType', 'amountPaid'];
    const missingCols = requiredCols.filter((c) => !headers.includes(c));
    if (missingCols.length > 0) {
      return res.status(400).json({
        success: false,
        message: `Missing required CSV columns: ${missingCols.join(', ')}`,
      });
    }

    const validationErrors = [];
    for (const r of rows) {
      if (!r.data.studentName) validationErrors.push({ rowNumber: r.rowNumber, field: 'studentName', message: 'studentName is required' });
      if (!r.data.rollNumber) validationErrors.push({ rowNumber: r.rowNumber, field: 'rollNumber', message: 'rollNumber is required' });
      if (!r.data.feeType) validationErrors.push({ rowNumber: r.rowNumber, field: 'feeType', message: 'feeType is required' });
      const amt = Number(r.data.amountPaid);
      if (!amt || amt <= 0) validationErrors.push({ rowNumber: r.rowNumber, field: 'amountPaid', message: 'amountPaid must be a positive number' });
    }

    if (validationErrors.length > 0) {
      return res.status(400).json({
        success: false,
        error: 'CSV_VALIDATION_FAILED',
        message: 'CSV validation failed. Fix the highlighted rows and upload again.',
        details: { errors: validationErrors, errorCount: validationErrors.length },
      });
    }

    const createdReceipts = await withTransaction(async (client) => {
      const results = [];
      for (const r of rows) {
        const roll = String(r.data.rollNumber).trim().toUpperCase();
        const email = r.data.email ? String(r.data.email).trim().toLowerCase() : null;
        const userMatch = await client.query(
          `SELECT id, full_name, email, roll_number, department FROM users WHERE roll_number = $1 OR ($2::text IS NOT NULL AND email = $2) LIMIT 1`,
          [roll, email]
        );

        const student = userMatch.rowCount > 0
          ? userMatch.rows[0]
          : {
              id: null,
              full_name: String(r.data.studentName).trim(),
              roll_number: roll,
              department: String(r.data.department || 'CSE (AIML)').trim(),
              email,
            };

        const paymentRef = r.data.paymentRef ? String(r.data.paymentRef).trim() : generatePaymentRef('BULK');
        const amount = Number(r.data.amountPaid);
        const academicYear = String(r.data.academicYear || '2026-27').trim();
        const allowedMethods = new Set(['UPI', 'CARD', 'NET_BANKING', 'CHALLAN', 'CASH']);
        const method = allowedMethods.has(String(r.data.paymentMethod || '').toUpperCase())
          ? String(r.data.paymentMethod).toUpperCase()
          : 'UPI';

        let paymentRow = {
          id: null,
          payment_ref: paymentRef,
          fee_type: String(r.data.feeType).trim(),
          academic_year: academicYear,
          amount,
          currency: 'INR',
          paid_at: new Date(),
        };

        if (student.id) {
          const payRes = await client.query(
            `INSERT INTO payments
              (payment_ref, student_id, fee_type, academic_year, amount, currency, payment_method, payment_status, confirmed_by)
             VALUES ($1, $2, $3, $4, $5, 'INR', $6, 'confirmed', $7)
             RETURNING *`,
            [paymentRef, student.id, paymentRow.fee_type, academicYear, amount, method, req.user.id]
          );
          paymentRow = payRes.rows[0];
        }

        const receipt = await createReceiptForPayment(client, {
          payment: paymentRow,
          student,
          issuedByUserId: req.user.id,
          schemaId,
          credDefId,
        });
        results.push(receipt);
      }
      return results;
    });

    if (shouldIssueSsi && eidstack.isConfigured('issuance')) {
      for (let i = 0; i < createdReceipts.length; i++) {
        try {
          const ssiRes = await issueOobOfferForReceipt(createdReceipts[i], { schemaId, credDefId });
          if (ssiRes.issued && ssiRes.receipt) {
            createdReceipts[i] = ssiRes.receipt;
          }
        } catch {
          // Keep local receipt if SSI offer fails for a row
        }
      }
    }

    await logAudit({
      req,
      action: 'BULK_LOCAL_RECEIPTS_GENERATED',
      entityType: 'receipt',
      details: { fileName: req.file.originalname, count: createdReceipts.length, ssiRequested: shouldIssueSsi },
    });

    res.status(201).json({
      success: true,
      message: `Generated ${createdReceipts.length} fee receipts from ${req.file.originalname}.`,
      data: { count: createdReceipts.length, items: createdReceipts },
    });
  } catch (err) {
    next(err);
  }
});

// eidStack Bulk Upload (POST /issuance/bulk/upload)
router.post('/upload', authenticate, requirePermission('issuance:bulk', 'issuance:single'), bulkUpload.single('file'), async (req, res, next) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'Please attach a .csv, .xlsx, or .xls file.' });
    }
    const { credDefId, flowType = 'OOB', documentKey = '' } = req.body || {};
    if (!credDefId) {
      return res.status(400).json({ success: false, message: 'credDefId is required.' });
    }
    if (!['OOB', 'ConnectionId'].includes(flowType)) {
      return res.status(400).json({ success: false, message: 'flowType must be OOB or ConnectionId.' });
    }

    const resp = await eidstack.uploadBulkFile({
      fileBuffer: req.file.buffer,
      fileName: req.file.originalname,
      mimeType: req.file.mimetype,
      credDefId,
      flowType,
      documentKey,
    });

    const data = resp?.data || {};
    if (data.jobId) {
      await query(
        `INSERT INTO bulk_jobs (job_id, file_name, cred_def_id, flow_type, document_key, status, total_rows, created_by)
         VALUES ($1, $2, $3, $4, $5, 'pending', $6, $7)
         ON CONFLICT (job_id) DO NOTHING`,
        [data.jobId, req.file.originalname, credDefId, flowType, documentKey || null, Number(data.totalRows || 0), req.user.id]
      );
    }

    await logAudit({
      req,
      action: 'BULK_ISSUANCE_STARTED',
      entityType: 'bulk_job',
      entityId: data.jobId,
      details: { fileName: req.file.originalname, flowType, totalRows: data.totalRows },
    });

    res.status(201).json(resp);
  } catch (err) {
    next(err);
  }
});

router.get('/jobs', authenticate, requirePermission('issuance:bulk', 'issuance:single'), async (req, res, next) => {
  try {
    const { page = 1, limit = 20, status = '' } = req.query;
    if (!eidstack.isConfigured('read')) {
      const localRes = await query(`SELECT * FROM bulk_jobs ORDER BY created_at DESC LIMIT 50`);
      return res.json({
        success: true,
        source: 'local',
        eidstackConfigured: false,
        data: { items: localRes.rows, total: localRes.rowCount, page: 1, limit: 50 },
      });
    }
    const resp = await eidstack.listBulkJobs({ page, limit, status });
    res.json({ ...resp, source: 'eidstack', eidstackConfigured: true });
  } catch (err) {
    next(err);
  }
});

router.get('/jobs/:jobId', authenticate, requirePermission('issuance:bulk', 'issuance:single'), async (req, res, next) => {
  try {
    const resp = await eidstack.getBulkJobStatus(req.params.jobId);
    res.json(resp);
  } catch (err) {
    next(err);
  }
});

router.get('/jobs/:jobId/details', authenticate, requirePermission('issuance:bulk', 'issuance:single'), async (req, res, next) => {
  try {
    const resp = await eidstack.getBulkJobDetails(req.params.jobId);
    res.json(resp);
  } catch (err) {
    next(err);
  }
});

router.get('/jobs/:jobId/export', authenticate, requirePermission('issuance:bulk', 'issuance:single'), async (req, res, next) => {
  try {
    const { jobId } = req.params;
    const { text } = await eidstack.exportBulkJobCsv(jobId);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="bulk-results-${encodeURIComponent(jobId)}.csv"`);
    res.send(text);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
