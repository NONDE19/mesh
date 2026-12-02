import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../db/database.ts';
import { PREDEFINED_SCENARIOS } from '../db/seed.ts';
import { requireAuth, requireRole } from '../middleware/auth.ts';
import { simulationCoordinator } from '../simulation/simulationEngine.ts';

export const simulationRouter = Router();

simulationRouter.get('/simulation/state', requireAuth, (_req, res) => {
  const db = getDb();
  res.json({ state: simulationCoordinator.getState(db) });
});

simulationRouter.post('/simulation/start', requireAuth, requireRole('ADMIN', 'OPERATOR', 'AGENT'), (_req, res) => {
  const db = getDb();
  res.json({ state: simulationCoordinator.start(db) });
});

simulationRouter.post('/simulation/pause', requireAuth, requireRole('ADMIN', 'OPERATOR', 'AGENT'), (_req, res) => {
  const db = getDb();
  res.json({ state: simulationCoordinator.pause(db) });
});

simulationRouter.post('/simulation/resume', requireAuth, requireRole('ADMIN', 'OPERATOR', 'AGENT'), (_req, res) => {
  const db = getDb();
  res.json({ state: simulationCoordinator.resume(db) });
});

simulationRouter.post('/simulation/step', requireAuth, requireRole('ADMIN', 'OPERATOR', 'AGENT'), (_req, res) => {
  const db = getDb();
  res.json({ state: simulationCoordinator.step(db) });
});

simulationRouter.post('/simulation/reset', requireAuth, requireRole('ADMIN', 'OPERATOR'), (req, res) => {
  const fullReset = Boolean(req.body?.fullReset);
  if (fullReset && req.user!.role !== 'ADMIN') {
    res.status(403).json({ error: 'Only System Administrators can perform a full database reset.' });
    return;
  }
  const db = getDb();
  res.json({ state: simulationCoordinator.reset(db, fullReset) });
});

simulationRouter.post('/simulation/recharge', requireAuth, requireRole('ADMIN', 'OPERATOR', 'AGENT'), (req, res) => {
  const db = getDb();
  const deviceId = typeof req.body?.deviceId === 'string' ? req.body.deviceId : undefined;
  res.json({ state: simulationCoordinator.rechargeBatteries(db, deviceId) });
});

const updateConfigSchema = z.object({
  speed: z.union([z.literal(0.5), z.literal(1), z.literal(2), z.literal(5), z.literal(10), z.literal(20)]).optional(),
  routingMode: z.enum(['BFS_SHORTEST_HOP', 'DIJKSTRA_WEIGHTED']).optional(),
  communicationMode: z.enum(['CONVENTIONAL', 'COOPERATIVE']).optional(),
  hopLimit: z.number().int().min(1).max(12).optional(),
  messageRetryLimit: z.number().int().min(0).max(5).optional(),
  messageExpiryMs: z.number().int().min(2000).max(120000).optional(),
  congestionFactor: z.number().min(0).max(0.9).optional(),
  seed: z.number().int().min(1).max(9999999).optional(),
  dropNextResponse: z.boolean().optional(),
  topologicalMapEnabled: z.boolean().optional(),
});

simulationRouter.patch('/simulation/config', requireAuth, requireRole('ADMIN', 'OPERATOR', 'AGENT', 'CUSTOMER'), (req, res) => {
  const parsed = updateConfigSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid simulation configuration.', details: parsed.error.flatten() });
    return;
  }

  // Customers/Agents may switch communicationMode or routingMode for demonstration comparison;
  // core engine parameters (hopLimit, congestionFactor, seed) require Admin/Operator
  const isCoreParam =
    parsed.data.hopLimit !== undefined ||
    parsed.data.messageRetryLimit !== undefined ||
    parsed.data.messageExpiryMs !== undefined ||
    parsed.data.congestionFactor !== undefined ||
    parsed.data.seed !== undefined;

  if (isCoreParam && req.user!.role !== 'ADMIN' && req.user!.role !== 'OPERATOR') {
    res.status(403).json({ error: 'Only Admin or Operator roles can adjust core network parameters.' });
    return;
  }

  const db = getDb();
  res.json({ state: simulationCoordinator.updateConfig(db, parsed.data) });
});

simulationRouter.get('/simulation/scenarios', requireAuth, (_req, res) => {
  res.json({ scenarios: PREDEFINED_SCENARIOS });
});

simulationRouter.post('/simulation/scenarios/:id', requireAuth, requireRole('ADMIN', 'OPERATOR', 'AGENT'), (req, res) => {
  try {
    const db = getDb();
    const state = simulationCoordinator.loadScenario(db, req.params.id);
    res.json({ state, scenarioId: req.params.id });
  } catch (err) {
    res.status(404).json({ error: err instanceof Error ? err.message : 'Scenario not found.' });
  }
});
