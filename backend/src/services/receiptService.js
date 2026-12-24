const env = require('../config/env');
const { query } = require('../db/pool');
const { computeReceiptProof, generateReceiptId, formatDateOnly } = require('./cryptoService');
const eidstack = require('./eidstackClient');

async function getSystemSetting(key, fallback = '') {
  const res = await query(`SELECT value FROM system_settings WHERE key = $1`, [key]);
  return res.rowCount > 0 && res.rows[0].value !== '' ? res.rows[0].value : fallback;
}

/**
 * Generates a tamper-evident digital fee receipt inside an existing DB client transaction,
 * optionally issuing an eidStack OOB credential offer after commit.
 */
async function createReceiptForPayment(client, { payment, student, issuedByUserId = null, templateId = null, schemaId = '', credDefId = '', issuerDid = '' }) {
  // Duplicate prevention: verify no receipt already exists for this payment
  const existing = await client.query(`SELECT * FROM receipts WHERE payment_id = $1`, [payment.id]);
  if (existing.rowCount > 0) {
    return existing.rows[0];
  }

  let selectedTemplateId = templateId;
  if (!selectedTemplateId) {
    const tplRes = await client.query(`SELECT id FROM receipt_templates WHERE is_default = TRUE ORDER BY id ASC LIMIT 1`);
    if (tplRes.rowCount > 0) selectedTemplateId = tplRes.rows[0].id;
  }

  const validityDaysRes = await client.query(`SELECT value FROM system_settings WHERE key = 'receipt_validity_days'`);
  const validityDays = Number(validityDaysRes.rows[0]?.value || env.receiptValidityDays || 365);

  const receiptId = generateReceiptId();
  const paymentDate = formatDateOnly(payment.paid_at || new Date());
  const expiresAt = new Date(Date.now() + validityDays * 86400000);
  const amountFormatted = Number(payment.amount).toFixed(2);
  const verifyUrl = `${env.publicVerifyBaseUrl}?receiptId=${encodeURIComponent(receiptId)}`;

  const receiptCore = {
    receiptId,
    studentName: student.full_name,
    rollNumber: student.roll_number || 'N/A',
    department: student.department || 'General',
    feeType: payment.fee_type,
    academicYear: payment.academic_year,
    amountPaid: amountFormatted,
    currency: payment.currency || 'INR',
    paymentRef: payment.payment_ref,
    paymentDate,
    issuerDid: issuerDid || '',
    credDefId: credDefId || '',
    expiresAt,
  };

  const { integrityHash, signatureHmac } = computeReceiptProof(receiptCore);

  const attributesJson = {
    studentName: receiptCore.studentName,
    rollNumber: receiptCore.rollNumber,
    receiptId,
    feeType: receiptCore.feeType,
    academicYear: receiptCore.academicYear,
    amountPaid: amountFormatted,
    paymentDate,
    paymentRef: receiptCore.paymentRef,
    department: receiptCore.department,
    status: 'ISSUED',
  };

  const inserted = await client.query(
    `INSERT INTO receipts (
       receipt_id, payment_id, student_id, student_name, roll_number, department, email,
       fee_type, academic_year, amount_paid, currency, payment_ref, payment_date,
       status, expires_at, template_id, integrity_hash, signature_hmac,
       ssi_status, schema_id, cred_def_id, issuer_did, verify_url, issued_by, attributes_json
     ) VALUES (
       $1,$2,$3,$4,$5,$6,$7,
       $8,$9,$10,$11,$12,$13,
       'ISSUED',$14,$15,$16,$17,
       $18,$19,$20,$21,$22,$23,$24::jsonb
     )
     RETURNING *`,
    [
      receiptId,
      payment.id,
      student.id,
      receiptCore.studentName,
      receiptCore.rollNumber,
      receiptCore.department,
      student.email || null,
      receiptCore.feeType,
      receiptCore.academicYear,
      payment.amount,
      receiptCore.currency,
      receiptCore.paymentRef,
      paymentDate,
      expiresAt,
      selectedTemplateId,
      integrityHash,
      signatureHmac,
      credDefId ? 'pending_offer' : 'local_only',
      schemaId || null,
      credDefId || null,
      issuerDid || null,
      verifyUrl,
      issuedByUserId,
      JSON.stringify(attributesJson),
    ]
  );

  return inserted.rows[0];
}

