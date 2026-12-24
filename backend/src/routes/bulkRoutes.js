const express = require('express');
const { query } = require('../db/pool');
const { authenticate } = require('../middleware/auth');
const { requirePermission } = require('../middleware/rbac');
const { bulkUpload } = require('../middleware/upload');
const eidstack = require('../services/eidstackClient');
const { logAudit } = require('../services/auditService');

const router = express.Router();

// Generate sample CSV matching the Fee Receipt schema or custom attribute list
router.get('/sample-csv', authenticate, requirePermission('issuance:bulk'), (req, res) => {
  const { flowType = 'OOB', attributes } = req.query;
  const cols = attributes
    ? String(attributes).split(',').map((s) => s.trim()).filter(Boolean)
    : ['studentName', 'rollNumber', 'receiptId', 'feeType', 'academicYear', 'amountPaid', 'paymentDate', 'paymentRef', 'department', 'status'];

  const header = [...cols, flowType === 'ConnectionId' ? 'connectionId' : 'email'].join(',');
  const row1 = cols.map((c) => {
    const sample = {
      studentName: 'K. Suma Sri',
      rollNumber: '23B-CSM-001',
      receiptId: 'RCPT-2026-BULK01',
      feeType: 'Tuition Fee',
      academicYear: '2026-27',
      amountPaid: '45000.00',
      paymentDate: '2026-12-24',
      paymentRef: 'PAY-BULK-001',
      department: 'CSE (AIML)',
      status: 'ISSUED',
    };
    return sample[c] || `sample_${c}_1`;
  });
  row1.push(flowType === 'ConnectionId' ? 'conn-id-replace-me' : 'student@college.edu');

  const csv = `${header}\n${row1.join(',')}\n`;
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="fee-receipts-bulk-sample.csv"');
  res.send(csv);
});

// Upload CSV/Excel for bulk issuance (POST /issuance/bulk/upload)
router.post('/upload', authenticate, requirePermission('issuance:bulk'), bulkUpload.single('file'), async (req, res, next) => {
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

// List bulk jobs (GET /issuance/bulk/jobs)
router.get('/jobs', authenticate, requirePermission('issuance:bulk'), async (req, res, next) => {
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

// Poll single job status (GET /issuance/bulk/jobs/{jobId})
router.get('/jobs/:jobId', authenticate, requirePermission('issuance:bulk'), async (req, res, next) => {
  try {
    const { jobId } = req.params;
    const resp = await eidstack.getBulkJobStatus(jobId);
    const d = resp?.data;
    if (d) {
      await query(
        `UPDATE bulk_jobs
         SET status = $1, total_rows = $2, processed_count = $3, success_count = $4,
             failed_count = $5, email_counts = $6::jsonb, started_at = $7, completed_at = $8, updated_at = NOW()
         WHERE job_id = $9`,
        [
          d.status || 'pending',
          Number(d.totalRows || 0),
          Number(d.processedCount || 0),
          Number(d.successCount || 0),
          Number(d.failedCount || 0),
          JSON.stringify(d.emailCounts || {}),
          d.startedAt || null,
          d.completedAt || null,
          jobId,
        ]
      );
    }
    res.json(resp);
  } catch (err) {
    next(err);
  }
});

// Live SSE progress stream proxy (keeps EIDSTACK_API_KEY strictly on server!)
router.get('/jobs/:jobId/progress', authenticate, requirePermission('issuance:bulk'), async (req, res, next) => {
  try {
    const { jobId } = req.params;
    const upstream = await eidstack.streamBulkJobProgress(jobId);

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const reader = upstream.body?.getReader();
    if (!reader) {
      res.write(`data: ${JSON.stringify({ error: 'Upstream stream unavailable' })}\n\n`);
      return res.end();
    }

    const decoder = new TextDecoder();
    let closed = false;
    req.on('close', () => {
      closed = true;
      reader.cancel().catch(() => {});
    });

    while (!closed) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        res.write(decoder.decode(value, { stream: true }));
      }
    }
    res.end();
  } catch (err) {
    if (!res.headersSent) {
      return next(err);
    }
    res.write(`data: ${JSON.stringify({ error: err.message })}\n\n`);
    res.end();
  }
});

// Row-by-row details (GET /issuance/bulk/jobs/{jobId}/details)
router.get('/jobs/:jobId/details', authenticate, requirePermission('issuance:bulk'), async (req, res, next) => {
  try {
    const resp = await eidstack.getBulkJobDetails(req.params.jobId);
    res.json(resp);
  } catch (err) {
    next(err);
  }
});

// Export CSV results (GET /issuance/bulk/jobs/{jobId}/export)
router.get('/jobs/:jobId/export', authenticate, requirePermission('issuance:bulk'), async (req, res, next) => {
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

// Retry failed rows (POST /issuance/bulk/jobs/{jobId}/retry)
router.post('/jobs/:jobId/retry', authenticate, requirePermission('issuance:bulk'), async (req, res, next) => {
  try {
    const resp = await eidstack.retryBulkJob(req.params.jobId);
    await logAudit({ req, action: 'BULK_JOB_RETRY', entityType: 'bulk_job', entityId: req.params.jobId });
    res.json(resp);
  } catch (err) {
    next(err);
  }
});

// Cancel active job (DELETE /issuance/bulk/jobs/{jobId})
router.delete('/jobs/:jobId', authenticate, requirePermission('issuance:bulk'), async (req, res, next) => {
  try {
    const resp = await eidstack.cancelBulkJob(req.params.jobId);
    await query(`UPDATE bulk_jobs SET status = 'cancelled', updated_at = NOW() WHERE job_id = $1`, [req.params.jobId]);
    await logAudit({ req, action: 'BULK_JOB_CANCELLED', entityType: 'bulk_job', entityId: req.params.jobId });
    res.json(resp);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
