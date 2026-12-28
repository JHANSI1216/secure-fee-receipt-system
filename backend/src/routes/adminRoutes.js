const crypto = require('crypto');
const express = require('express');
const env = require('../config/env');
const { query, withTransaction } = require('../db/pool');
const { authenticate, loadUserWithPermissions } = require('../middleware/auth');
const { requireRole, requirePermission } = require('../middleware/rbac');
const { hashPassword } = require('../services/cryptoService');
const eidstack = require('../services/eidstackClient');
const { logAudit } = require('../services/auditService');

const router = express.Router();

// Non-sensitive runtime status (used by topbar status pill for any authenticated user)
router.get('/system-status', authenticate, async (req, res) => {
  const configured = eidstack.isConfigured('any');
  let whoamiData = null;
  let error = null;

  if (configured && req.user.role === 'admin') {
    try {
      const resp = await eidstack.whoami();
      whoamiData = resp?.data || resp;
    } catch (err) {
      error = { code: err.errorCode, message: err.message, hint: err.hint };
    }
  }

  res.json({
    success: true,
    data: {
      eidstackConfigured: configured,
      eidstackBaseUrl: env.eidstackBaseUrl,
      scopesConfigured: {
        issuance: eidstack.isConfigured('issuance'),
        verification: eidstack.isConfigured('verification'),
        read: eidstack.isConfigured('read'),
      },
      whoami: whoamiData,
      error,
    },
  });
});

// Live eidStack GET /whoami diagnostic (Admin only)
router.get('/eidstack/whoami', authenticate, requireRole('admin'), async (req, res, next) => {
  try {
    const resp = await eidstack.whoami();
    res.json({ success: true, data: resp?.data || resp });
  } catch (err) {
    next(err);
  }
});

// --- Users CRUD ---
router.get('/users', authenticate, requirePermission('admin:users'), async (req, res, next) => {
  try {
    const { role, search } = req.query;
    const conditions = [];
    const params = [];

    if (role) {
      params.push(String(role));
      conditions.push(`r.name = $${params.length}`);
    }
    if (search) {
      params.push(`%${String(search).trim()}%`);
      conditions.push(`(u.full_name ILIKE $${params.length} OR u.email ILIKE $${params.length} OR COALESCE(u.roll_number,'') ILIKE $${params.length})`);
    }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

    const result = await query(
      `SELECT u.id, u.full_name, u.email, u.roll_number, u.department, u.phone, u.is_active,
              u.last_login_at, u.created_at,
              r.name AS role, r.display_name AS role_display_name
       FROM users u
       JOIN roles r ON r.id = u.role_id
       ${where}
       ORDER BY u.created_at DESC`,
      params
    );

    res.json({ success: true, data: { items: result.rows, total: result.rowCount } });
  } catch (err) {
    next(err);
  }
});

router.post('/users', authenticate, requirePermission('admin:users'), async (req, res, next) => {
  try {
    const { fullName, email, password, role, rollNumber, department, phone } = req.body || {};
    if (!fullName || !email || !role) {
      return res.status(400).json({ success: false, message: 'fullName, email, and role are required.' });
    }
    const roleRes = await query(`SELECT id FROM roles WHERE name = $1`, [String(role)]);
    if (roleRes.rowCount === 0) {
      return res.status(400).json({ success: false, message: 'Invalid role. Must be admin, issuer, verifier, or student.' });
    }

    const effectivePassword = password && String(password).length >= 6
      ? String(password)
      : crypto.randomBytes(24).toString('hex');

    const created = await query(
      `INSERT INTO users (full_name, email, password_hash, role_id, roll_number, department, phone)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id`,
      [
        String(fullName).trim(),
        String(email).trim().toLowerCase(),
        hashPassword(effectivePassword),
        roleRes.rows[0].id,
        rollNumber ? String(rollNumber).trim().toUpperCase() : null,
        department ? String(department).trim() : null,
        phone ? String(phone).trim() : null,
      ]
    );
    const user = await loadUserWithPermissions(created.rows[0].id);

    await logAudit({
      req,
      action: 'ADMIN_CREATE_USER',
      entityType: 'user',
      entityId: user.id,
      details: { email: user.email, role: user.role },
    });

    res.status(201).json({ success: true, data: { user } });
  } catch (err) {
    next(err);
  }
});

