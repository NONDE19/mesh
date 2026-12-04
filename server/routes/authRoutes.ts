import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import type Database from 'better-sqlite3';
import { Router } from 'express';
import { z } from 'zod';
import { UserProfile, UserRole } from '../../src/types/coopmesh.ts';
import { getDb } from '../db/database.ts';
import { rateLimit, requireAuth, requireRole, signAuthToken } from '../middleware/auth.ts';
import { recomputeTopology } from '../network/topologyEngine.ts';

export const authRouter = Router();

type DemoUser = {
  id: string;
  email: string;
  full_name: string;
  role: UserRole;
  is_active: number;
};

export function findDemoUser(
  db: Database.Database,
  role: UserRole,
  production = false
): DemoUser | undefined {
  if (production) {
    if (role === 'CUSTOMER') {
      return db
        .prepare('SELECT id, email, full_name, role, is_active FROM users WHERE id = ? AND role = ? AND is_active = 1')
        .get('USR-CUST-1', 'CUSTOMER') as DemoUser | undefined;
    }

    if (role === 'OPERATOR') {
      return db
        .prepare('SELECT id, email, full_name, role, is_active FROM users WHERE id = ? AND role = ? AND is_active = 1')
        .get('USR-OP-1', 'OPERATOR') as DemoUser | undefined;
    }

    return undefined;
  }

  if (role === 'CUSTOMER') {
    const preferredCustomer = db
      .prepare('SELECT id, email, full_name, role, is_active FROM users WHERE id = ? AND role = ? AND is_active = 1')
      .get('USR-CUST-1', 'CUSTOMER') as DemoUser | undefined;
    if (preferredCustomer) return preferredCustomer;
  }

  return db
    .prepare('SELECT id, email, full_name, role, is_active FROM users WHERE role = ? AND is_active = 1 ORDER BY id ASC LIMIT 1')
    .get(role) as DemoUser | undefined;
}

function buildUserProfile(userId: string): UserProfile | null {
  const db = getDb();
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as
    | {
        id: string;
        email: string;
        full_name: string;
        phone_number: string;
        role: UserRole;
        is_active: number;
        created_at: string;
      }
    | undefined;
  if (!user) return null;

  const wallet = db.prepare('SELECT balance FROM wallets WHERE user_id = ?').get(userId) as { balance: number } | undefined;
  const flt = db.prepare('SELECT float_balance FROM agent_floats WHERE user_id = ?').get(userId) as
    | { float_balance: number }
    | undefined;
  const dev = db.prepare('SELECT id FROM devices WHERE user_id = ? LIMIT 1').get(userId) as { id: string } | undefined;

  return {
    id: user.id,
    email: user.email,
    fullName: user.full_name,
    phoneNumber: user.phone_number,
    role: user.role,
    isActive: user.is_active === 1,
    walletBalance: wallet?.balance ?? 0,
    agentFloat: flt?.float_balance ?? 0,
    deviceId: dev?.id ?? null,
    createdAt: user.created_at,
  };
}

const registerSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6).max(100),
  fullName: z.string().min(2).max(100),
  phoneNumber: z.string().min(8).max(20),
});

