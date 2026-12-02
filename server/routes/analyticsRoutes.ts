import { Router } from 'express';
import { z } from 'zod';
import { calculateMetrics, runComparisonExperiment } from '../analytics/analyticsService.ts';
import { SIMULATED_DATA_DISCLAIMER } from '../config/constants.ts';
import { getDb } from '../db/database.ts';
import { requireAuth, requireRole } from '../middleware/auth.ts';

export const analyticsRouter = Router();

analyticsRouter.get('/analytics/overview', requireAuth, (_req, res) => {
  const db = getDb();
  res.json({ metrics: calculateMetrics(db) });
});

analyticsRouter.get('/analytics/comparisons', requireAuth, (_req, res) => {
  const db = getDb();
  const rows = db.prepare('SELECT * FROM performance_metrics ORDER BY created_at DESC LIMIT 40').all() as Array<{
    id: string;
    scenario_id: string;
    scenario_title: string;
    seed: number;
    trials_count: number;
    conventional_json: string;
    cooperative_json: string;
    created_at: string;
  }>;

  res.json({
    simulatedNotice: SIMULATED_DATA_DISCLAIMER,
    comparisons: rows.map((r) => ({
      id: r.id,
      scenarioId: r.scenario_id,
      scenarioTitle: r.scenario_title,
      seed: r.seed,
      trialsCount: r.trials_count,
      conventional: JSON.parse(r.conventional_json),
      cooperative: JSON.parse(r.cooperative_json),
      createdAt: r.created_at,
    })),
  });
});

const experimentSchema = z.object({
  scenarioId: z.string().default('SCN-05'),
  trialsCount: z.number().int().min(1).max(100).default(15),
  seed: z.number().int().min(1).max(9999999).default(2026),
  routingMode: z.enum(['BFS_SHORTEST_HOP', 'DIJKSTRA_WEIGHTED']).default('BFS_SHORTEST_HOP'),
});

analyticsRouter.post('/analytics/experiment', requireAuth, requireRole('ADMIN', 'OPERATOR', 'AGENT'), (req, res) => {
  const parsed = experimentSchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid experiment configuration.', details: parsed.error.flatten() });
    return;
  }

  const db = getDb();
  const result = runComparisonExperiment(db, parsed.data);
  res.status(201).json({ simulatedNotice: SIMULATED_DATA_DISCLAIMER, result });
});

analyticsRouter.get('/analytics/export', requireAuth, (req, res) => {
  const format = req.query.format === 'csv' ? 'csv' : 'json';
  const db = getDb();
  const metrics = calculateMetrics(db);
  const comparisons = db.prepare('SELECT * FROM performance_metrics ORDER BY created_at DESC LIMIT 20').all() as any[];

  if (format === 'csv') {
    const lines = [
      `# ${SIMULATED_DATA_DISCLAIMER}`,
      'Metric,Conventional,Cooperative',
      `Transactions Initiated,${metrics.modeComparison.conventional.initiated},${metrics.modeComparison.cooperative.initiated}`,
      `Transactions Confirmed,${metrics.modeComparison.conventional.confirmed},${metrics.modeComparison.cooperative.confirmed}`,
      `Success Rate (%),${metrics.modeComparison.conventional.successRate},${metrics.modeComparison.cooperative.successRate}`,
      `Avg Completion Time (ms),${metrics.modeComparison.conventional.avgCompletionMs},${metrics.modeComparison.cooperative.avgCompletionMs}`,
      `Message Delivery Ratio (%),${metrics.modeComparison.conventional.messageDeliveryRatio},${metrics.modeComparison.cooperative.messageDeliveryRatio}`,
      `Average Hop Count,${metrics.modeComparison.conventional.avgHopCount},${metrics.modeComparison.cooperative.avgHopCount}`,
      `Coverage Extension Gain (%),0,${metrics.coverageExtension.extensionGainPct}`,
      `Route Recovery Rate (%),0,${metrics.routing.routeRecoveryRate}`,
      `Pending Transactions,${metrics.modeComparison.conventional.pending},${metrics.modeComparison.cooperative.pending}`,
    ];
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="coopmesh-simulation-report.csv"');
    res.send(lines.join('\n'));
    return;
  }

  res.json({
    exportedAt: new Date().toISOString(),
    simulatedNotice: SIMULATED_DATA_DISCLAIMER,
    metrics,
    comparisons: comparisons.map((r) => ({
      id: r.id,
      scenarioId: r.scenario_id,
      scenarioTitle: r.scenario_title,
      seed: r.seed,
      trialsCount: r.trials_count,
      conventional: JSON.parse(r.conventional_json),
      cooperative: JSON.parse(r.cooperative_json),
      createdAt: r.created_at,
    })),
  });
});

analyticsRouter.get('/settings', requireAuth, requireRole('ADMIN'), (_req, res) => {
  const db = getDb();
  const rows = db.prepare('SELECT key, value, updated_at FROM settings').all();
  res.json({ settings: rows });
});

analyticsRouter.patch('/settings', requireAuth, requireRole('ADMIN'), (req, res) => {
  const schema = z.object({ key: z.string().min(1), value: z.string().min(1) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid setting update.' });
    return;
  }
  const db = getDb();
  db.prepare('INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, ?)').run(
    parsed.data.key,
    parsed.data.value,
    new Date().toISOString()
  );
  res.json({ ok: true });
});

analyticsRouter.get('/audit-logs', requireAuth, requireRole('ADMIN'), (_req, res) => {
  const db = getDb();
  const logs = db.prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 100').all();
  res.json({ logs });
});
