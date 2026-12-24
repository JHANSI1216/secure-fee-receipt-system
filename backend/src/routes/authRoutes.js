const express = require('express');
const env = require('../config/env');
const { query } = require('../db/pool');
const {
  hashPassword,
  verifyPassword,
  signJwt,
  generateNumericOtp,
  generateMagicToken,
  hashOtpValue,
  timingSafeHexEqual,
} = require('../services/cryptoService');
const { authenticate, loadUserWithPermissions } = require('../middleware/auth');
const { logAudit } = require('../services/auditService');

const router = express.Router();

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

// Standard email + password login (supports all 4 roles)
router.post('/login', async (req, res, next) => {
  try {
    const { email, password } = req.body || {};
    if (!email || !password) {
      return res.status(400).json({ success: false, message: 'Email and password are required.' });
    }
    const normalizedEmail = String(email).trim().toLowerCase();
    const userRes = await query(`SELECT id, email, password_hash, is_active FROM users WHERE email = $1`, [normalizedEmail]);
    if (userRes.rowCount === 0 || !verifyPassword(password, userRes.rows[0].password_hash)) {
      await logAudit({
        req,
        action: 'AUTH_LOGIN_FAILED',
        entityType: 'user',
        status: 'FAILED',
        details: { email: normalizedEmail, method: 'password' },
      });
      return res.status(401).json({ success: false, message: 'Invalid email or password.' });
    }

    if (!userRes.rows[0].is_active) {
      return res.status(403).json({ success: false, message: 'Your account has been deactivated. Contact the administrator.' });
    }

    await query(`UPDATE users SET last_login_at = NOW() WHERE id = $1`, [userRes.rows[0].id]);
    const user = await loadUserWithPermissions(userRes.rows[0].id);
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

// Passwordless Login — Step 1: Request 6-digit OTP & one-time magic token
router.post('/passwordless/request', async (req, res, next) => {
  try {
    const { email } = req.body || {};
    if (!email) {
      return res.status(400).json({ success: false, message: 'Email is required.' });
    }
    const normalizedEmail = String(email).trim().toLowerCase();
    const userRes = await query(`SELECT id, email, is_active FROM users WHERE email = $1`, [normalizedEmail]);

    if (userRes.rowCount === 0) {
      return res.status(404).json({
        success: false,
        message: 'No account found with that email address. Students can register first.',
      });
    }
    if (!userRes.rows[0].is_active) {
      return res.status(403).json({ success: false, message: 'Your account is deactivated. Contact the administrator.' });
    }

    // Invalidate any prior unused OTPs for this user
    await query(
      `UPDATE auth_otps SET used_at = NOW() WHERE user_id = $1 AND used_at IS NULL`,
      [userRes.rows[0].id]
    );

    const code = generateNumericOtp(6);
    const magicToken = generateMagicToken();
    const expiresAt = new Date(Date.now() + env.otpExpiresMinutes * 60 * 1000);

    await query(
      `INSERT INTO auth_otps (user_id, email, code_hash, magic_token_hash, expires_at)
       VALUES ($1, $2, $3, $4, $5)`,
      [
        userRes.rows[0].id,
        normalizedEmail,
        hashOtpValue(code),
        hashOtpValue(magicToken),
        expiresAt,
      ]
    );

    if (env.nodeEnv !== 'production' || env.showDevOtp) {
      console.log(`[Passwordless Auth] OTP for ${normalizedEmail}: ${code} (expires ${expiresAt.toISOString()})`);
    }

    await logAudit({
      req,
      action: 'AUTH_OTP_REQUESTED',
      entityType: 'user',
      entityId: userRes.rows[0].id,
      details: { email: normalizedEmail },
    });

    const responseData = {
      email: normalizedEmail,
      expiresAt,
      expiresInMinutes: env.otpExpiresMinutes,
      message: 'A 6-digit one-time login code has been generated.',
    };

    // Only expose dev preview when SHOW_DEV_OTP=true (no external email gateway configured)
    if (env.showDevOtp) {
      responseData.devOtp = code;
      responseData.devMagicToken = magicToken;
    }

    res.json({ success: true, data: responseData });
  } catch (err) {
    next(err);
  }
});

// Passwordless Login — Step 2: Verify OTP code OR magicToken
router.post('/passwordless/verify', async (req, res, next) => {
  try {
    const { email, code, magicToken } = req.body || {};
    if (!email || (!code && !magicToken)) {
      return res.status(400).json({ success: false, message: 'Email and either OTP code or magicToken are required.' });
    }
    const normalizedEmail = String(email).trim().toLowerCase();

    const otpRes = await query(
      `SELECT * FROM auth_otps
       WHERE email = $1 AND used_at IS NULL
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

// Current authenticated user details & permissions
router.get('/me', authenticate, async (req, res) => {
  res.json({ success: true, data: { user: req.user } });
});

router.post('/logout', authenticate, async (req, res) => {
  await logAudit({ req, action: 'AUTH_LOGOUT', entityType: 'user', entityId: req.user.id });
  res.json({ success: true, message: 'Signed out successfully.' });
});

module.exports = router;
