const net = require('net');
const tls = require('tls');
const env = require('../config/env');

function isRealValue(val) {
  return Boolean(val && !String(val).includes('paste_') && !String(val).includes('your_'));
}

function isEmailConfigured() {
  return Boolean(
    isRealValue(env.brevoApiKey) ||
    isRealValue(env.resendApiKey) ||
    (isRealValue(env.smtpHost) && isRealValue(env.smtpUser) && isRealValue(env.smtpPass))
  );
}

async function sendResendMail({ to, subject, text, html }) {
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.resendApiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: `Secure Fee Receipt Portal <${env.emailFrom}>`,
      to: [to],
      subject,
      text,
      html,
    }),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Resend API error (${res.status}): ${errText}`);
  }
}

async function sendBrevoMail({ to, subject, text, html }) {
  const res = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: {
      'api-key': env.brevoApiKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      sender: { name: 'Secure Fee Receipt Portal', email: env.emailFrom },
      to: [{ email: to }],
      subject,
      textContent: text,
      htmlContent: html,
    }),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Brevo API error (${res.status}): ${errText}`);
  }
}

/**
 * Minimal SMTP client using only Node.js built-in `net` and `tls` modules.
 * Supports SMTPS (port 465) and STARTTLS (port 587).
 */
function createSmtpSession(socket) {
  let buffer = '';
  let currentResolve = null;
  let currentReject = null;

  const onData = (chunk) => {
    buffer += chunk.toString('utf8');
    // Multi-line SMTP replies have '-' after the 3-digit code; final line has ' '
    const lines = buffer.split(/\r?\n/);
    if (lines[lines.length - 1] !== '') return; // wait for trailing CRLF
    const nonEmpty = lines.filter(Boolean);
    if (nonEmpty.length === 0) return;
    const lastLine = nonEmpty[nonEmpty.length - 1];
    if (/^\d{3}\s/.test(lastLine)) {
      const full = buffer;
      buffer = '';
      const code = Number(lastLine.slice(0, 3));
      const res = currentResolve;
      const rej = currentReject;
      currentResolve = null;
      currentReject = null;
      if (code >= 400) {
        rej?.(new Error(`SMTP error ${code}: ${lastLine.trim()}`));
      } else {
        res?.({ code, text: full });
      }
    }
  };

  socket.on('data', onData);
  socket.on('error', (err) => {
    if (currentReject) {
      const rej = currentReject;
      currentResolve = null;
      currentReject = null;
      rej(err);
    }
  });

  const waitReply = () =>
    new Promise((resolve, reject) => {
      currentResolve = resolve;
      currentReject = reject;
    });

  const sendCmd = async (cmd) => {
    const p = waitReply();
    socket.write(`${cmd}\r\n`);
    return p;
  };

  const upgradeTls = (host) =>
    new Promise((resolve, reject) => {
      socket.removeListener('data', onData);
      const tlsSocket = tls.connect(
        { socket, servername: host, rejectUnauthorized: true },
        () => resolve(createSmtpSession(tlsSocket))
      );
      tlsSocket.on('error', reject);
    });

  return { socket, waitReply, sendCmd, upgradeTls };
}

async function sendSmtpMail({ to, subject, text, html }) {
  if (!isEmailConfigured()) {
    throw new Error('SMTP email settings are not configured in backend/.env (SMTP_HOST, SMTP_USER, SMTP_PASS).');
  }

  const host = env.smtpHost;
  const port = env.smtpPort;
  const useImplicitTls = env.smtpSecure || port === 465;

  let session = await new Promise((resolve, reject) => {
    const sock = useImplicitTls
      ? tls.connect({ host, port, servername: host, rejectUnauthorized: true })
      : net.connect({ host, port });

    sock.setTimeout(15000);
    sock.on('timeout', () => sock.destroy(new Error('SMTP connection timed out')));
    sock.once('error', reject);

    const connectEvent = useImplicitTls ? 'secureConnect' : 'connect';
    sock.once(connectEvent, () => {
      sock.removeListener('error', reject);
      resolve(createSmtpSession(sock));
    });
  });

  try {
    await session.waitReply(); // 220 greeting
    await session.sendCmd(`EHLO ${env.smtpHeloDomain || 'localhost'}`);

    if (!useImplicitTls) {
      await session.sendCmd('STARTTLS');
      session = await session.upgradeTls(host);
      await session.sendCmd(`EHLO ${env.smtpHeloDomain || 'localhost'}`);
    }

    await session.sendCmd('AUTH LOGIN');
    await session.sendCmd(Buffer.from(env.smtpUser, 'utf8').toString('base64'));
    await session.sendCmd(Buffer.from(env.smtpPass, 'utf8').toString('base64'));

    const fromAddr = env.smtpFrom || env.smtpUser;
    await session.sendCmd(`MAIL FROM:<${fromAddr}>`);
    await session.sendCmd(`RCPT TO:<${to}>`);
    await session.sendCmd('DATA');

    const boundary = `----=_Part_${Date.now()}`;
    const headers = [
      `From: "Secure Fee Receipt Portal" <${fromAddr}>`,
      `To: <${to}>`,
      `Subject: ${subject}`,
      'MIME-Version: 1.0',
      `Content-Type: multipart/alternative; boundary="${boundary}"`,
    ].join('\r\n');

    const body = [
      headers,
      '',
      `--${boundary}`,
      'Content-Type: text/plain; charset=utf-8',
      '',
      text,
      '',
      `--${boundary}`,
      'Content-Type: text/html; charset=utf-8',
      '',
      html,
      '',
      `--${boundary}--`,
      '.',
    ].join('\r\n');

    await session.sendCmd(body);
    await session.sendCmd('QUIT');
  } finally {
    session.socket.end();
  }
}

async function sendOtpEmail({ to, fullName, role, otpCode, expiresInMinutes }) {
  const subject = `Your Login OTP: ${otpCode} — Secure Fee Receipt Portal`;
  const text = [
    `Hello ${fullName || 'User'},`,
    '',
    `Your one-time login code for the Secure Fee Receipt Portal (Role: ${role}) is: ${otpCode}`,
    `This code expires in ${expiresInMinutes} minutes.`,
    '',
    'If you did not request this code, please ignore this email.',
  ].join('\n');

  const html = `
    <div style="font-family:Segoe UI,Arial,sans-serif;max-width:520px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:10px;">
      <h2 style="margin:0 0 8px;color:#1e3a8a;">Secure Fee Receipt Portal</h2>
      <p style="color:#475569;margin:0 0 16px;">Hello <strong>${fullName || 'User'}</strong>, use this one-time code to sign in as <strong>${role}</strong>:</p>
      <div style="font-size:28px;font-weight:800;letter-spacing:6px;background:#eff6ff;color:#1d4ed8;padding:14px 20px;border-radius:8px;text-align:center;margin:16px 0;">
        ${otpCode}
      </div>
      <p style="color:#64748b;font-size:13px;margin:0;">This code expires in ${expiresInMinutes} minutes. Do not share it with anyone.</p>
    </div>
  `;

  if (env.brevoApiKey) {
    await sendBrevoMail({ to, subject, text, html });
  } else if (env.resendApiKey) {
    await sendResendMail({ to, subject, text, html });
  } else {
    await sendSmtpMail({ to, subject, text, html });
  }
}

module.exports = { isEmailConfigured, sendSmtpMail, sendOtpEmail };
