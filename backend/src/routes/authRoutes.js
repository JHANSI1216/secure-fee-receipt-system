const crypto = require('crypto');
const express = require('express');
const env = require('../config/env');
const { query } = require('../db/pool');
const {
  hashPassword,
  verifyPassword,
  signJwt,
  verifyJwt,
  generateNumericOtp,
  generateMagicToken,
  hashOtpValue,
  timingSafeHexEqual,
} = require('../services/cryptoService');
const { authenticate, loadUserWithPermissions } = require('../middleware/auth');
const { logAudit } = require('../services/auditService');
const { isEmailConfigured, sendOtpEmail } = require('../services/emailService');
const { generateQrDataUrl } = require('../services/qrService');

const router = express.Router();
const usedHumanNonces = new Set();
let qrTableReady = false;

async function ensureQrTable() {
  if (qrTableReady) return;
  await query(`
    CREATE TABLE IF NOT EXISTS qr_login_sessions (
      qr_token VARCHAR(120) PRIMARY KEY,
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      status VARCHAR(20) NOT NULL DEFAULT 'pending',
      expires_at TIMESTAMPTZ NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await query(`DELETE FROM qr_login_sessions WHERE expires_at < NOW()`);
  qrTableReady = true;
}

async function verifyHumanCheck({ challengeToken, answer, recaptchaToken }) {
  if (process.env.RECAPTCHA_SECRET_KEY && recaptchaToken) {
    const form = new URLSearchParams({
      secret: process.env.RECAPTCHA_SECRET_KEY,
      response: String(recaptchaToken),
    });
    const res = await fetch('https://www.google.com/recaptcha/api/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    });
    const data = await res.json();
    if (!data.success) {
      throw Object.assign(new Error('Human verification (reCAPTCHA) failed. Please try again.'), { statusCode: 400 });
    }
    return;
  }

  if (!challengeToken || answer === undefined || answer === null || String(answer).trim() === '') {
    throw Object.assign(new Error('Please complete the human verification ("I am not a robot") check.'), { statusCode: 400 });
  }

  let payload;
  try {
    payload = verifyJwt(String(challengeToken));
  } catch {
    throw Object.assign(new Error('Human verification challenge expired. Please refresh and try again.'), { statusCode: 400 });
  }

  if (payload.type !== 'human_check' || usedHumanNonces.has(payload.nonce)) {
    throw Object.assign(new Error('Human verification already used or invalid. Please refresh the check.'), { statusCode: 400 });
  }

  if (Number(String(answer).trim()) !== Number(payload.expected)) {
    throw Object.assign(new Error('Incorrect human verification answer. Please try again.'), { statusCode: 400 });
  }

  usedHumanNonces.add(payload.nonce);
  if (usedHumanNonces.size > 5000) usedHumanNonces.clear();
}

async function issueAndSendOtp({ req, user, purpose = 'passwordless_login' }) {
  await query(
    `UPDATE auth_otps SET used_at = NOW() WHERE user_id = $1 AND purpose = $2 AND used_at IS NULL`,
    [user.id, purpose]
  );

  const code = generateNumericOtp(6);
  const magicToken = generateMagicToken();
  const expiresAt = new Date(Date.now() + env.otpExpiresMinutes * 60 * 1000);

  await query(
    `INSERT INTO auth_otps (user_id, email, code_hash, magic_token_hash, purpose, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [
      user.id,
      user.email,
      hashOtpValue(code),
      hashOtpValue(magicToken),
      purpose,
      expiresAt,
    ]
  );

  let delivery = 'console';
  if (isEmailConfigured()) {
    await sendOtpEmail({
      to: user.email,
      fullName: user.full_name,
      role: user.role,
      otpCode: code,
      expiresInMinutes: env.otpExpiresMinutes,
    });
    delivery = 'email';
  } else {
    console.log(`\n[OTP - ${purpose}] ${user.email} (${user.role}) -> ${code} (expires in ${env.otpExpiresMinutes} min)\n`);
  }

  await logAudit({
    req,
    action: purpose === 'password_reset' ? 'AUTH_RESET_OTP_REQUESTED' : 'AUTH_OTP_REQUESTED',
    entityType: 'user',
    entityId: user.id,
    details: { email: user.email, delivery, purpose },
  });

  return {
    email: user.email,
    role: user.role,
    expiresAt,
    expiresInMinutes: env.otpExpiresMinutes,
    delivery,
    message:
      delivery === 'email'
        ? purpose === 'password_reset'
          ? `A 6-digit password reset OTP has been sent to ${user.email}. Check your inbox.`
          : `A 6-digit verification OTP has been sent to ${user.email}. Check your inbox.`
        : purpose === 'password_reset'
          ? `A 6-digit password reset OTP was generated for ${user.email}. Check the backend server terminal (no email key configured yet).`
          : `A 6-digit verification OTP was generated for ${user.email}. Check the backend server terminal (no email key configured yet).`,
  };
}

// Human Verification ("Verify API" — robot/human check)
router.get('/human-check', (req, res) => {
  const a = crypto.randomInt(1, 10);
  const b = crypto.randomInt(1, 10);
  const nonce = crypto.randomBytes(12).toString('hex');
  const challengeToken = signJwt({ type: 'human_check', nonce, expected: a + b }, 300);

  res.json({
    success: true,
    data: {
      challengeToken,
      prompt: `What is ${a} + ${b}?`,
      expiresInSeconds: 300,
    },
  });
});

// Public self-registration (ALWAYS assigns 'student' role for security)
router.post('/register', async (req, res, next) => {
  try {
    const { fullName, email, password, rollNumber, department, phone } = req.body || {};
    if (!fullName || !email || !password || !rollNumber) {
      return res.status(400).json({
        success: false,
        message: 'fullName, email, password, and rollNumber are required.',
      });
    }
    if (String(password).length < 6) {
      return res.status(400).json({
        success: false,
        message: 'Password must be at least 6 characters long.',
      });
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    const roleRes = await query(`SELECT id FROM roles WHERE name = 'student' LIMIT 1`);
    if (roleRes.rowCount === 0) {
      return res.status(500).json({ success: false, message: 'Student role is not initialized in the database.' });
    }

    const passwordHash = hashPassword(password);
    const created = await query(
      `INSERT INTO users (full_name, email, password_hash, role_id, roll_number, department, phone)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id`,
      [
        String(fullName).trim(),
        normalizedEmail,
        passwordHash,
        roleRes.rows[0].id,
        String(rollNumber).trim().toUpperCase(),
        department ? String(department).trim() : 'CSE (AIML)',
        phone ? String(phone).trim() : null,
      ]
    );

    const user = await loadUserWithPermissions(created.rows[0].id);
    const token = signJwt({ sub: user.id, role: user.role, email: user.email });

    await logAudit({
      req,
      user,
      action: 'AUTH_REGISTER',
      entityType: 'user',
      entityId: user.id,
      details: { role: 'student', rollNumber: user.roll_number },
    });

    res.status(201).json({ success: true, data: { token, user } });
  } catch (err) {
    next(err);
  }
});

// Email + Password login (Human Verification + Role validation + Email OTP)
router.post('/login', async (req, res, next) => {
  try {
    const { email, password, role, requireOtp = true, challengeToken, answer, recaptchaToken } = req.body || {};
    if (!email || !password) {
      return res.status(400).json({ success: false, message: 'Email and password are required.' });
    }
    await verifyHumanCheck({ challengeToken, answer, recaptchaToken });
    const normalizedEmail = String(email).trim().toLowerCase();
    const userRes = await query(
      `SELECT u.id, u.full_name, u.email, u.phone, u.password_hash, u.is_active, r.name AS role
       FROM users u
       JOIN roles r ON r.id = u.role_id
       WHERE u.email = $1`,
      [normalizedEmail]
    );
    if (userRes.rowCount === 0 || !verifyPassword(password, userRes.rows[0].password_hash)) {
      await logAudit({
        req,
        action: 'AUTH_LOGIN_FAILED',
        entityType: 'user',
        status: 'FAILED',
        details: { email: normalizedEmail, method: 'password', selectedRole: role || null },
      });
      return res.status(401).json({ success: false, message: 'Invalid email or password.' });
    }

    const userRow = userRes.rows[0];
    if (!userRow.is_active) {
      return res.status(403).json({ success: false, message: 'Your account is deactivated. Contact the administrator.' });
    }
    if (role && String(role).trim().toLowerCase() !== userRow.role) {
      await logAudit({
        req,
        action: 'AUTH_LOGIN_ROLE_MISMATCH',
        entityType: 'user',
        entityId: userRow.id,
        status: 'FAILED',
        details: { email: normalizedEmail, selectedRole: role, actualRole: userRow.role },
      });
      return res.status(403).json({
        success: false,
        message: `Role mismatch: ${normalizedEmail} does not belong to '${role}' (registered as '${userRow.role}').`,
      });
    }

    if (requireOtp) {
      const otpData = await issueAndSendOtp({ req, user: userRow });
      return res.json({
        success: true,
        data: { otpRequired: true, ...otpData },
      });
    }

    await query(`UPDATE users SET last_login_at = NOW() WHERE id = $1`, [userRow.id]);
    const user = await loadUserWithPermissions(userRow.id);
    const token = signJwt({ sub: user.id, role: user.role, email: user.email });

    await logAudit({
      req,
      user,
      action: 'AUTH_LOGIN',
      entityType: 'user',
      entityId: user.id,
      details: { method: 'password' },
    });

    res.json({ success: true, data: { token, user } });
  } catch (err) {
    next(err);
  }
});

// QR Login — Step 1: Create Login QR Session (Human Verification + Role/Email check)
router.post('/qr/request', async (req, res, next) => {
  try {
    await ensureQrTable();
    const { email, role, challengeToken, answer, recaptchaToken } = req.body || {};
    if (!email) {
      return res.status(400).json({ success: false, message: 'Email is required.' });
    }
    await verifyHumanCheck({ challengeToken, answer, recaptchaToken });

    const normalizedEmail = String(email).trim().toLowerCase();
    const userRes = await query(
      `SELECT u.id, u.full_name, u.email, u.phone, u.roll_number, u.is_active, r.name AS role
       FROM users u
       JOIN roles r ON r.id = u.role_id
       WHERE u.email = $1`,
      [normalizedEmail]
    );

    if (userRes.rowCount === 0) {
      await logAudit({
        req,
        action: 'AUTH_QR_FAKE_EMAIL',
        entityType: 'user',
        status: 'FAILED',
        details: { email: normalizedEmail, selectedRole: role || null },
      });
      return res.status(404).json({
        success: false,
        message: 'Unrecognized / fake email: no account is registered with that email address.',
      });
    }

    const userRow = userRes.rows[0];
    if (!userRow.is_active) {
      return res.status(403).json({ success: false, message: 'Your account is deactivated.' });
    }
    if (role && String(role).trim().toLowerCase() !== userRow.role) {
      await logAudit({
        req,
        action: 'AUTH_QR_ROLE_MISMATCH',
        entityType: 'user',
        entityId: userRow.id,
        status: 'FAILED',
        details: { email: normalizedEmail, selectedRole: role, actualRole: userRow.role },
      });
      return res.status(403).json({
        success: false,
        message: `Role mismatch: ${normalizedEmail} does not belong to '${role}' (registered as '${userRow.role}').`,
      });
    }

    const qrToken = crypto.randomBytes(24).toString('hex');
    const origin = req.headers.origin || (req.headers.host ? `${req.headers['x-forwarded-proto'] || req.protocol}://${req.headers.host}` : env.clientUrl);
    const approveUrl = `${String(origin).replace(/\/+$/, '')}/qr-approve?token=${encodeURIComponent(qrToken)}`;
    const qrDataUrl = await generateQrDataUrl(approveUrl);

    await query(
      `INSERT INTO qr_login_sessions (qr_token, user_id, status, expires_at)
       VALUES ($1, $2, 'pending', NOW() + INTERVAL '10 minutes')`,
      [qrToken, userRow.id]
    );

    await logAudit({
      req,
      action: 'AUTH_QR_REQUESTED',
      entityType: 'user',
      entityId: userRow.id,
      details: { email: normalizedEmail },
    });

    res.status(201).json({
      success: true,
      data: {
        qrToken,
        approveUrl,
        qrDataUrl,
        status: 'pending',
        email: normalizedEmail,
        role: userRow.role,
      },
    });
  } catch (err) {
    next(err);
  }
});

// QR Login — Step 2a: Info for mobile approval screen
router.get('/qr/info', async (req, res, next) => {
  try {
    await ensureQrTable();
    const { token } = req.query;
    if (!token) {
      return res.status(404).json({ success: false, message: 'QR login session expired or invalid.' });
    }
    const r = await query(
      `SELECT q.status, q.expires_at, u.email, u.full_name, role.name AS role
       FROM qr_login_sessions q
       JOIN users u ON u.id = q.user_id
       JOIN roles role ON role.id = u.role_id
       WHERE q.qr_token = $1 AND q.expires_at > NOW()`,
      [String(token)]
    );
    if (r.rowCount === 0) {
      return res.status(404).json({ success: false, message: 'QR login session expired or invalid.' });
    }
    const row = r.rows[0];
    res.json({
      success: true,
      data: {
        email: row.email,
        fullName: row.full_name,
        role: row.role,
        status: row.status,
      },
    });
  } catch (err) {
    next(err);
  }
});

// QR Login — Step 2b: Approve QR session from mobile/scanner
router.post('/qr/approve', async (req, res, next) => {
  try {
    await ensureQrTable();
    const { token } = req.body || {};
    if (!token) {
      return res.status(404).json({ success: false, message: 'QR login session expired or invalid.' });
    }
    const upd = await query(
      `UPDATE qr_login_sessions q
       SET status = 'approved'
       FROM users u
       WHERE q.user_id = u.id AND q.qr_token = $1 AND q.expires_at > NOW()
       RETURNING u.email`,
      [String(token)]
    );
    if (upd.rowCount === 0) {
      return res.status(404).json({ success: false, message: 'QR login session expired or invalid.' });
    }
    res.json({
      success: true,
      message: `Login approved for ${upd.rows[0].email}. You are now signed in on your desktop.`,
    });
  } catch (err) {
    next(err);
  }
});

// QR Login — Step 3: Desktop polls status -> signs user in directly once approved (no OTP)
router.get('/qr/status', async (req, res, next) => {
  try {
    await ensureQrTable();
    const { token } = req.query;
    if (!token) {
      return res.status(400).json({ success: false, message: 'token is required.' });
    }
    const r = await query(
      `SELECT qr_token, user_id, status FROM qr_login_sessions WHERE qr_token = $1 AND expires_at > NOW()`,
      [String(token)]
    );
    if (r.rowCount === 0) {
      return res.status(404).json({ success: false, message: 'QR login session expired or not found.' });
    }

    const session = r.rows[0];
    if (session.status !== 'approved') {
      return res.json({ success: true, data: { status: 'pending' } });
    }

    await query(`DELETE FROM qr_login_sessions WHERE qr_token = $1`, [String(token)]);
    await query(`UPDATE users SET last_login_at = NOW() WHERE id = $1`, [session.user_id]);
    const user = await loadUserWithPermissions(session.user_id);
    if (!user || !user.is_active) {
      return res.status(403).json({ success: false, message: 'Account is deactivated.' });
    }
    const jwtToken = signJwt({ sub: user.id, role: user.role, email: user.email });

    await logAudit({
      req,
      user,
      action: 'AUTH_LOGIN',
      entityType: 'user',
      entityId: user.id,
      details: { method: 'qr_login' },
    });

    res.json({
      success: true,
      data: {
        status: 'approved',
        token: jwtToken,
        user,
      },
    });
  } catch (err) {
    next(err);
  }
});

// Passwordless Login — Step 1: Request 6-digit OTP & one-time magic token
router.post('/passwordless/request', async (req, res, next) => {
  try {
    const { email, role } = req.body || {};
    if (!email) {
      return res.status(400).json({ success: false, message: 'Email is required.' });
    }
    const normalizedEmail = String(email).trim().toLowerCase();
    const userRes = await query(
      `SELECT u.id, u.full_name, u.email, u.phone, u.is_active, r.name AS role
       FROM users u
       JOIN roles r ON r.id = u.role_id
       WHERE u.email = $1`,
      [normalizedEmail]
    );

    if (userRes.rowCount === 0) {
      await logAudit({
        req,
        action: 'AUTH_OTP_FAKE_EMAIL',
        entityType: 'user',
        status: 'FAILED',
        details: { email: normalizedEmail, selectedRole: role || null },
      });
      return res.status(404).json({
        success: false,
        message: 'Unrecognized / fake email: no account is registered with that email address.',
      });
    }
    if (!userRes.rows[0].is_active) {
      return res.status(403).json({ success: false, message: 'Your account is deactivated. Contact the administrator.' });
    }
    if (role && String(role).trim().toLowerCase() !== userRes.rows[0].role) {
      await logAudit({
        req,
        action: 'AUTH_OTP_ROLE_MISMATCH',
        entityType: 'user',
        entityId: userRes.rows[0].id,
        status: 'FAILED',
        details: { email: normalizedEmail, selectedRole: role, actualRole: userRes.rows[0].role },
      });
      return res.status(403).json({
        success: false,
        message: `Role mismatch: ${normalizedEmail} does not belong to '${role}' (registered as '${userRes.rows[0].role}').`,
      });
    }

    const otpData = await issueAndSendOtp({ req, user: userRes.rows[0] });
    res.json({ success: true, data: otpData });
  } catch (err) {
    next(err);
  }
});

// Passwordless Login — Step 2: Verify OTP code OR magicToken
router.post('/passwordless/verify', async (req, res, next) => {
  try {
    const { email, code, magicToken, role } = req.body || {};
    if (!email || (!code && !magicToken)) {
      return res.status(400).json({ success: false, message: 'Email and either OTP code or magicToken are required.' });
    }
    const normalizedEmail = String(email).trim().toLowerCase();

    const otpRes = await query(
      `SELECT * FROM auth_otps
       WHERE email = $1 AND purpose = 'passwordless_login' AND used_at IS NULL
       ORDER BY created_at DESC
       LIMIT 1`,
      [normalizedEmail]
    );

    if (otpRes.rowCount === 0) {
      return res.status(400).json({ success: false, message: 'No active login code found. Please request a new code.' });
    }

    const otpRow = otpRes.rows[0];
    if (new Date(otpRow.expires_at).getTime() < Date.now()) {
      return res.status(400).json({ success: false, message: 'Login code has expired. Please request a new code.' });
    }
    if (otpRow.attempts >= otpRow.max_attempts) {
      return res.status(429).json({ success: false, message: 'Too many invalid attempts. Please request a new code.' });
    }

    const matched = code
      ? timingSafeHexEqual(hashOtpValue(String(code).trim()), otpRow.code_hash)
      : timingSafeHexEqual(hashOtpValue(String(magicToken).trim()), otpRow.magic_token_hash);

    if (!matched) {
      await query(`UPDATE auth_otps SET attempts = attempts + 1 WHERE id = $1`, [otpRow.id]);
      await logAudit({
        req,
        action: 'AUTH_OTP_FAILED',
        entityType: 'user',
        entityId: otpRow.user_id,
        status: 'FAILED',
        details: { email: normalizedEmail },
      });
      return res.status(401).json({ success: false, message: 'Invalid login code.' });
    }

    await query(`UPDATE auth_otps SET used_at = NOW() WHERE id = $1`, [otpRow.id]);
    await query(`UPDATE users SET last_login_at = NOW() WHERE id = $1`, [otpRow.user_id]);

    const user = await loadUserWithPermissions(otpRow.user_id);
    if (!user || !user.is_active) {
      return res.status(403).json({ success: false, message: 'Account is deactivated.' });
    }
    if (role && String(role).trim().toLowerCase() !== user.role) {
      return res.status(403).json({
        success: false,
        message: `Role mismatch: account belongs to '${user.role}', not '${role}'.`,
      });
    }

    const token = signJwt({ sub: user.id, role: user.role, email: user.email });
    await logAudit({
      req,
      user,
      action: 'AUTH_LOGIN',
      entityType: 'user',
      entityId: user.id,
      details: { method: code ? 'passwordless_otp' : 'passwordless_magic_link' },
    });

    res.json({ success: true, data: { token, user } });
  } catch (err) {
    next(err);
  }
});

// Forgot Password — Step 1: Verify human check + role/email and send 6-digit reset OTP to email
router.post('/forgot-password/request', async (req, res, next) => {
  try {
    const { email, role, challengeToken, answer, recaptchaToken } = req.body || {};
    if (!email) {
      return res.status(400).json({ success: false, message: 'Email is required.' });
    }
    await verifyHumanCheck({ challengeToken, answer, recaptchaToken });

    const normalizedEmail = String(email).trim().toLowerCase();
    const userRes = await query(
      `SELECT u.id, u.full_name, u.email, u.phone, u.is_active, r.name AS role
       FROM users u
       JOIN roles r ON r.id = u.role_id
       WHERE u.email = $1`,
      [normalizedEmail]
    );

    if (userRes.rowCount === 0) {
      await logAudit({
        req,
        action: 'AUTH_RESET_FAKE_EMAIL',
        entityType: 'user',
        status: 'FAILED',
        details: { email: normalizedEmail, selectedRole: role || null },
      });
      return res.status(404).json({
        success: false,
        message: 'Unrecognized / fake email: no account is registered with that email address.',
      });
    }

    const userRow = userRes.rows[0];
    if (!userRow.is_active) {
      return res.status(403).json({ success: false, message: 'Your account is deactivated. Contact the administrator.' });
    }
    if (role && String(role).trim().toLowerCase() !== userRow.role) {
      await logAudit({
        req,
        action: 'AUTH_RESET_ROLE_MISMATCH',
        entityType: 'user',
        entityId: userRow.id,
        status: 'FAILED',
        details: { email: normalizedEmail, selectedRole: role, actualRole: userRow.role },
      });
      return res.status(403).json({
        success: false,
        message: `Role mismatch: ${normalizedEmail} does not belong to '${role}' (registered as '${userRow.role}').`,
      });
    }

    const otpData = await issueAndSendOtp({ req, user: userRow, purpose: 'password_reset' });
    res.json({ success: true, data: otpData });
  } catch (err) {
    next(err);
  }
});

// Forgot Password — Step 2: Verify reset OTP and update password
router.post('/forgot-password/reset', async (req, res, next) => {
  try {
    const { email, code, newPassword, role } = req.body || {};
    if (!email || !code || !newPassword) {
      return res.status(400).json({ success: false, message: 'Email, OTP code, and new password are required.' });
    }
    if (String(newPassword).length < 6) {
      return res.status(400).json({ success: false, message: 'New password must be at least 6 characters long.' });
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    const otpRes = await query(
      `SELECT * FROM auth_otps
       WHERE email = $1 AND purpose = 'password_reset' AND used_at IS NULL
       ORDER BY created_at DESC
       LIMIT 1`,
      [normalizedEmail]
    );

    if (otpRes.rowCount === 0) {
      return res.status(400).json({ success: false, message: 'No active password reset code found. Please request a new code.' });
    }

    const otpRow = otpRes.rows[0];
    if (new Date(otpRow.expires_at).getTime() < Date.now()) {
      return res.status(400).json({ success: false, message: 'Password reset code has expired. Please request a new code.' });
    }
    if (otpRow.attempts >= otpRow.max_attempts) {
      return res.status(429).json({ success: false, message: 'Too many invalid attempts. Please request a new code.' });
    }

    const matched = timingSafeHexEqual(hashOtpValue(String(code).trim()), otpRow.code_hash);
    if (!matched) {
      await query(`UPDATE auth_otps SET attempts = attempts + 1 WHERE id = $1`, [otpRow.id]);
      await logAudit({
        req,
        action: 'AUTH_RESET_OTP_FAILED',
        entityType: 'user',
        entityId: otpRow.user_id,
        status: 'FAILED',
        details: { email: normalizedEmail },
      });
      return res.status(401).json({ success: false, message: 'Invalid password reset code.' });
    }

    const userRes = await query(
      `SELECT u.id, u.email, u.is_active, r.name AS role
       FROM users u
       JOIN roles r ON r.id = u.role_id
       WHERE u.id = $1`,
      [otpRow.user_id]
    );
    if (userRes.rowCount === 0 || !userRes.rows[0].is_active) {
      return res.status(403).json({ success: false, message: 'Account is deactivated or no longer exists.' });
    }
    if (role && String(role).trim().toLowerCase() !== userRes.rows[0].role) {
      return res.status(403).json({
        success: false,
        message: `Role mismatch: account belongs to '${userRes.rows[0].role}', not '${role}'.`,
      });
    }

    const newHash = hashPassword(newPassword);
    await query(`UPDATE auth_otps SET used_at = NOW() WHERE id = $1`, [otpRow.id]);
    await query(`UPDATE users SET password_hash = $1, updated_at = NOW() WHERE id = $2`, [newHash, otpRow.user_id]);

    await logAudit({
      req,
      user: userRes.rows[0],
      action: 'AUTH_PASSWORD_RESET',
      entityType: 'user',
      entityId: otpRow.user_id,
      details: { email: normalizedEmail },
    });

    res.json({
      success: true,
      message: 'Password reset successfully. You can now sign in with your new password.',
    });
  } catch (err) {
    next(err);
  }
});

// Current authenticated user details & permissions
router.get('/me', authenticate, async (req, res) => {
  res.json({ success: true, data: { user: req.user } });
});

router.post('/logout', authenticate, async (req, res) => {
  await logAudit({ req, action: 'AUTH_LOGOUT', entityType: 'user', entityId: req.user.id });
  res.json({ success: true, message: 'Signed out successfully.' });
});

module.exports = router;
