import React from 'react';

export default function Alert({ type = 'info', title, children, hint, onClose }) {
  if (!children && !title) return null;
  const cls = type === 'error' ? 'alert-error' : `alert-${type}`;
  return (
    <div className={`alert ${cls}`} role={type === 'error' ? 'alert' : 'status'}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
        <div>
          {title && <strong>{title}</strong>}
          <div>{children}</div>
          {hint && (
            <div style={{ marginTop: 4, fontSize: 12, opacity: 0.9 }}>
              <em>Hint:</em> {hint}
            </div>
          )}
        </div>
        {onClose && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Dismiss">
            ×
          </button>
        )}
      </div>
    </div>
  );
}
