import crypto from 'crypto';
import { Router } from 'express';
import { z } from 'zod';
import { getDb } from '../db/database.ts';
import { requireAuth, requireRole } from '../middleware/auth.ts';
import { logNetworkEvent, RealtimeEmitter } from '../network/forwardingEngine.ts';
import { findShortestHopRouteBFS, findWeightedRouteDijkstra } from '../network/routingEngine.ts';
import { getAllDevices, getAllLinks, getTower, recomputeTopology } from '../network/topologyEngine.ts';
import { simulationCoordinator } from '../simulation/simulationEngine.ts';

export function createNetworkRouter(emit: RealtimeEmitter): Router {
  const router = Router();

  router.get('/devices', requireAuth, (_req, res) => {
    const db = getDb();
    res.json({ devices: getAllDevices(db) });
  });

  const createDeviceSchema = z.object({
    displayName: z.string().min(2).max(80),
    role: z.enum(['CUSTOMER', 'AGENT', 'RELAY', 'GATEWAY', 'MONITOR']),
    deviceType: z.string().min(2).max(60).default('Android Smartphone'),
    userId: z.string().nullable().optional(),
    x: z.number().min(20).max(960),
    y: z.number().min(20).max(610),
    wirelessRange: z.number().min(40).max(400).default(180),
    battery: z.number().min(0).max(100).optional(),
    batteryLevel: z.number().min(0).max(100).default(90),
    relayCapable: z.boolean().default(true),
    gatewayCapable: z.boolean().default(false),
    gatewayEnabled: z.boolean().default(false),
  });

  router.post('/devices', requireAuth, requireRole('ADMIN', 'OPERATOR'), (req, res) => {
    const parsed = createDeviceSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid device configuration.', details: parsed.error.flatten() });
      return;
    }

    const db = getDb();
    const id = `DEV-${parsed.data.role.slice(0, 3)}-${crypto.randomUUID().slice(0, 4).toUpperCase()}`;
    const now = new Date().toISOString();

    db.prepare(`
      INSERT INTO devices (
        id, user_id, display_name, role, device_type, x, y,
        cellular_signal_strength, cellular_state, manual_cellular_override,
        is_active, wireless_range, battery_level,
        relay_capable, relay_available, gateway_capable, gateway_enabled,
        status, last_seen_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 'NONE', 'AUTO', 1, ?, ?, ?, ?, ?, ?, 'ONLINE', ?)
    `).run(
      id,
      parsed.data.userId ?? null,
      parsed.data.displayName.trim(),
      parsed.data.role,
      parsed.data.deviceType.trim(),
      parsed.data.x,
      parsed.data.y,
      parsed.data.wirelessRange,
      parsed.data.battery ?? parsed.data.batteryLevel,
      parsed.data.relayCapable ? 1 : 0,
      parsed.data.relayCapable ? 1 : 0,
      parsed.data.gatewayCapable || parsed.data.role === 'GATEWAY' ? 1 : 0,
      parsed.data.gatewayEnabled || parsed.data.role === 'GATEWAY' ? 1 : 0,
      now
    );

    const cfg = simulationCoordinator.getConfig(db);
    recomputeTopology(db, cfg.congestionFactor);
    const state = simulationCoordinator.getState(db);
    logNetworkEvent(db, 'DEVICE_CREATED', 'INFO', `Created virtual device ${parsed.data.displayName} (${id}).`, { deviceId: id }, emit);
    emit('topology:updated', state);

    res.status(201).json({
      device: state.devices.find((d) => d.id === id),
      state,
    });
  });

  const updateDeviceSchema = z.object({
    displayName: z.string().min(2).max(80).optional(),
    role: z.enum(['CUSTOMER', 'AGENT', 'RELAY', 'GATEWAY', 'MONITOR']).optional(),
    x: z.number().min(20).max(960).optional(),
    y: z.number().min(20).max(610).optional(),
    isActive: z.boolean().optional(),
    wirelessRange: z.number().min(40).max(400).optional(),
    battery: z.number().min(0).max(100).optional(),
    batteryLevel: z.number().min(0).max(100).optional(),
    relayCapable: z.boolean().optional(),
    relayAvailable: z.boolean().optional(),
    gatewayCapable: z.boolean().optional(),
    gatewayEnabled: z.boolean().optional(),
    gatewayLatencyMs: z.number().min(5).max(1000).optional(),
    gatewayCapacity: z.number().min(1).max(100).optional(),
    gatewayReliability: z.number().min(0.1).max(1).optional(),
    manualCellularOverride: z.enum(['AUTO', 'STRONG', 'WEAK', 'NONE']).optional(),
  });

  router.patch('/devices/:id', requireAuth, requireRole('ADMIN', 'OPERATOR', 'AGENT'), (req, res) => {
    const parsed = updateDeviceSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid device update.', details: parsed.error.flatten() });
      return;
    }

    const db = getDb();
    const existing = db.prepare('SELECT * FROM devices WHERE id = ?').get(req.params.id) as any;
    if (!existing) {
      res.status(404).json({ error: 'Device not found.' });
      return;
    }

    // Agents may only update position or cellular override on their own assigned device.
    if (req.user!.role === 'AGENT') {
      if (existing.user_id !== req.user!.id) {
        res.status(403).json({ error: 'Agents can only adjust their own assigned device.' });
        return;
      }

      const agentAllowedFields = new Set(['x', 'y', 'manualCellularOverride']);
      const forbiddenFields = Object.keys(parsed.data).filter(
        (field) => !agentAllowedFields.has(field)
      );

      if (forbiddenFields.length > 0) {
        res.status(403).json({
          error: 'Agents may only update device position or cellular override.',
          forbiddenFields,
        });
        return;
      }
    }

    const d = parsed.data;
    const now = new Date().toISOString();
    db.prepare(`
      UPDATE devices
      SET display_name = ?, role = ?, x = ?, y = ?, is_active = ?,
          wireless_range = ?, battery_level = ?, relay_capable = ?, relay_available = ?,
          gateway_capable = ?, gateway_enabled = ?, gateway_latency_ms = ?,
          gateway_capacity = ?, gateway_reliability = ?, manual_cellular_override = ?, last_seen_at = ?
      WHERE id = ?
    `).run(
      d.displayName ?? existing.display_name,
      d.role ?? existing.role,
      d.x ?? existing.x,
      d.y ?? existing.y,
      d.isActive !== undefined ? (d.isActive ? 1 : 0) : existing.is_active,
      d.wirelessRange ?? existing.wireless_range,
      d.battery ?? d.batteryLevel ?? existing.battery_level,
      d.relayCapable !== undefined ? (d.relayCapable ? 1 : 0) : existing.relay_capable,
      d.relayAvailable !== undefined ? (d.relayAvailable ? 1 : 0) : existing.relay_available,
      d.gatewayCapable !== undefined ? (d.gatewayCapable ? 1 : 0) : existing.gateway_capable,
      d.gatewayEnabled !== undefined ? (d.gatewayEnabled ? 1 : 0) : existing.gateway_enabled,
      d.gatewayLatencyMs ?? existing.gateway_latency_ms,
      d.gatewayCapacity ?? existing.gateway_capacity,
      d.gatewayReliability ?? existing.gateway_reliability,
      d.manualCellularOverride ?? existing.manual_cellular_override,
      now,
      req.params.id
    );

    const cfg = simulationCoordinator.getConfig(db);
    recomputeTopology(db, cfg.congestionFactor);
    const state = simulationCoordinator.getState(db);

    if (d.isActive !== undefined && (d.isActive ? 1 : 0) !== existing.is_active) {
      logNetworkEvent(
        db,
        d.isActive ? 'DEVICE_ACTIVATED' : 'DEVICE_DEACTIVATED',
        d.isActive ? 'INFO' : 'WARNING',
        `Device ${existing.display_name} (${existing.id}) ${d.isActive ? 'activated' : 'deactivated'}.`,
        { deviceId: existing.id },
        emit
      );
    } else if (d.x !== undefined || d.y !== undefined) {
      emit('device:moved', { deviceId: existing.id, x: d.x ?? existing.x, y: d.y ?? existing.y });
    } else if (d.gatewayEnabled !== undefined) {
      logNetworkEvent(
        db,
        d.gatewayEnabled ? 'GATEWAY_ACTIVATED' : 'GATEWAY_UNAVAILABLE',
        d.gatewayEnabled ? 'INFO' : 'WARNING',
        `Gateway ${existing.display_name} ${d.gatewayEnabled ? 'enabled' : 'disabled'}.`,
        { deviceId: existing.id },
        emit
      );
    }

    emit('topology:updated', state);
    res.json({ device: state.devices.find((item) => item.id === req.params.id), state });
  });

  router.delete('/devices/:id', requireAuth, requireRole('ADMIN'), (req, res) => {
    const db = getDb();
    const existing = db.prepare('SELECT id, display_name FROM devices WHERE id = ?').get(req.params.id) as
      | { id: string; display_name: string }
      | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Device not found.' });
      return;
    }
    db.prepare('DELETE FROM devices WHERE id = ?').run(req.params.id);
    const cfg = simulationCoordinator.getConfig(db);
    recomputeTopology(db, cfg.congestionFactor);
    const state = simulationCoordinator.getState(db);
    logNetworkEvent(db, 'DEVICE_DELETED', 'WARNING', `Removed device ${existing.display_name} (${existing.id}).`, undefined, emit);
    emit('topology:updated', state);
    res.json({ state });
  });

  const updateTowerSchema = z.object({
    name: z.string().min(2).max(80).optional(),
    x: z.number().min(50).max(950).optional(),
    y: z.number().min(50).max(600).optional(),
    coverageRadius: z.number().min(60).max(600).optional(),
    isActive: z.boolean().optional(),
  });

  router.patch('/tower', requireAuth, requireRole('ADMIN', 'OPERATOR'), (req, res) => {
    const parsed = updateTowerSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid tower update.', details: parsed.error.flatten() });
      return;
    }

    const db = getDb();
    const tower = getTower(db);
    const d = parsed.data;
    const now = new Date().toISOString();

    db.prepare(`
      UPDATE towers SET name = ?, x = ?, y = ?, coverage_radius = ?, is_active = ?, updated_at = ?
      WHERE id = ?
    `).run(
      d.name ?? tower.name,
      d.x ?? tower.x,
      d.y ?? tower.y,
      d.coverageRadius ?? tower.coverageRadius,
      d.isActive !== undefined ? (d.isActive ? 1 : 0) : tower.isActive ? 1 : 0,
      now,
      tower.id
    );

    const cfg = simulationCoordinator.getConfig(db);
    recomputeTopology(db, cfg.congestionFactor);
    const state = simulationCoordinator.getState(db);

    if (d.isActive !== undefined && d.isActive !== tower.isActive) {
      logNetworkEvent(
        db,
        d.isActive ? 'CELLULAR_RESTORED' : 'CELLULAR_OUTAGE',
        d.isActive ? 'SUCCESS' : 'ERROR',
        `Tower ${tower.name} ${d.isActive ? 'restored online' : 'taken offline (outage)'}.`,
        undefined,
        emit
      );
    }

    emit('topology:updated', state);
    res.json({ tower: state.tower, state });
  });

  router.get('/network/topology', requireAuth, (_req, res) => {
    const db = getDb();
    res.json({ state: simulationCoordinator.getState(db) });
  });

  router.post('/network/discover', requireAuth, requireRole('ADMIN', 'OPERATOR', 'AGENT'), (_req, res) => {
    const db = getDb();
    const cfg = simulationCoordinator.getConfig(db);
    recomputeTopology(db, cfg.congestionFactor);
    const state = simulationCoordinator.getState(db);
    logNetworkEvent(
      db,
      'NEIGHBOUR_DISCOVERED',
      'INFO',
      `Local neighbour discovery refreshed: ${state.links.filter((l) => l.available).length} active D2D links.`,
      undefined,
      emit
    );
    emit('topology:updated', state);
    res.json({ state });
  });

  router.get('/network/gateways', requireAuth, (_req, res) => {
    const db = getDb();
    const devices = getAllDevices(db);
    const gateways = devices.filter((d) => d.gatewayCapable || d.role === 'GATEWAY');
    res.json({ gateways });
  });

  router.get('/network/routes/:deviceId', requireAuth, (req, res) => {
    const db = getDb();
    const cfg = simulationCoordinator.getConfig(db);
    const tower = getTower(db);
    const devices = getAllDevices(db);
    const links = getAllLinks(db);
    const originId = req.params.deviceId;

    const bfs = findShortestHopRouteBFS(originId, devices, links, tower, cfg.hopLimit);
    const dijkstra = findWeightedRouteDijkstra(originId, devices, links, tower, cfg.hopLimit, cfg.congestionFactor);
    const conventionalReachable =
      devices.find((d) => d.id === originId)?.cellularState !== 'NONE' &&
      (tower.isActive || devices.find((d) => d.id === originId)?.manualCellularOverride !== 'AUTO');

    res.json({
      originDeviceId: originId,
      conventionalReachable,
      bfs,
      dijkstra,
      activeRoutingMode: cfg.routingMode,
      activeCommunicationMode: cfg.communicationMode,
    });
  });

  router.patch('/network/links/:linkId', requireAuth, requireRole('ADMIN', 'OPERATOR'), (req, res) => {
    const schema = z.object({ manualDisabled: z.boolean() });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'manualDisabled boolean is required.' });
      return;
    }

    const db = getDb();
    const link = db.prepare('SELECT * FROM network_links WHERE id = ?').get(req.params.linkId) as any;
    if (!link) {
      res.status(404).json({ error: 'Link not found.' });
      return;
    }

    db.prepare('UPDATE network_links SET manual_disabled = ?, available = ? WHERE id = ?').run(
      parsed.data.manualDisabled ? 1 : 0,
      parsed.data.manualDisabled ? 0 : 1,
      req.params.linkId
    );
    const cfg = simulationCoordinator.getConfig(db);
    recomputeTopology(db, cfg.congestionFactor);
    const state = simulationCoordinator.getState(db);

    logNetworkEvent(
      db,
      parsed.data.manualDisabled ? 'WIRELESS_LINK_LOST' : 'WIRELESS_LINK_ESTABLISHED',
      parsed.data.manualDisabled ? 'WARNING' : 'INFO',
      `Link ${link.source_id} ↔ ${link.destination_id} ${parsed.data.manualDisabled ? 'manually interrupted' : 'restored'}.`,
      undefined,
      emit
    );
    emit(parsed.data.manualDisabled ? 'link:failed' : 'link:created', { linkId: req.params.linkId });
    emit('topology:updated', state);

    res.json({ state });
  });

  router.get('/network/events', requireAuth, (req, res) => {
    const limit = Math.min(200, Math.max(10, Number(req.query.limit) || 80));
    const db = getDb();
    const rows = db.prepare('SELECT * FROM network_events ORDER BY created_at DESC LIMIT ?').all(limit) as Array<{
      id: string;
      event_type: string;
      severity: 'INFO' | 'SUCCESS' | 'WARNING' | 'ERROR';
      device_id: string | null;
      transaction_id: string | null;
      description: string;
      metadata_json: string;
      created_at: string;
    }>;
    res.json({
      events: rows.map((r) => ({
        id: r.id,
        eventType: r.event_type,
        severity: r.severity,
        deviceId: r.device_id,
        transactionId: r.transaction_id,
        description: r.description,
        metadata: JSON.parse(r.metadata_json || '{}'),
        createdAt: r.created_at,
      })),
    });
  });

  return router;
}
