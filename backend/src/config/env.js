const path = require('path');
const dotenv = require('dotenv');

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

const vercelHost = process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL || '';
const defaultOrigin = vercelHost ? `https://${vercelHost}` : 'http://localhost:5173';

const env = {
  port: Number(process.env.PORT || 5000),
  nodeEnv: process.env.NODE_ENV || 'development',
  clientUrl: (process.env.CLIENT_URL || defaultOrigin).replace(/\/+$/, ''),
  publicVerifyBaseUrl: (process.env.PUBLIC_VERIFY_BASE_URL || `${defaultOrigin}/verifier/proof`).replace(/\/+$/, ''),

  databaseUrl: process.env.DATABASE_URL || '',
  pgHost: process.env.PGHOST || 'localhost',
  pgPort: Number(process.env.PGPORT || 5432),
  pgDatabase: process.env.PGDATABASE || 'secure_fee_receipts',
  pgUser: process.env.PGUSER || 'postgres',
  pgPassword: process.env.PGPASSWORD || 'postgres',

  jwtSecret: process.env.JWT_SECRET || 'dev-insecure-jwt-secret-change-in-production-32chars',
  jwtExpiresInSeconds: Number(process.env.JWT_EXPIRES_IN_SECONDS || 28800),
  otpSecret: process.env.OTP_SECRET || 'dev-insecure-otp-secret-change-in-production',
  otpExpiresMinutes: Number(process.env.OTP_EXPIRES_MINUTES || 10),
  receiptHmacSecret: process.env.RECEIPT_HMAC_SECRET || 'dev-insecure-receipt-hmac-secret-change',
  showDevOtp: String(process.env.SHOW_DEV_OTP || 'false').toLowerCase() === 'true',

  // Email OTP Delivery (Brevo API, Resend API, or SMTP)
  brevoApiKey: (process.env.BREVO_API_KEY || '').trim(),
  resendApiKey: (process.env.RESEND_API_KEY || '').trim(),
  emailFrom: (process.env.EMAIL_FROM || process.env.SMTP_FROM || '').trim(),
  smtpHost: (process.env.SMTP_HOST || '').trim(),
  smtpPort: Number(process.env.SMTP_PORT || 587),
  smtpSecure: String(process.env.SMTP_SECURE || 'false').toLowerCase() === 'true',
  smtpUser: (process.env.SMTP_USER || '').trim(),
  smtpPass: (process.env.SMTP_PASS || '').trim(),
  smtpFrom: (process.env.SMTP_FROM || '').trim(),
  smtpHeloDomain: (process.env.SMTP_HELO_DOMAIN || 'localhost').trim(),

  eidstackBaseUrl: (process.env.EIDSTACK_BASE_URL || 'https://e-idstack-multitenant.e-idstack.com/api/v1').replace(/\/+$/, ''),
  eidstackApiKey: (process.env.EIDSTACK_API_KEY || '').trim(),
  eidstackIssuanceKey: (process.env.EIDSTACK_ISSUANCE_KEY || process.env.EIDSTACK_API_KEY || '').trim(),
  eidstackVerificationKey: (process.env.EIDSTACK_VERIFICATION_KEY || process.env.EIDSTACK_API_KEY || '').trim(),
  eidstackReadKey: (process.env.EIDSTACK_READ_KEY || process.env.EIDSTACK_API_KEY || '').trim(),

  defaultFeeSchemaId: (process.env.DEFAULT_FEE_SCHEMA_ID || '').trim(),
  defaultFeeCredDefId: (process.env.DEFAULT_FEE_CRED_DEF_ID || '').trim(),
  defaultInstitutionName: process.env.DEFAULT_INSTITUTION_NAME || 'Department of Computer Science & Engineering (AIML)',
  receiptValidityDays: Number(process.env.RECEIPT_VALIDITY_DAYS || 365),
};

module.exports = env;
