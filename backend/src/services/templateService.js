/**
 * Safe HTML template interpolation for Fee Receipt templates.
 * Escapes all substituted attribute values to prevent stored XSS.
 */
function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderTemplateHtml(templateContent, attributes = {}) {
  if (!templateContent || typeof templateContent !== 'string') return '';
  return templateContent.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, key) => {
    const val = attributes[key];
    return val !== undefined && val !== null ? escapeHtml(val) : '';
  });
}

function extractPlaceholders(templateContent) {
  if (!templateContent || typeof templateContent !== 'string') return [];
  const found = new Set();
  const re = /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g;
  let match;
  while ((match = re.exec(templateContent)) !== null) {
    found.add(match[1]);
  }
  return Array.from(found);
}

module.exports = { escapeHtml, renderTemplateHtml, extractPlaceholders };