router.patch('/users/:id', authenticate, requirePermission('admin:users'), async (req, res, next) => {
  try {
    const { id } = req.params;
    const { fullName, role, isActive, department, rollNumber, phone, password } = req.body || {};

    const existing = await query(`SELECT id FROM users WHERE id = $1`, [id]);
    if (existing.rowCount === 0) {
      return res.status(404).json({ success: false, message: 'User not found.' });
    }

    const updates = [];
    const params = [];

    if (fullName !== undefined) {
      params.push(String(fullName).trim());
      updates.push(`full_name = $${params.length}`);
    }
    if (department !== undefined) {
      params.push(department ? String(department).trim() : null);
      updates.push(`department = $${params.length}`);
    }
    if (rollNumber !== undefined) {
      params.push(rollNumber ? String(rollNumber).trim().toUpperCase() : null);
      updates.push(`roll_number = $${params.length}`);
    }
    if (phone !== undefined) {
      params.push(phone ? String(phone).trim() : null);
      updates.push(`phone = $${params.length}`);
    }
    if (typeof isActive === 'boolean') {
      if (id === req.user.id && !isActive) {
        return res.status(400).json({ success: false, message: 'You cannot deactivate your own admin account.' });
      }
      params.push(isActive);
      updates.push(`is_active = $${params.length}`);
    }
    if (role !== undefined) {
      const rRes = await query(`SELECT id FROM roles WHERE name = $1`, [String(role)]);
      if (rRes.rowCount === 0) {
        return res.status(400).json({ success: false, message: 'Invalid role.' });
      }
      params.push(rRes.rows[0].id);
      updates.push(`role_id = $${params.length}`);
    }
    if (password && String(password).length >= 6) {
      params.push(hashPassword(password));
      updates.push(`password_hash = $${params.length}`);
    }

    if (updates.length === 0) {
      return res.status(400).json({ success: false, message: 'No valid fields provided to update.' });
    }

    updates.push(`updated_at = NOW()`);
    params.push(id);
    await query(`UPDATE users SET ${updates.join(', ')} WHERE id = $${params.length}`, params);
    const updatedUser = await loadUserWithPermissions(id);

    await logAudit({
      req,
      action: 'ADMIN_UPDATE_USER',
      entityType: 'user',
      entityId: id,
      details: { role: updatedUser.role, isActive: updatedUser.is_active },
    });

    res.json({ success: true, data: { user: updatedUser } });
  } catch (err) {
    next(err);
  }
});

// --- Roles & Permission Matrix ---
router.get('/roles-permissions', authenticate, requirePermission('admin:permissions'), async (req, res, next) => {
  try {
    const rolesRes = await query(`SELECT id, name, display_name, description FROM roles ORDER BY id`);
    const permsRes = await query(`SELECT id, code, label, category, description FROM permissions ORDER BY category, code`);
    const linksRes = await query(`SELECT role_id, permission_id FROM role_permissions`);

    const rolePermMap = {};
    for (const r of rolesRes.rows) rolePermMap[r.name] = [];
    const roleIdToName = Object.fromEntries(rolesRes.rows.map((r) => [r.id, r.name]));
    const permIdToCode = Object.fromEntries(permsRes.rows.map((p) => [p.id, p.code]));
    for (const link of linksRes.rows) {
      const rn = roleIdToName[link.role_id];
      const pc = permIdToCode[link.permission_id];
      if (rn && pc) rolePermMap[rn].push(pc);
    }

    res.json({
      success: true,
      data: {
        roles: rolesRes.rows,
        permissions: permsRes.rows,
        rolePermissions: rolePermMap,
      },
    });
  } catch (err) {
    next(err);
  }
});