authRouter.post('/auth/register', rateLimit(20, 60_000), (req, res) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid registration details.', details: parsed.error.flatten() });
    return;
  }

  const db = getDb();
  const existing = db
    .prepare('SELECT id FROM users WHERE email = ? OR phone_number = ?')
    .get(parsed.data.email.toLowerCase(), parsed.data.phoneNumber.trim());
  if (existing) {
    res.status(409).json({ error: 'An account with that email or phone number already exists.' });
    return;
  }

  const userId = `USR-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  const walletId = `WLT-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  const deviceId = `DEV-CUST-${crypto.randomUUID().slice(0, 4).toUpperCase()}`;
  const now = new Date().toISOString();
  const passwordHash = bcrypt.hashSync(parsed.data.password, 10);

  const tx = db.transaction(() => {
    db.prepare(`
      INSERT INTO users (id, email, password_hash, full_name, phone_number, role, is_active, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 'CUSTOMER', 1, ?, ?)
    `).run(userId, parsed.data.email.toLowerCase(), passwordHash, parsed.data.fullName.trim(), parsed.data.phoneNumber.trim(), now, now);

    db.prepare(`
      INSERT INTO wallets (id, user_id, balance, currency, updated_at)
      VALUES (?, ?, 250, 'ZMW', ?)
    `).run(walletId, userId, now);

    // Provision a virtual customer phone near the rural community
    db.prepare(`
      INSERT INTO devices (
        id, user_id, display_name, role, device_type, x, y,
        cellular_signal_strength, cellular_state, manual_cellular_override,
        is_active, wireless_range, battery_level, relay_capable, relay_available,
        gateway_capable, gateway_enabled, status, last_seen_at
      ) VALUES (?, ?, ?, 'CUSTOMER', 'Virtual Smartphone', 210, 390, 0, 'NONE', 'AUTO', 1, 175, 95, 1, 1, 0, 0, 'ONLINE', ?)
    `).run(deviceId, userId, `${parsed.data.fullName.split(' ')[0]} Phone`, now);
  });

  tx();
  recomputeTopology(db);

  const profile = buildUserProfile(userId)!;
  const token = signAuthToken({
    id: profile.id,
    email: profile.email,
    fullName: profile.fullName,
    role: profile.role,
  });

  res.status(201).json({ token, user: profile });
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

authRouter.post('/auth/login', rateLimit(30, 60_000), (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Valid email and password are required.' });
    return;
  }

  const db = getDb();
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(parsed.data.email.toLowerCase()) as
    | { id: string; email: string; password_hash: string; full_name: string; role: UserRole; is_active: number }
    | undefined;

  if (!user || !bcrypt.compareSync(parsed.data.password, user.password_hash)) {
    res.status(401).json({ error: 'Invalid email or password.' });
    return;
  }
  if (user.is_active !== 1) {
    res.status(403).json({ error: 'Account is deactivated. Contact System Administrator.' });
    return;
  }

  const profile = buildUserProfile(user.id)!;
  const token = signAuthToken({
    id: profile.id,
    email: profile.email,
    fullName: profile.fullName,
    role: profile.role,
  });

  db.prepare(`
    INSERT INTO audit_logs (id, user_id, action, resource_type, resource_id, details_json, created_at)
    VALUES (?, ?, 'USER_LOGIN', 'USER', ?, '{}', ?)
  `).run(`AUD-${crypto.randomUUID().slice(0, 8)}`, user.id, user.id, new Date().toISOString());

  res.json({ token, user: profile });
});

const demoLoginSchema = z.object({
  role: z.enum(['ADMIN', 'AGENT', 'CUSTOMER', 'OPERATOR']),
});

authRouter.post('/auth/demo-login', rateLimit(40, 60_000), (req, res) => {
  const parsed = demoLoginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Select a valid demo role.' });
    return;
  }

  const db = getDb();
  const isProduction = process.env.NODE_ENV === 'production';
  const user = findDemoUser(db, parsed.data.role, isProduction);

  if (!user) {
    res.status(404).json({ error: `No active demo account available for role ${parsed.data.role}.` });
    return;
  }

  const profile = buildUserProfile(user.id)!;
  const token = signAuthToken({
    id: profile.id,
    email: profile.email,
    fullName: profile.fullName,
    role: profile.role,
  });

  res.json({ token, user: profile });
});

authRouter.get('/auth/me', requireAuth, (req, res) => {
  const profile = buildUserProfile(req.user!.id);
  if (!profile) {
    res.status(404).json({ error: 'User profile not found.' });
    return;
  }
  res.json({ user: profile });
});

