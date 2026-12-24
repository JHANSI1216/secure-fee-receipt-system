const crypto = require('crypto');
const env = require('../config/env');

// --- Password Hashing (Node.js built-in scrypt) ---
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  const derived = crypto.scryptSync(String(password), salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

// --- RFC 7519 HS256 JWT (Node.js built-in crypto) ---
function base64UrlEncode(input) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function base64UrlDecode(input) {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4;
  const padded = pad ? normalized + '='.repeat(4 - pad) : normalized;
  return Buffer.from(padded, 'base64').toString('utf8');
}

function signJwt(payload, expiresInSeconds = env.jwtExpiresInSeconds) {
  const header = { alg: 'HS256', typ: 'JWT' };
  const now = Math.floor(Date.now() / 1000);
  const body = { ...payload, iat: now, exp: now + expiresInSeconds };
  const encodedHeader = base64UrlEncode(JSON.stringify(header));
  const encodedPayload = base64UrlEncode(JSON.stringify(body));
  const signingInput = `${encodedHeader}.${encodedPayload}`;
  const signature = crypto
    .createHmac('sha256', env.jwtSecret)
    .update(signingInput)
    .digest('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
  return `${signingInput}.${signature}`;
}

function verifyJwt(token) {
  if (!token || typeof token !== 'string') {
    throw new Error('Missing token');
  }
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed token');
  }
  const [encodedHeader, encodedPayload, providedSig] = parts;
  const signingInput = `${encodedHeader}.${encodedPayload}`;
  const expectedSig = crypto
    .createHmac('sha256', env.jwtSecret)
    .update(signingInput)
    .digest('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');

  const a = Buffer.from(providedSig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    throw new Error('Invalid token signature');
  }

  const payload = JSON.parse(base64UrlDecode(encodedPayload));
  const now = Math.floor(Date.now() / 1000);
  if (payload.exp && payload.exp < now) {
    throw new Error('Token expired');
  }
  return payload;
}

// --- Passwordless OTP & Magic Token ---
function generateNumericOtp(digits = 6) {
  const max = 10 ** digits;
  const num = crypto.randomInt(0, max);
  return String(num).padStart(digits, '0');
}

function generateMagicToken() {
  return crypto.randomBytes(24).toString('hex');
}

function hashOtpValue(value) {
  return crypto
    .createHmac('sha256', env.otpSecret)
    .update(String(value))
    .digest('hex');
}

function timingSafeHexEqual(aHex, bHex) {
  if (!aHex || !bHex) return false;
  const a = Buffer.from(aHex, 'hex');
  const b = Buffer.from(bHex, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

// --- Receipt Canonical Integrity Hash & HMAC Signature ---
function formatDateOnly(val) {
  if (!val) return '';
  if (val instanceof Date) {
    const y = val.getFullYear();
    const m = String(val.getMonth() + 1).padStart(2, '0');
    const d = String(val.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return String(val).slice(0, 10);
}

function canonicalizeReceipt(receipt) {
  const amountNum = Number(receipt.amountPaid ?? receipt.amount_paid ?? 0).toFixed(2);
  const dateStr = formatDateOnly(receipt.paymentDate ?? receipt.payment_date ?? '');
  const expiresAtRaw = receipt.expiresAt ?? receipt.expires_at ?? '';
  const expiresStr = expiresAtRaw instanceof Date ? expiresAtRaw.toISOString() : String(expiresAtRaw);

  return [
    String(receipt.receiptId ?? receipt.receipt_id ?? ''),
    String(receipt.studentName ?? receipt.student_name ?? '').trim(),
    String(receipt.rollNumber ?? receipt.roll_number ?? '').trim(),
    String(receipt.department ?? '').trim(),
    String(receipt.feeType ?? receipt.fee_type ?? '').trim(),
    String(receipt.academicYear ?? receipt.academic_year ?? '').trim(),
    amountNum,
    String(receipt.currency ?? 'INR').trim().toUpperCase(),
    String(receipt.paymentRef ?? receipt.payment_ref ?? '').trim(),
    dateStr,
    String(receipt.issuerDid ?? receipt.issuer_did ?? '').trim(),
    String(receipt.credDefId ?? receipt.cred_def_id ?? '').trim(),
    expiresStr.slice(0, 19),
  ].join('|');
}

function computeReceiptProof(receipt) {
  const canonical = canonicalizeReceipt(receipt);
  const integrityHash = crypto.createHash('sha256').update(canonical).digest('hex');
  const signatureHmac = crypto
    .createHmac('sha256', env.receiptHmacSecret)
    .update(integrityHash)
    .digest('hex');
  return { canonical, integrityHash, signatureHmac };
}

function verifyReceiptProof(receipt) {
  const { integrityHash, signatureHmac } = computeReceiptProof(receipt);
  const storedHash = receipt.integrity_hash ?? receipt.integrityHash ?? '';
  const storedHmac = receipt.signature_hmac ?? receipt.signatureHmac ?? '';
  const hashValid = timingSafeHexEqual(integrityHash, storedHash);
  const hmacValid = timingSafeHexEqual(signatureHmac, storedHmac);
  return {
    valid: hashValid && hmacValid,
    hashValid,
    hmacValid,
    computedHash: integrityHash,
    storedHash,
  };
}

function generateReceiptId() {
  const year = new Date().getFullYear();
  const suffix = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `RCPT-${year}-${suffix}`;
}

function generatePaymentRef(prefix = 'PAY') {
  const stamp = Date.now().toString(36).toUpperCase();
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `${prefix}-${stamp}-${rand}`;
}

module.exports = {
  hashPassword,
  verifyPassword,
  signJwt,
  verifyJwt,
  generateNumericOtp,
  generateMagicToken,
  hashOtpValue,
  timingSafeHexEqual,
  formatDateOnly,
  canonicalizeReceipt,
  computeReceiptProof,
  verifyReceiptProof,
  generateReceiptId,
  generatePaymentRef,
};
