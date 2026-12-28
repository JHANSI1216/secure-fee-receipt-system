import React from 'react';

const STATUS_STYLE = {
  // Receipt & verification
  ISSUED: 'badge-info',
  CONFIRMED: 'badge-success',
  ACCEPTED: 'badge-success',
  VALID: 'badge-success',
  REVOKED: 'badge-danger',
  EXPIRED: 'badge-warning',
  FAILED: 'badge-danger',
  PENDING: 'badge-warning',
  ABANDONED: 'badge-neutral',
  UNTRUSTED_ISSUER: 'badge-warning',
  // SSI Offer / Proof states
  'offer-sent': 'badge-info',
  'request-received': 'badge-info',
  'request-sent': 'badge-info',
  'credential-issued': 'badge-success',
  done: 'badge-success',
  abandoned: 'badge-neutral',
  local_only: 'badge-neutral',
  pending_offer: 'badge-warning',
  // Bulk job states
  pending: 'badge-warning',
  processing: 'badge-info',
  completed: 'badge-success',
  failed: 'badge-danger',
  cancelled: 'badge-neutral',
  success: 'badge-success',
  // Severity & audit
  CRITICAL: 'badge-danger',
  HIGH: 'badge-danger',
  MEDIUM: 'badge-warning',
  LOW: 'badge-info',
  SUCCESS: 'badge-success',
  ACTIVE: 'badge-success',
  INACTIVE: 'badge-neutral',
};

export default function StatusBadge({ status, label }) {
  const key = String(status || 'unknown');
  const cls = STATUS_STYLE[key] || 'badge-neutral';
  const text = label || key.replace(/[_-]/g, ' ');
  return <span className={`badge ${cls}`}>{text}</span>;
}
