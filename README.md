# Secure Fee Receipt Generation & Verification System

**Team No:** `23B-CSM-IDS-7`  
**Team Members:**
- K. Suma Sri — Web Portal & Frontend Developer
- K. Varshitha — Verification & Fraud Detection Developer
- G. Jhansi Lakshmi — Credential Issuance Developer
- P. Girisha — Authentication & Security Developer
- K. Gowthami — Receipt Template Developer

---

## Technology Stack (Strictly from Project Specification)

| Technology | Purpose |
| :--- | :--- |
| **React.js** | Frontend SPA portal (pure JSX + plain CSS, Vite dev/build) |
| **Node.js** | Backend runtime (Node 18+ built-in `fetch`, `crypto`, `FormData`) |
| **Express.js** | REST API server, middleware, RBAC, SSE live-progress proxy |
| **PostgreSQL** | Relational database (`pg` driver, parameterized SQL, transactions) |
| **BCOVRIN Testnet + Credo-TS (SSI)** | Self-Sovereign Identity via **eidStack API v1** (`https://e-idstack-multitenant.e-idstack.com/api/v1`) |
| **QR Code** | Server-side QR code generation (`qrcode`) for wallet offers & verification deep-links |
| **REST API** | JSON REST communication (+ SSE stream proxy for bulk job progress) |

---

## Role-Based Login Setup (4 Roles)

Authentication supports **both** standard Email/Password login (`crypto.scryptSync` + HS256 JWT) **and** **Passwordless OTP Login** (6-digit single-use code + magic token hashed in PostgreSQL), backed by dynamic database RBAC (`roles`, `permissions`, `role_permissions`).

| Role | Demo Email | Demo Password | Key Capabilities |
| :--- | :--- | :--- | :--- |
| **`admin`** | `admin@college.edu` | `Admin@123` | System dashboard, eidStack `GET /whoami` key health, user CRUD, dynamic role-permission matrix, audit logs, full access across workflows |
| **`issuer`** | `issuer@college.edu` | `Issuer@123` | Step 1 Schemas, Step 2 CredDefs, Step 3 single OOB offers & fee receipts, Bulk CSV/Excel issuance (live SSE), Document & HTML receipt templates, revoke receipts |
| **`verifier`** | `verifier@college.edu` | `Verifier@123` | Step 4 SSI Proof Requests (QR + selective disclosure + predicates), Receipt ID & claimed-value tamper checks, Failed Verifications & Fraud log |
| **`student`** | `student@college.edu` | `Student@123` | Online fee payment (auto-generates receipt + QR + optional SSI offer), view/print formatted receipts, accept wallet offers, share verification QR |

Students can also self-register on the Login screen (self-registration strictly assigns the `student` role).

> **Dev OTP Note:** With `SHOW_DEV_OTP=true` in `backend/.env`, passwordless OTP codes are returned in the API response and logged to the server console so the flow can be tested without an external email gateway. Set `SHOW_DEV_OTP=false` in production.

---

## Architecture & Security Highlights

- **Server-Side API Key Isolation:** `EIDSTACK_API_KEY` stays strictly in `backend/.env` and is **never** sent to React.
- **No `x-tenant-id` Header:** Every call to eidStack sends `Authorization: Bearer <key>` only (avoiding `403 TENANT_MISMATCH`).
- **URL Encoding & Prefix Handling:** `schemaId` and `credDefId` are encoded with `encodeURIComponent(...)`, and `e-id-templates/` is automatically stripped for `/template/{key}` path calls.
- **SSE Progress Proxy:** Browser `EventSource` cannot attach `Authorization` headers, so `GET /api/bulk/jobs/:jobId/progress` proxies eidStack's live SSE stream server-side, consumed via authenticated `fetch` streaming in React.
- **Trust Registry Enforcement:** Proof verification accepts a proof **ONLY** when both `verified === true` AND `issuerTrusted === true` (`TRUSTED_ISSUER`). `CRYPTOGRAPHICALLY_VALID_UNTRUSTED_ISSUER` is flagged and logged.
- **Duplicate & Tamper Prevention:**
  - PostgreSQL `UNIQUE` constraints on `payments.payment_ref`, `payments.idempotency_key`, and `receipts.payment_id`.
  - Canonical **SHA-256 hash + HMAC-SHA256 signature** verified on every receipt check — catches DB tampering, fake IDs, altered printed amounts/roll numbers, revocations, and expirations.
  - Every failed check is recorded in `failed_verifications` with failure code, severity, reason, and IP address.
