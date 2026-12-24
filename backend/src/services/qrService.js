const QRCode = require('qrcode');

async function generateQrDataUrl(text, options = {}) {
  if (!text) return null;
  return QRCode.toDataURL(String(text), {
    errorCorrectionLevel: 'M',
    margin: 2,
    width: options.width || 280,
    color: {
      dark: '#0f172a',
      light: '#ffffff',
    },
  });
}

async function generateQrSvg(text, options = {}) {
  if (!text) return null;
  return QRCode.toString(String(text), {
    type: 'svg',
    errorCorrectionLevel: 'M',
    margin: 2,
    width: options.width || 240,
  });
}

module.exports = { generateQrDataUrl, generateQrSvg };
