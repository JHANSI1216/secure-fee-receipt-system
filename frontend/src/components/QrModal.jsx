import React, { useState } from 'react';
import StatusBadge from './StatusBadge';

export default function QrModal({ title, subtitle, qrDataUrl, linkUrl, status, statusLabel, extra, onClose, onRefreshStatus, refreshing }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    if (!linkUrl) return;
    try {
      await navigator.clipboard.writeText(linkUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h3>{title}</h3>
            {subtitle && <div className="text-muted" style={{ fontSize: 12.5 }}>{subtitle}</div>}
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
            ✕ Close
          </button>
        </div>

        <div className="qr-box">
          {status && <StatusBadge status={status} label={statusLabel} />}
          {qrDataUrl ? (
            <img src={qrDataUrl} alt="QR Code" />
          ) : (
            <div className="text-muted">No QR code available.</div>
          )}

          {linkUrl && (
            <div style={{ width: '100%' }}>
              <div className="mono" style={{ background: '#fff', padding: '8px 10px', borderRadius: 6, border: '1px solid #e2e8f0', fontSize: 11.5 }}>
                {linkUrl}
              </div>
              <div className="btn-row" style={{ justifyContent: 'center', marginTop: 10 }}>
                <button type="button" className="btn btn-primary btn-sm" onClick={handleCopy}>
                  {copied ? '✓ Copied!' : 'Copy Link'}
                </button>
                <a className="btn btn-outline btn-sm" href={linkUrl} target="_blank" rel="noreferrer">
                  Open Link ↗
                </a>
                {onRefreshStatus && (
                  <button type="button" className="btn btn-outline btn-sm" onClick={onRefreshStatus} disabled={refreshing}>
                    {refreshing ? 'Checking…' : 'Check Status'}
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {extra && <div className="mt-3">{extra}</div>}
      </div>
    </div>
  );
}
