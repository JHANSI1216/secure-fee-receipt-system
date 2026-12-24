-- Secure Fee Receipt Generation & Verification System
-- Team No: 23B-CSM-IDS-7
-- Database: PostgreSQL

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Roles & Permissions (Dynamic RBAC)
CREATE TABLE IF NOT EXISTS roles (
  id SERIAL PRIMARY KEY,
  name VARCHAR(30) UNIQUE NOT NULL CHECK (name IN ('admin', 'issuer', 'verifier', 'student')),
  display_name VARCHAR(60) NOT NULL,
  description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS permissions (
  id SERIAL PRIMARY KEY,
  code VARCHAR(80) UNIQUE NOT NULL,
  label VARCHAR(120) NOT NULL,
  category VARCHAR(50) NOT NULL,
  description TEXT
);

CREATE TABLE IF NOT EXISTS role_permissions (
  role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  permission_id INTEGER NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
  PRIMARY KEY (role_id, permission_id)
);

-- 2. Users
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name VARCHAR(150) NOT NULL,
  email VARCHAR(255) UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  role_id INTEGER NOT NULL REFERENCES roles(id),
  roll_number VARCHAR(50) UNIQUE,
  department VARCHAR(120),
  phone VARCHAR(30),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Passwordless Login OTPs & Magic Links
CREATE TABLE IF NOT EXISTS auth_otps (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  email VARCHAR(255) NOT NULL,
  code_hash TEXT NOT NULL,
  magic_token_hash TEXT NOT NULL,
  purpose VARCHAR(30) NOT NULL DEFAULT 'passwordless_login',
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  used_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_auth_otps_email ON auth_otps(email);
CREATE INDEX IF NOT EXISTS idx_auth_otps_expires ON auth_otps(expires_at);

-- 4. System Settings (e.g., active default schema/credDef for automatic issuance)
CREATE TABLE IF NOT EXISTS system_settings (
  key VARCHAR(100) PRIMARY KEY,
  value TEXT NOT NULL,
  description TEXT,
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. Fee Catalog
CREATE TABLE IF NOT EXISTS fee_catalog (
  id SERIAL PRIMARY KEY,
  code VARCHAR(40) UNIQUE NOT NULL,
  name VARCHAR(120) NOT NULL,
  description TEXT,
  amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
  currency VARCHAR(10) NOT NULL DEFAULT 'INR',
  academic_year VARCHAR(20) NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. Local mirror of eidStack Schemas (Step 1)
CREATE TABLE IF NOT EXISTS schemas (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  schema_id TEXT UNIQUE NOT NULL,
  name VARCHAR(150) NOT NULL,
  version VARCHAR(30) NOT NULL,
  issuer_did TEXT,
  attributes JSONB NOT NULL,
  state VARCHAR(40) NOT NULL DEFAULT 'finished',
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. Local mirror of eidStack Credential Definitions (Step 2)
CREATE TABLE IF NOT EXISTS credential_definitions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cred_def_id TEXT UNIQUE NOT NULL,
  schema_id TEXT NOT NULL,
  schema_name VARCHAR(150),
  schema_version VARCHAR(30),
  tag VARCHAR(60) NOT NULL DEFAULT 'default',
  issuer_did TEXT,
  support_revocation BOOLEAN NOT NULL DEFAULT FALSE,
  state VARCHAR(40) NOT NULL DEFAULT 'finished',
  is_default_fee_receipt BOOLEAN NOT NULL DEFAULT FALSE,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8. Document Templates (eidStack /template)
CREATE TABLE IF NOT EXISTS document_templates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  doc_key TEXT UNIQUE NOT NULL,
  file_name VARCHAR(255) NOT NULL,
  content_type VARCHAR(120),
  size_bytes BIGINT,
  uploaded_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 9. Receipt / Credential Templates (Local + eidStack /predefined-templates)
CREATE TABLE IF NOT EXISTS receipt_templates (
  id SERIAL PRIMARY KEY,
  eidstack_template_id INTEGER UNIQUE,
  template_name VARCHAR(150) NOT NULL,
  template_version VARCHAR(30) NOT NULL DEFAULT '1.0',
  credential_type VARCHAR(20) NOT NULL DEFAULT 'standard' CHECK (credential_type IN ('standard', 'micro')),
  cred_def_id TEXT,
  schema_id TEXT,
  document_key TEXT,
  template_content TEXT NOT NULL,
  fields_meta JSONB DEFAULT '[]'::jsonb,
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 10. Payments (with idempotency & duplicate prevention)
CREATE TABLE IF NOT EXISTS payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_ref VARCHAR(80) UNIQUE NOT NULL,
  idempotency_key VARCHAR(120) UNIQUE,
  student_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  fee_catalog_id INTEGER REFERENCES fee_catalog(id) ON DELETE SET NULL,
  fee_type VARCHAR(120) NOT NULL,
  academic_year VARCHAR(20) NOT NULL,
  semester VARCHAR(30),
  amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
  currency VARCHAR(10) NOT NULL DEFAULT 'INR',
  payment_method VARCHAR(40) NOT NULL CHECK (payment_method IN ('UPI', 'CARD', 'NET_BANKING', 'CHALLAN', 'CASH')),
  payment_status VARCHAR(30) NOT NULL DEFAULT 'confirmed' CHECK (payment_status IN ('pending', 'confirmed', 'failed', 'refunded')),
  gateway_txn_id VARCHAR(120),
  confirmed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  paid_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_payments_student ON payments(student_id);
CREATE INDEX IF NOT EXISTS idx_payments_status ON payments(payment_status);

-- 11. Digital Fee Receipts (One receipt per payment -> prevents duplicates!)
CREATE TABLE IF NOT EXISTS receipts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_id VARCHAR(60) UNIQUE NOT NULL,
  payment_id UUID UNIQUE REFERENCES payments(id) ON DELETE RESTRICT,
  student_id UUID REFERENCES users(id) ON DELETE SET NULL,
  student_name VARCHAR(150) NOT NULL,
  roll_number VARCHAR(50) NOT NULL,
  department VARCHAR(120) NOT NULL,
  email VARCHAR(255),
  fee_type VARCHAR(120) NOT NULL,
  academic_year VARCHAR(20) NOT NULL,
  amount_paid NUMERIC(12, 2) NOT NULL CHECK (amount_paid > 0),
  currency VARCHAR(10) NOT NULL DEFAULT 'INR',
  payment_ref VARCHAR(80) UNIQUE NOT NULL,
  payment_date DATE NOT NULL,
  status VARCHAR(30) NOT NULL DEFAULT 'ISSUED' CHECK (status IN ('ISSUED', 'ACCEPTED', 'REVOKED', 'EXPIRED')),
  expires_at TIMESTAMPTZ NOT NULL,
  template_id INTEGER REFERENCES receipt_templates(id) ON DELETE SET NULL,
  integrity_hash VARCHAR(64) NOT NULL,
  signature_hmac VARCHAR(64) NOT NULL,
  -- SSI / eidStack fields
  ssi_status VARCHAR(40) NOT NULL DEFAULT 'not_issued',
  schema_id TEXT,
  cred_def_id TEXT,
  issuer_did TEXT,
  credential_exchange_id TEXT UNIQUE,
  out_of_band_id TEXT,
  short_url TEXT,
  invitation_url TEXT,
  verify_url TEXT NOT NULL,
  issued_by UUID REFERENCES users(id) ON DELETE SET NULL,
  attributes_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_receipts_student ON receipts(student_id);
CREATE INDEX IF NOT EXISTS idx_receipts_roll ON receipts(roll_number);
CREATE INDEX IF NOT EXISTS idx_receipts_exchange ON receipts(credential_exchange_id);

-- 12. Bulk Issuance Jobs (local mirror of eidStack /issuance/bulk/jobs)
CREATE TABLE IF NOT EXISTS bulk_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id VARCHAR(120) UNIQUE NOT NULL,
  file_name VARCHAR(255) NOT NULL,
  cred_def_id TEXT NOT NULL,
  flow_type VARCHAR(30) NOT NULL,
  document_key TEXT,
  status VARCHAR(30) NOT NULL DEFAULT 'pending',
  total_rows INTEGER NOT NULL DEFAULT 0,
  processed_count INTEGER NOT NULL DEFAULT 0,
  success_count INTEGER NOT NULL DEFAULT 0,
  failed_count INTEGER NOT NULL DEFAULT 0,
  email_counts JSONB DEFAULT '{}'::jsonb,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 13. SSI Proof Verification Requests (Step 4)
CREATE TABLE IF NOT EXISTS verification_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  proof_record_id TEXT UNIQUE,
  verification_type VARCHAR(30) NOT NULL CHECK (verification_type IN ('SSI_PROOF', 'RECEIPT_QR', 'RECEIPT_ID')),
  receipt_id VARCHAR(60),
  cred_def_id TEXT,
  requested_attributes JSONB DEFAULT '[]'::jsonb,
  requested_predicates JSONB DEFAULT '[]'::jsonb,
  comment TEXT,
  short_url TEXT,
  invitation_url TEXT,
  out_of_band_id TEXT,
  state VARCHAR(40) NOT NULL DEFAULT 'request-sent',
  verified BOOLEAN,
  issuer_trusted BOOLEAN,
  assurance VARCHAR(80),
  reason TEXT,
  revealed_attributes JSONB,
  integrity_valid BOOLEAN,
  outcome VARCHAR(40) NOT NULL DEFAULT 'PENDING' CHECK (outcome IN ('PENDING', 'VALID', 'UNTRUSTED_ISSUER', 'FAILED', 'ABANDONED')),
  verified_by UUID REFERENCES users(id) ON DELETE SET NULL,
  verifier_ip VARCHAR(64),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_verifications_outcome ON verification_requests(outcome);
CREATE INDEX IF NOT EXISTS idx_verifications_receipt ON verification_requests(receipt_id);

-- 14. Failed Verification & Fraud Detection Records
CREATE TABLE IF NOT EXISTS failed_verifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  verification_request_id UUID REFERENCES verification_requests(id) ON DELETE SET NULL,
  verification_type VARCHAR(30) NOT NULL,
  submitted_receipt_id VARCHAR(120),
  proof_record_id TEXT,
  failure_code VARCHAR(60) NOT NULL,
  severity VARCHAR(20) NOT NULL DEFAULT 'MEDIUM' CHECK (severity IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
  reason TEXT NOT NULL,
  submitted_payload JSONB,
  checked_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ip_address VARCHAR(64),
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_failed_verifications_code ON failed_verifications(failure_code);
CREATE INDEX IF NOT EXISTS idx_failed_verifications_created ON failed_verifications(created_at DESC);

-- 15. Audit Logs
CREATE TABLE IF NOT EXISTS audit_logs (
  id BIGSERIAL PRIMARY KEY,
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  user_email VARCHAR(255),
  user_role VARCHAR(30),
  action VARCHAR(100) NOT NULL,
  entity_type VARCHAR(60),
  entity_id TEXT,
  status VARCHAR(20) NOT NULL DEFAULT 'SUCCESS',
  details JSONB DEFAULT '{}'::jsonb,
  ip_address VARCHAR(64),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON audit_logs(action);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at DESC);
