function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ success: false, message: 'Authentication required.' });
    }
    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        error: 'ROLE_FORBIDDEN',
        message: `Access denied. Requires role: ${allowedRoles.join(' or ')}.`,
      });
    }
    next();
  };
}

function requirePermission(...requiredPermissions) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ success: false, message: 'Authentication required.' });
    }
    const userPerms = req.user.permissions || [];
    const hasAny = requiredPermissions.some((p) => userPerms.includes(p));
    if (!hasAny) {
      return res.status(403).json({
        success: false,
        error: 'PERMISSION_DENIED',
        message: `Access denied. Missing required permission: ${requiredPermissions.join(' or ')}.`,
      });
    }
    next();
  };
}

module.exports = { requireRole, requirePermission };
