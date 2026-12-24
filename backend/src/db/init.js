const fs = require('fs');
const path = require('path');
const { pool, withTransaction } = require('./pool');
const { hashPassword, computeReceiptProof, formatDateOnly } = require('../services/cryptoService');
const env = require('../config/env');

const PERMISSIONS = [
  // Admin & RBAC
  ['admin:dashboard', 'View Admin Dashboard', 'Admin', 'Access system-wide analytics and eidStack health'],
  ['admin:users', 'Manage Users', 'Admin', 'Create, update, activate/deactivate users and assign roles'],
  ['admin:permissions', 'Manage Role Permissions', 'Admin', 'Modify RBAC permission matrix'],
  ['admin:audit', 'View Audit Logs', 'Admin', 'Inspect security and operational audit logs'],
  // Schemas & CredDefs
  ['schema:read', 'View Schemas & CredDefs', 'SSI Setup', 'List and inspect schemas and credential definitions'],
  ['schema:create', 'Create Schemas & CredDefs', 'SSI Setup', 'Publish schemas and credential definitions to BCOVRIN'],
  // Templates
  ['template:read', 'View Templates', 'Templates', 'List and preview document and receipt templates'],
  ['template:manage', 'Manage Templates', 'Templates', 'Upload document templates and create/edit/delete receipt templates'],
  // Issuance & Receipts
  ['issuance:single', 'Issue Single Receipt / Offer', 'Issuance', 'Issue OOB credential offers and fee receipts'],
  ['issuance:bulk', 'Bulk Issue Credentials', 'Issuance', 'Upload CSV/Excel files and manage bulk issuance jobs'],
  ['receipt:read_all', 'View All Receipts & Payments', 'Receipts', 'View all student fee receipts and payments'],
  ['receipt:revoke', 'Revoke Fee Receipt', 'Receipts', 'Mark a receipt as revoked'],
  // Verification & Fraud
  ['verification:proof', 'Create & Check Proof Requests', 'Verification', 'Send SSI proof requests and read proof status'],
  ['verification:receipt', 'Verify Fee Receipts', 'Verification', 'Verify receipts by ID, QR code, or integrity hash'],
  ['verification:failed_logs', 'View Failed Verifications', 'Verification', 'Inspect fraud alerts and failed verification logs'],
  // Student
  ['student:pay', 'Pay Fees Online', 'Student', 'Submit fee payments and trigger automatic receipt generation'],
  ['student:receipts', 'View Own Receipts', 'Student', 'View, print, and share own fee receipts and wallet offers'],
];

const ROLE_PERMISSION_MAP = {
  admin: PERMISSIONS.map((p) => p[0]),
  issuer: [
    'schema:read',
    'schema:create',
    'template:read',
    'template:manage',
    'issuance:single',
    'issuance:bulk',
    'receipt:read_all',
    'receipt:revoke',
    'verification:receipt',
    'verification:failed_logs',
  ],
  verifier: [
    'schema:read',
    'verification:proof',
    'verification:receipt',
    'verification:failed_logs',
  ],
  student: [
    'student:pay',
    'student:receipts',
    'template:read',
  ],
};