router.put('/roles/:roleName/permissions', authenticate, requirePermission('admin:permissions'), async (req, res, next) => {
  try {
    const { roleName } = req.params;
    const { permissionCodes } = req.body || {};
    if (!Array.isArray(permissionCodes)) {
      return res.status(400).json({ success: false, message: 'permissionCodes array is required.' });
    }

    // Prevent locking admin out of permission management
    const finalCodes = new Set(permissionCodes);
    if (roleName === 'admin') {
      finalCodes.add('admin:dashboard');
      finalCodes.add('admin:users');
      finalCodes.add('admin:permissions');
      finalCodes.add('admin:audit');
    }

    await withTransaction(async (client) => {
      const roleRes = await client.query(`SELECT id FROM roles WHERE name = $1`, [roleName]);
      if (roleRes.rowCount === 0) {
        const err = new Error('Role not found.');
        err.statusCode = 404;
        throw err;
      }
      const roleId = roleRes.rows[0].id;
      await client.query(`DELETE FROM role_permissions WHERE role_id = $1`, [roleId]);

      if (finalCodes.size > 0) {
        const permRes = await client.query(
          `SELECT id, code FROM permissions WHERE code = ANY($1::text[])`,
          [Array.from(finalCodes)]
        );
        for (const p of permRes.rows) {
          await client.query(
            `INSERT INTO role_permissions (role_id, permission_id) VALUES ($1, $2)`,
            [roleId, p.id]
          );
        }
      }
    });

    await logAudit({
      req,
      action: 'ADMIN_UPDATE_PERMISSIONS',
      entityType: 'role',
      entityId: roleName,
      details: { permissionCount: finalCodes.size },
    });

    res.json({ success: true, message: `Permissions updated for role '${roleName}'.`, data: { permissionCodes: Array.from(finalCodes) } });
  } catch (err) {
    next(err);
  }
});

// --- System Settings ---
router.get('/settings', authenticate, requireRole('admin', 'issuer'), async (req, res, next) => {
  try {
    const result = await query(`SELECT key, value, description, updated_at FROM system_settings ORDER BY key`);
    res.json({ success: true, data: { items: result.rows } });
  } catch (err) {
    next(err);
  }
});

router.put('/settings', authenticate, requireRole('admin', 'issuer'), async (req, res, next) => {
  try {
    const { settings } = req.body || {};
    if (!settings || typeof settings !== 'object') {
      return res.status(400).json({ success: false, message: 'settings object is required.' });
    }
    const allowedKeys = new Set(['institution_name', 'default_schema_id', 'default_cred_def_id', 'receipt_validity_days']);
    for (const [k, v] of Object.entries(settings)) {
      if (!allowedKeys.has(k)) continue;
      await query(
        `INSERT INTO system_settings (key, value, updated_by, updated_at)
         VALUES ($1, $2, $3, NOW())
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
        [k, String(v ?? ''), req.user.id]
      );
    }

    await logAudit({ req, action: 'SETTINGS_UPDATED', entityType: 'settings', details: settings });
    res.json({ success: true, message: 'Settings saved successfully.' });
  } catch (err) {
    next(err);
  }
});

// --- Audit Logs ---
router.get('/audit-logs', authenticate, requirePermission('admin:audit'), async (req, res, next) => {
  try {
    const { action, status, limit = 100, page = 1 } = req.query;
    const lim = Math.min(Math.max(Number(limit) || 100, 1), 250);
    const offset = (Math.max(Number(page) || 1, 1) - 1) * lim;
    const conds = [];
    const params = [];

    if (action) {
      params.push(`%${String(action).trim()}%`);
      conds.push(`action ILIKE $${params.length}`);
    }
    if (status) {
      params.push(String(status).trim().toUpperCase());
      conds.push(`status = $${params.length}`);
    }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';

    const countRes = await query(`SELECT COUNT(*)::int AS total FROM audit_logs ${where}`, params);
    params.push(lim, offset);
    const rowsRes = await query(
      `SELECT id, user_email, user_role, action, entity_type, entity_id, status, details, ip_address, created_at
       FROM audit_logs
       ${where}
       ORDER BY created_at DESC
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );

    res.json({
      success: true,
      data: {
        items: rowsRes.rows,
        total: countRes.rows[0].total,
        page: Number(page) || 1,
        limit: lim,
      },
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
