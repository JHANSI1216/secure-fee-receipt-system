const { query } = require('../db/pool');
const { verifyJwt } = require('../services/cryptoService');

async function loadUserWithPermissions(userId) {
  const res = await query(
    `SELECT u.id, u.full_name, u.email, u.roll_number, u.department, u.phone, u.is_active,
            u.last_login_at, u.created_at,
            r.id AS role_id, r.name AS role, r.display_name AS role_display_name,
            COALESCE(
              ARRAY_AGG(p.code ORDER BY p.code) FILTER (WHERE p.code IS NOT NULL),
              ARRAY[]::text[]
            ) AS permissions
     FROM users u
     JOIN roles r ON r.id = u.role_id
     LEFT JOIN role_permissions rp ON rp.role_id = r.id
     LEFT JOIN permissions p ON p.id = rp.permission_id
     WHERE u.id = $1
     GROUP BY u.id, r.id`,
    [userId]
  );
  return res.rowCount > 0 ? res.rows[0] : null;
}

function extractToken(req) {
  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  return null;
}

async function authenticate(req, res, next) {
  try {
    const token = extractToken(req);
    if (!token) {
      return res.status(401).json({ success: false, message: 'Authentication required. Missing Bearer token.' });
    }
    const payload = verifyJwt(token);
    const user = await loadUserWithPermissions(payload.sub);
    if (!user) {
      return res.status(401).json({ success: false, message: 'User account no longer exists.' });
    }
    if (!user.is_active) {
      return res.status(403).json({ success: false, message: 'Account is deactivated. Contact administrator.' });
    }
    req.user = user;
    next();
  } catch (err) {
    return res.status(401).json({ success: false, message: err.message || 'Invalid or expired authentication token.' });
  }
}

async function optionalAuth(req, res, next) {
  try {
    const token = extractToken(req);
    if (token) {
      const payload = verifyJwt(token);
      const user = await loadUserWithPermissions(payload.sub);
      if (user && user.is_active) {
        req.user = user;
      }
    }
  } catch {
    // Ignore invalid token for optional auth routes
  }
  next();
}

module.exports = { authenticate, optionalAuth, loadUserWithPermissions };
