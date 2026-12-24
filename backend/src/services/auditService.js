const { query } = require('../db/pool');

function getClientIp(req) {
  const fwd = req?.headers?.['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim();
  }
  return req?.ip || req?.socket?.remoteAddress || 'unknown';
}

async function logAudit({ req = null, user = null, action, entityType = null, entityId = null, status = 'SUCCESS', details = {} }) {
  try {
    const actor = user || req?.user || null;
    await query(
      `INSERT INTO audit_logs (user_id, user_email, user_role, action, entity_type, entity_id, status, details, ip_address)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9)`,
      [
        actor?.id || null,
        actor?.email || details?.email || null,
        actor?.role || null,
        action,
        entityType,
        entityId ? String(entityId) : null,
        status,
        JSON.stringify(details || {}),
        req ? getClientIp(req) : null,
      ]
    );
  } catch (err) {
    console.error('[AuditLog] Failed to record audit entry:', err.message);
  }
}

async function logFailedVerification({
  req = null,
  verificationRequestId = null,
  verificationType,
  submittedReceiptId = null,
  proofRecordId = null,
  failureCode,
  severity = 'HIGH',
  reason,
  submittedPayload = null,
}) {
  try {
    await query(
      `INSERT INTO failed_verifications
        (verification_request_id, verification_type, submitted_receipt_id, proof_record_id, failure_code, severity, reason, submitted_payload, checked_by, ip_address, user_agent)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11)`,
      [
        verificationRequestId,
        verificationType,
        submittedReceiptId ? String(submittedReceiptId).slice(0, 120) : null,
        proofRecordId ? String(proofRecordId) : null,
        failureCode,
        severity,
        reason,
        submittedPayload ? JSON.stringify(submittedPayload) : null,
        req?.user?.id || null,
        req ? getClientIp(req) : null,
        req?.headers?.['user-agent'] || null,
      ]
    );
  } catch (err) {
    console.error('[FailedVerification] Failed to log record:', err.message);
  }
}

module.exports = { getClientIp, logAudit, logFailedVerification };