const DEFAULT_RECEIPT_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<style>
  body { font-family: 'Segoe UI', Arial, sans-serif; margin: 0; padding: 24px; background: #f8fafc; color: #0f172a; }
  .card { max-width: 720px; margin: 0 auto; background: #fff; border: 2px solid #1e3a8a; border-radius: 10px; overflow: hidden; }
  .hdr { background: linear-gradient(135deg, #0f172a, #1e3a8a); color: #fff; padding: 20px 28px; display: flex; justify-content: space-between; align-items: center; }
  .hdr h1 { margin: 0; font-size: 20px; letter-spacing: 0.3px; }
  .hdr p { margin: 4px 0 0; font-size: 12px; opacity: 0.85; }
  .badge { background: #10b981; color: #fff; padding: 5px 12px; border-radius: 999px; font-size: 11px; font-weight: 700; letter-spacing: 0.5px; }
  .body { padding: 24px 28px; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 14px 24px; }
  .field label { display: block; font-size: 11px; text-transform: uppercase; color: #64748b; letter-spacing: 0.5px; margin-bottom: 2px; }
  .field div { font-size: 14px; font-weight: 600; color: #0f172a; }
  .amount-box { margin-top: 20px; background: #eff6ff; border: 1px solid #bfdbfe; border-radius: 8px; padding: 14px 18px; display: flex; justify-content: space-between; align-items: center; }
  .amount-box .lbl { font-size: 13px; color: #1e3a8a; font-weight: 600; }
  .amount-box .val { font-size: 22px; color: #1e3a8a; font-weight: 800; }
  .ftr { border-top: 1px dashed #cbd5e1; padding: 14px 28px; background: #f8fafc; font-size: 11px; color: #475569; display: flex; justify-content: space-between; }
</style>
</head>
<body>
  <div class="card">
    <div class="hdr">
      <div>
        <h1>Official Digital Fee Receipt</h1>
        <p>${env.defaultInstitutionName}</p>
      </div>
      <span class="badge">{{status}}</span>
    </div>
    <div class="body">
      <div class="grid">
        <div class="field"><label>Receipt ID</label><div>{{receiptId}}</div></div>
        <div class="field"><label>Payment Reference</label><div>{{paymentRef}}</div></div>
        <div class="field"><label>Student Name</label><div>{{studentName}}</div></div>
        <div class="field"><label>Roll Number</label><div>{{rollNumber}}</div></div>
        <div class="field"><label>Department</label><div>{{department}}</div></div>
        <div class="field"><label>Academic Year</label><div>{{academicYear}}</div></div>
        <div class="field"><label>Fee Type</label><div>{{feeType}}</div></div>
        <div class="field"><label>Payment Date</label><div>{{paymentDate}}</div></div>
      </div>
      <div class="amount-box">
        <span class="lbl">Total Amount Paid ({{feeType}})</span>
        <span class="val">INR {{amountPaid}}</span>
      </div>
    </div>
    <div class="ftr">
      <span>Secured by BCOVRIN Testnet &bull; Credo-TS (SSI)</span>
      <span>Verify via QR Code / Receipt ID</span>
    </div>
  </div>
</body>
</html>`;

async function initDatabase() {
  const schemaPath = path.join(__dirname, 'schema.sql');
  const schemaSql = fs.readFileSync(schemaPath, 'utf8');

  console.log('[DB Init] Applying schema.sql...');
  await pool.query(schemaSql);

  await withTransaction(async (client) => {
    console.log('[DB Init] Seeding roles & permissions...');
    const roles = [
      ['admin', 'Administrator', 'Full system administration, RBAC, users, audit logs, and eidStack health'],
      ['issuer', 'Issuer (Accounts Dept)', 'Create schemas, credential definitions, templates, single & bulk issuance'],
      ['verifier', 'Verifier (Auditor / Cell)', 'Send SSI proof requests, verify QR/ID receipts, inspect fraud logs'],
      ['student', 'Student (Holder)', 'Pay fees online, receive digital receipts, accept into wallet app'],
    ];

    const roleIds = {};
    for (const [name, displayName, description] of roles) {
      const res = await client.query(
        `INSERT INTO roles (name, display_name, description)
         VALUES ($1, $2, $3)
         ON CONFLICT (name) DO UPDATE SET display_name = EXCLUDED.display_name, description = EXCLUDED.description
         RETURNING id`,
        [name, displayName, description]
      );
      roleIds[name] = res.rows[0].id;
    }

    const permIds = {};
    for (const [code, label, category, description] of PERMISSIONS) {
      const res = await client.query(
        `INSERT INTO permissions (code, label, category, description)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (code) DO UPDATE SET label = EXCLUDED.label, category = EXCLUDED.category, description = EXCLUDED.description
         RETURNING id`,
        [code, label, category, description]
      );
      permIds[code] = res.rows[0].id;
    }

    for (const [roleName, codes] of Object.entries(ROLE_PERMISSION_MAP)) {
      const roleId = roleIds[roleName];
      for (const code of codes) {
        await client.query(
          `INSERT INTO role_permissions (role_id, permission_id)
           VALUES ($1, $2)
           ON CONFLICT DO NOTHING`,
          [roleId, permIds[code]]
        );
      }
    }

    console.log('[DB Init] Seeding demo accounts (admin, issuer, verifier, student)...');
    const demoUsers = [
      {
        fullName: 'Dr. Admin Coordinator',
        email: 'admin@college.edu',
        password: 'Admin@123',
        role: 'admin',
        rollNumber: null,
        department: 'Administration',
        phone: '+91-9000000001',
      },
      {
        fullName: 'G. Jhansi Lakshmi (Issuer)',
        email: 'issuer@college.edu',
        password: 'Issuer@123',
        role: 'issuer',
        rollNumber: null,
        department: 'Accounts & Fee Section',
        phone: '+91-9000000002',
      },
      {
        fullName: 'K. Varshitha (Verifier)',
        email: 'verifier@college.edu',
        password: 'Verifier@123',
        role: 'verifier',
        rollNumber: null,
        department: 'Examination & Audit Cell',
        phone: '+91-9000000003',
      },
      {
        fullName: 'K. Suma Sri',
        email: 'student@college.edu',
        password: 'Student@123',
        role: 'student',
        rollNumber: '23B-CSM-001',
        department: 'CSE (AIML)',
        phone: '+91-9000000004',
      },
      {
        fullName: 'P. Girisha',
        email: 'girisha@college.edu',
        password: 'Student@123',
        role: 'student',
        rollNumber: '23B-CSM-002',
        department: 'CSE (AIML)',
        phone: '+91-9000000005',
      },
    ];

    let studentUserId = null;
    let issuerUserId = null;
    for (const u of demoUsers) {
      const hash = hashPassword(u.password);
      const res = await client.query(
        `INSERT INTO users (full_name, email, password_hash, role_id, roll_number, department, phone)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (email) DO UPDATE SET full_name = EXCLUDED.full_name
         RETURNING id`,
        [u.fullName, u.email.toLowerCase(), hash, roleIds[u.role], u.rollNumber, u.department, u.phone]
      );
      if (u.email === 'student@college.edu') studentUserId = res.rows[0].id;
      if (u.email === 'issuer@college.edu') issuerUserId = res.rows[0].id;
    }

    console.log('[DB Init] Seeding fee catalog...');
    const fees = [
      ['TUITION-2026', 'Tuition Fee (Semester)', 'Annual/semester academic tuition fee', 45000.0, '2026-27'],
      ['EXAM-2026', 'Semester Examination Fee', 'Regular end-semester university exam fee', 2500.0, '2026-27'],
      ['HOSTEL-2026', 'Hostel & Mess Fee', 'Campus accommodation and mess charges', 32000.0, '2026-27'],
      ['LAB-2026', 'Laboratory & Computing Fee', 'AI/ML computing lab and resources fee', 5000.0, '2026-27'],
      ['LIBRARY-2026', 'Library & Digital Access Fee', 'Library membership and journal access', 1500.0, '2026-27'],
      ['TRANSPORT-2026', 'College Bus Transport Fee', 'Annual campus bus shuttle pass', 14000.0, '2026-27'],
    ];

    for (const [code, name, description, amount, academicYear] of fees) {
      await client.query(
        `INSERT INTO fee_catalog (code, name, description, amount, currency, academic_year)
         VALUES ($1, $2, $3, $4, 'INR', $5)
         ON CONFLICT (code) DO NOTHING`,
        [code, name, description, amount, academicYear]
      );
    }

    console.log('[DB Init] Seeding default HTML receipt template...');
    const existingTpl = await client.query(
      `SELECT id FROM receipt_templates WHERE is_default = TRUE LIMIT 1`
    );
    let defaultTemplateId;
    if (existingTpl.rowCount === 0) {
      const tplRes = await client.query(
        `INSERT INTO receipt_templates
          (template_name, template_version, credential_type, template_content, fields_meta, is_default, created_by)
         VALUES ($1, '1.0', 'standard', $2, $3::jsonb, TRUE, $4)
         RETURNING id`,
        [
          'Standard College Fee Receipt',
          DEFAULT_RECEIPT_HTML,
          JSON.stringify([
            'receiptId',
            'paymentRef',
            'studentName',
            'rollNumber',
            'department',
            'academicYear',
            'feeType',
            'amountPaid',
            'paymentDate',
            'status',
          ]),
          issuerUserId,
        ]
      );
      defaultTemplateId = tplRes.rows[0].id;
    } else {
      defaultTemplateId = existingTpl.rows[0].id;
    }

    console.log('[DB Init] Seeding system settings...');
    const settings = [
      ['institution_name', env.defaultInstitutionName, 'Institution name displayed on digital fee receipts'],
      ['default_schema_id', env.defaultFeeSchemaId, 'Default eidStack schemaId used for automatic fee receipt issuance'],
      ['default_cred_def_id', env.defaultFeeCredDefId, 'Default eidStack credentialDefinitionId for fee receipt issuance'],
      ['receipt_validity_days', String(env.receiptValidityDays), 'Validity duration of generated fee receipts in days'],
    ];
    for (const [key, value, description] of settings) {
      await client.query(
        `INSERT INTO system_settings (key, value, description)
         VALUES ($1, $2, $3)
         ON CONFLICT (key) DO NOTHING`,
        [key, value, description]
      );
    }

    // Seed one sample confirmed payment + receipt so dashboards are immediately populated
    const samplePayRef = 'PAY-SEED-2026-0001';
    const existingPay = await client.query(`SELECT id FROM payments WHERE payment_ref = $1`, [samplePayRef]);
    if (existingPay.rowCount === 0 && studentUserId) {
      const feeRow = await client.query(`SELECT id, name, amount, academic_year FROM fee_catalog WHERE code = 'EXAM-2026' LIMIT 1`);
      if (feeRow.rowCount > 0) {
        const fee = feeRow.rows[0];
        const payRes = await client.query(
          `INSERT INTO payments
            (payment_ref, idempotency_key, student_id, fee_catalog_id, fee_type, academic_year, semester, amount, currency, payment_method, payment_status, gateway_txn_id, confirmed_by)
           VALUES ($1, 'seed-idem-0001', $2, $3, $4, $5, 'Sem VI', $6, 'INR', 'UPI', 'confirmed', 'UPI-TXN-SEED001', $7)
           RETURNING id, paid_at`,
          [samplePayRef, studentUserId, fee.id, fee.name, fee.academic_year, fee.amount, issuerUserId]
        );
        const receiptId = 'RCPT-2026-DEMO01';
        const paymentDate = formatDateOnly(payRes.rows[0].paid_at);
        const expiresAt = new Date(Date.now() + env.receiptValidityDays * 86400000);
        const receiptPayload = {
          receiptId,
          studentName: 'K. Suma Sri',
          rollNumber: '23B-CSM-001',
          department: 'CSE (AIML)',
          feeType: fee.name,
          academicYear: fee.academic_year,
          amountPaid: Number(fee.amount).toFixed(2),
          currency: 'INR',
          paymentRef: samplePayRef,
          paymentDate,
          issuerDid: '',
          credDefId: '',
          expiresAt,
        };
        const { integrityHash, signatureHmac } = computeReceiptProof(receiptPayload);
        const verifyUrl = `${env.publicVerifyBaseUrl}?receiptId=${encodeURIComponent(receiptId)}`;

        await client.query(
          `INSERT INTO receipts
            (receipt_id, payment_id, student_id, student_name, roll_number, department, email, fee_type, academic_year, amount_paid, currency, payment_ref, payment_date, status, expires_at, template_id, integrity_hash, signature_hmac, ssi_status, verify_url, issued_by, attributes_json)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'INR', $11, $12, 'ISSUED', $13, $14, $15, $16, 'local_only', $17, $18, $19::jsonb)
           ON CONFLICT (receipt_id) DO NOTHING`,
          [
            receiptId,
            payRes.rows[0].id,
            studentUserId,
            'K. Suma Sri',
            '23B-CSM-001',
            'CSE (AIML)',
            'student@college.edu',
            fee.name,
            fee.academic_year,
            fee.amount,
            samplePayRef,
            paymentDate,
            expiresAt,
            defaultTemplateId,
            integrityHash,
            signatureHmac,
            verifyUrl,
            issuerUserId,
            JSON.stringify({
              studentName: 'K. Suma Sri',
              rollNumber: '23B-CSM-001',
              receiptId,
              feeType: fee.name,
              academicYear: fee.academic_year,
              amountPaid: Number(fee.amount).toFixed(2),
              paymentDate,
              paymentRef: samplePayRef,
              department: 'CSE (AIML)',
              status: 'ISSUED',
            }),
          ]
        );
      }
    }
  });

  console.log('[DB Init] Done! Demo accounts ready:');
  console.log('  admin@college.edu    / Admin@123');
  console.log('  issuer@college.edu   / Issuer@123');
  console.log('  verifier@college.edu / Verifier@123');
  console.log('  student@college.edu  / Student@123');
}

if (require.main === module) {
  initDatabase()
    .then(() => pool.end())
    .catch((err) => {
      console.error('[DB Init] FAILED:', err);
      pool.end().finally(() => process.exit(1));
    });
}

module.exports = { initDatabase, DEFAULT_RECEIPT_HTML };
