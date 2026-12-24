const path = require('path');
const multer = require('multer');

const BULK_ALLOWED_EXT = new Set(['.csv', '.xlsx', '.xls']);
const TEMPLATE_ALLOWED_EXT = new Set(['.pdf', '.doc', '.docx', '.png', '.jpg', '.jpeg', '.html', '.htm']);

// Bulk upload: CSV/Excel up to 3 MB per eidStack API guide
const bulkUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 3 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (!BULK_ALLOWED_EXT.has(ext)) {
      return cb(new Error('Only .csv, .xlsx, or .xls files are allowed for bulk issuance (max 3 MB, 2,000 rows).'));
    }
    cb(null, true);
  },
});

// Document template upload: PDF, Word, PNG, JPEG, HTML up to 10 MB per eidStack API guide
const templateUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (!TEMPLATE_ALLOWED_EXT.has(ext)) {
      return cb(new Error('Only PDF, Word (.doc/.docx), PNG, JPEG, or HTML files are allowed (max 10 MB).'));
    }
    cb(null, true);
  },
});

module.exports = { bulkUpload, templateUpload };
