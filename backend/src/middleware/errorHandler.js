const multer = require('multer');
const { EidStackError } = require('../services/eidstackClient');

function errorHandler(err, req, res, _next) {
  if (err instanceof EidStackError) {
    return res.status(err.statusCode || 502).json({
      success: false,
      statusCode: err.statusCode || 502,
      error: err.errorCode,
      message: err.message,
      hint: err.hint || undefined,
      details: err.details || undefined,
    });
  }

  if (err instanceof multer.MulterError) {
    const message =
      err.code === 'LIMIT_FILE_SIZE'
        ? 'Uploaded file exceeds the allowed size limit (3 MB for bulk CSV/Excel, 10 MB for document templates).'
        : err.message;
    return res.status(400).json({ success: false, error: err.code, message });
  }

  // PostgreSQL unique violation
  if (err && err.code === '23505') {
    return res.status(409).json({
      success: false,
      error: 'DUPLICATE_RECORD',
      message: 'A record with the same unique identifier already exists.',
      details: err.detail || undefined,
    });
  }

  // PostgreSQL invalid UUID syntax
  if (err && err.code === '22P02') {
    return res.status(400).json({
      success: false,
      error: 'INVALID_INPUT',
      message: 'Invalid identifier format provided.',
    });
  }

  console.error('[Server Error]', err);
  const status = err.statusCode || err.status || 500;
  return res.status(status).json({
    success: false,
    error: err.code || 'INTERNAL_ERROR',
    message: err.message || 'An unexpected server error occurred.',
  });
}

module.exports = errorHandler;