- **XSS-Safe Template Preview:** HTML template variables are escaped during interpolation and previewed inside a sandboxed `<iframe sandbox="allow-same-origin">` (no `allow-scripts`).

---

## Complete eidStack API Coverage

All endpoints from the **eidStack API Guide** are implemented in `backend/src/services/eidstackClient.js`:

- `GET /whoami` — key & tenant diagnostic
- `POST /issuance/schema`, `GET /issuance/schemas`, `GET /issuance/schemas/{schemaId}`
- `POST /issuance/credential-definition`, `GET /issuance/credential-definitions`, `GET /issuance/credential-definitions/{credDefId}`
- `POST /issuance/oob-offer`, `GET /issuance/offerStatus?credentialExchangeId=`, `GET /issuance/issued-credentials`
- `POST /issuance/bulk/upload`, `GET /issuance/bulk/jobs`, `GET /issuance/bulk/jobs/{jobId}`, `GET /issuance/bulk/jobs/{jobId}/progress` (SSE), `GET /issuance/bulk/jobs/{jobId}/details`, `GET /issuance/bulk/jobs/{jobId}/export`, `POST /issuance/bulk/jobs/{jobId}/retry`, `DELETE /issuance/bulk/jobs/{jobId}`
- `POST /template/upload`, `GET /template`, `GET /template/{key}`, `DELETE /template/{key}`, `GET /template/view/{key}`
- `POST /predefined-templates`, `GET /predefined-templates`, `GET /predefined-templates/{id}`, `PUT /predefined-templates/{id}`, `DELETE /predefined-templates/{id}`, `POST /predefined-templates/{id}/issue-oob`
- `POST /verification/createproofRequest`, `GET /verification/proofStatus?proofRecordId=`

---

## Setup & Run Instructions

### 1. Prerequisites
- **Node.js** `>= 18.0.0` (LTS recommended)
- **PostgreSQL** `>= 14`

On Windows (if not already installed):
```powershell
winget install OpenJS.NodeJS.LTS
winget install PostgreSQL.PostgreSQL.16
```

### 2. Create the PostgreSQL Database
```sql
CREATE DATABASE secure_fee_receipts;
```

### 3. Configure Environment Variables
Copy `backend/.env.example` to `backend/.env` and update:
- `DATABASE_URL` (or `PGHOST`, `PGPORT`, `PGDATABASE`, `PGUSER`, `PGPASSWORD`)
- `JWT_SECRET`, `OTP_SECRET`, `RECEIPT_HMAC_SECRET`
- `EIDSTACK_API_KEY=eid_test_...` (optional for local receipt mode; required for live BCOVRIN Testnet SSI calls)

### 4. Install Dependencies & Initialize Database
```powershell
npm run install:all
npm run db:init
```
`npm run db:init` creates all 15 PostgreSQL tables (`src/db/schema.sql`) and seeds roles, permissions, 4 demo role accounts, the fee catalog, default HTML receipt template, system settings, and a sample receipt (`RCPT-2026-DEMO01`).

### 5. Start Backend & Frontend
In Terminal 1:
```powershell
npm run dev:backend
```
In Terminal 2:
```powershell
npm run dev:frontend
```

- **Frontend Portal:** `http://localhost:5173`
- **Public QR Verifier:** `http://localhost:5173/verify?receiptId=RCPT-2026-DEMO01`
- **Backend REST API:** `http://localhost:5000/api/health`

---

## Testing Tamper Detection Locally

1. Log in as **student** (`student@college.edu` / `Student@123`), pay a fee, and note the generated `receipt_id`.
2. Log in as **verifier** (`verifier@college.edu` / `Verifier@123`), verify the `receipt_id` → **VALID**.
3. Try verifying a fake ID (`RCPT-FAKE-999`) → logged as `FAKE_RECEIPT`.
4. Try verifying a real ID with a wrong claimed amount → logged as `ALTERED_DOCUMENT_VALUES`.
5. Run an unauthorized `UPDATE receipts SET amount_paid = 1.00 WHERE receipt_id = 'RCPT-2026-DEMO01';` in PostgreSQL, then verify again → immediately flagged as `TAMPERED_DATA` (`CRITICAL`).