authRouter.get('/auth/directory', requireAuth, (_req, res) => {
  const db = getDb();
  const rows = db
    .prepare('SELECT id, full_name, phone_number, role FROM users WHERE is_active = 1 ORDER BY role, full_name')
    .all() as Array<{ id: string; full_name: string; phone_number: string; role: UserRole }>;
  res.json({
    accounts: rows.map((r) => ({
      id: r.id,
      fullName: r.full_name,
      phoneNumber: r.phone_number,
      role: r.role,
    })),
  });
});

// Admin-only User & Account Management
authRouter.get('/users', requireAuth, requireRole('ADMIN'), (_req, res) => {
  const db = getDb();
  const rows = db.prepare('SELECT id FROM users ORDER BY created_at ASC').all() as Array<{ id: string }>;
  const users = rows.map((r) => buildUserProfile(r.id)).filter(Boolean);
  res.json({ users });
});

const adminUpdateUserSchema = z.object({
  role: z.enum(['ADMIN', 'AGENT', 'CUSTOMER', 'OPERATOR']).optional(),
  isActive: z.boolean().optional(),
  walletBalance: z.number().min(0).max(1_000_000).optional(),
  agentFloat: z.number().min(0).max(5_000_000).optional(),
});

authRouter.patch('/users/:id', requireAuth, requireRole('ADMIN'), (req, res) => {
  const parsed = adminUpdateUserSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid user update payload.', details: parsed.error.flatten() });
    return;
  }

  const db = getDb();
  const targetId = req.params.id;
  const existing = db.prepare('SELECT id, role FROM users WHERE id = ?').get(targetId) as
    | { id: string; role: UserRole }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }

  const now = new Date().toISOString();
  const tx = db.transaction(() => {
    if (parsed.data.role !== undefined) {
      db.prepare('UPDATE users SET role = ?, updated_at = ? WHERE id = ?').run(parsed.data.role, now, targetId);
      if (parsed.data.role === 'AGENT') {
        const hasFloat = db.prepare('SELECT id FROM agent_floats WHERE user_id = ?').get(targetId);
        if (!hasFloat) {
          db.prepare('INSERT INTO agent_floats (id, user_id, float_balance, currency, updated_at) VALUES (?, ?, 5000, \'ZMW\', ?)').run(
            `FLT-${crypto.randomUUID().slice(0, 6)}`,
            targetId,
            now
          );
        }
      }
    }
    if (parsed.data.isActive !== undefined) {
      db.prepare('UPDATE users SET is_active = ?, updated_at = ? WHERE id = ?').run(parsed.data.isActive ? 1 : 0, now, targetId);
    }
    if (parsed.data.walletBalance !== undefined) {
      db.prepare('UPDATE wallets SET balance = ?, updated_at = ? WHERE user_id = ?').run(parsed.data.walletBalance, now, targetId);
    }
    if (parsed.data.agentFloat !== undefined) {
      const hasFloat = db.prepare('SELECT id FROM agent_floats WHERE user_id = ?').get(targetId);
      if (hasFloat) {
        db.prepare('UPDATE agent_floats SET float_balance = ?, updated_at = ? WHERE user_id = ?').run(parsed.data.agentFloat, now, targetId);
      } else {
        db.prepare('INSERT INTO agent_floats (id, user_id, float_balance, currency, updated_at) VALUES (?, ?, ?, \'ZMW\', ?)').run(
          `FLT-${crypto.randomUUID().slice(0, 6)}`,
          targetId,
          parsed.data.agentFloat,
          now
        );
      }
    }

    db.prepare(`
      INSERT INTO audit_logs (id, user_id, action, resource_type, resource_id, details_json, created_at)
      VALUES (?, ?, 'ADMIN_UPDATE_USER', 'USER', ?, ?, ?)
    `).run(`AUD-${crypto.randomUUID().slice(0, 8)}`, req.user!.id, targetId, JSON.stringify(parsed.data), now);
  });

  tx();
  res.json({ user: buildUserProfile(targetId) });
});