/**
 * Attempts to issue an eidStack OOB credential offer for an existing receipt.
 * Re-aligns schema attributes cleanly with the target schema if known.
 */
async function issueOobOfferForReceipt(receipt, { schemaId = null, credDefId = null, customAttributes = null, comment = null } = {}) {
  const effectiveCredDefId = credDefId || receipt.cred_def_id || (await getSystemSetting('default_cred_def_id', env.defaultFeeCredDefId));
  const effectiveSchemaId = schemaId || receipt.schema_id || (await getSystemSetting('default_schema_id', env.defaultFeeSchemaId));

  if (!eidstack.isConfigured('issuance')) {
    return { issued: false, reason: 'EIDSTACK_NOT_CONFIGURED', message: 'Receipt generated locally. Configure EIDSTACK_API_KEY in backend/.env to issue SSI credential offers.' };
  }

  if (!effectiveCredDefId) {
    return { issued: false, reason: 'NO_CRED_DEF', message: 'Receipt generated locally. Set a default Credential Definition in Schemas & CredDefs to auto-issue SSI offers.' };
  }

  const attributes = customAttributes || {
    studentName: receipt.student_name,
    rollNumber: receipt.roll_number,
    receiptId: receipt.receipt_id,
    feeType: receipt.fee_type,
    academicYear: receipt.academic_year,
    amountPaid: Number(receipt.amount_paid).toFixed(2),
    paymentDate: formatDateOnly(receipt.payment_date),
    paymentRef: receipt.payment_ref,
    department: receipt.department,
    status: receipt.status,
  };

  const apiRes = await eidstack.createOobOffer({
    credentialDefinitionId: effectiveCredDefId,
    schemaId: effectiveSchemaId || undefined,
    attributes,
    comment: comment || `Digital Fee Receipt ${receipt.receipt_id} (${receipt.fee_type})`,
    category: 'education',
    autoAcceptCredential: true,
  });

  const data = apiRes?.data || {};
  const exchangeId = data?.credentialExchange?.id || null;
  const ssiState = data?.credentialExchange?.state || 'offer-sent';
  const issuerDid = effectiveCredDefId.split('/anoncreds/')[0] || receipt.issuer_did || '';

  // Recompute tamper-evident proof now that issuerDid & credDefId are locked to the ledger credential
  const updatedCore = {
    receiptId: receipt.receipt_id,
    studentName: receipt.student_name,
    rollNumber: receipt.roll_number,
    department: receipt.department,
    feeType: receipt.fee_type,
    academicYear: receipt.academic_year,
    amountPaid: Number(receipt.amount_paid).toFixed(2),
    currency: receipt.currency,
    paymentRef: receipt.payment_ref,
    paymentDate: receipt.payment_date,
    issuerDid,
    credDefId: effectiveCredDefId,
    expiresAt: receipt.expires_at,
  };
  const { integrityHash, signatureHmac } = computeReceiptProof(updatedCore);

  const upd = await query(
    `UPDATE receipts
     SET schema_id = $1,
         cred_def_id = $2,
         issuer_did = $3,
         credential_exchange_id = $4,
         out_of_band_id = $5,
         short_url = $6,
         invitation_url = $7,
         ssi_status = $8,
         integrity_hash = $9,
         signature_hmac = $10,
         attributes_json = $11::jsonb,
         updated_at = NOW()
     WHERE id = $12
     RETURNING *`,
    [
      effectiveSchemaId || null,
      effectiveCredDefId,
      issuerDid || null,
      exchangeId,
      data.outOfBandId || null,
      data.shortUrl || null,
      data.invitationUrl || null,
      ssiState,
      integrityHash,
      signatureHmac,
      JSON.stringify(attributes),
      receipt.id,
    ]
  );

  return { issued: true, receipt: upd.rows[0], eidstackResponse: data };
}

module.exports = {
  getSystemSetting,
  createReceiptForPayment,
  issueOobOfferForReceipt,
};
