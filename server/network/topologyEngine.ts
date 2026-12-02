import Database from 'better-sqlite3';
import { CellularState, Tower, VirtualDevice, WirelessLink } from '../../src/types/coopmesh.ts';
import { DEFAULT_TERRAIN_ZONES, evaluateLinkTerrainImpact } from '../../src/utils/topologicalTerrain.ts';

export function calculateDistance(x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  return Math.sqrt(dx * dx + dy * dy);
}

export function evaluateCellularCoverage(
  device: Pick<VirtualDevice, 'x' | 'y' | 'isActive' | 'manualCellularOverride'>,
  tower: Pick<Tower, 'x' | 'y' | 'coverageRadius' | 'isActive'>
): { state: CellularState; signalStrength: number; distance: number } {
  const distance = calculateDistance(device.x, device.y, tower.x, tower.y);

  if (!device.isActive) {
    return { state: 'NONE', signalStrength: 0, distance };
  }

  if (device.manualCellularOverride === 'NONE') {
    return { state: 'NONE', signalStrength: 0, distance };
  }
  if (device.manualCellularOverride === 'STRONG') {
    return { state: 'STRONG', signalStrength: 92, distance };
  }
  if (device.manualCellularOverride === 'WEAK') {
    return { state: 'WEAK', signalStrength: 42, distance };
  }

  if (!tower.isActive || tower.coverageRadius <= 0) {
    return { state: 'NONE', signalStrength: 0, distance };
  }

  const ratio = distance / tower.coverageRadius;
  if (ratio <= 0.5) {
    const signalStrength = Math.round(100 - ratio * 60); // 100 -> 70
    return { state: 'STRONG', signalStrength, distance };
  }
  if (ratio <= 1.0) {
    const signalStrength = Math.round(69 - (ratio - 0.5) * 98); // 69 -> 20
    return { state: 'WEAK', signalStrength: Math.max(15, signalStrength), distance };
  }
  return { state: 'NONE', signalStrength: 0, distance };
}

interface RawDeviceRow {
  id: string;
  user_id: string | null;
  display_name: string;
  role: VirtualDevice['role'];
  device_type: string;
  x: number;
  y: number;
  cellular_signal_strength: number;
  cellular_state: CellularState;
  manual_cellular_override: CellularState | 'AUTO';
  is_active: number;
  wireless_range: number;
  battery_level: number;
  relay_capable: number;
  relay_available: number;
  gateway_capable: number;
  gateway_enabled: number;
  gateway_latency_ms: number;
  gateway_capacity: number;
  gateway_load: number;
  gateway_reliability: number;
  status: 'ONLINE' | 'OFFLINE' | 'DEGRADED';
  last_seen_at: string;
}

export function mapDeviceRow(row: RawDeviceRow, neighbours: string[] = []): VirtualDevice {
  return {
    id: row.id,
    userId: row.user_id,
    displayName: row.display_name,
    role: row.role,
    deviceType: row.device_type,
    x: row.x,
    y: row.y,
    cellularSignalStrength: row.cellular_signal_strength,
    cellularState: row.cellular_state,
    manualCellularOverride: row.manual_cellular_override,
    isActive: row.is_active === 1,
    wirelessRange: row.wireless_range,
    battery: row.battery_level,
    batteryLevel: row.battery_level,
    relayCapable: row.relay_capable === 1,
    relayAvailable: row.relay_available === 1,
    gatewayCapable: row.gateway_capable === 1,
    gatewayEnabled: row.gateway_enabled === 1,
    gatewayLatencyMs: row.gateway_latency_ms,
    gatewayCapacity: row.gateway_capacity,
    gatewayLoad: row.gateway_load,
    gatewayReliability: row.gateway_reliability,
    discoveredNeighbours: neighbours,
    currentRoute: [],
    currentActivity: null,
    status: row.status,
    lastSeenAt: row.last_seen_at,
  };
}

export function getTower(db: Database.Database): Tower {
  const row = db.prepare('SELECT * FROM towers LIMIT 1').get() as {
    id: string;
    name: string;
    x: number;
    y: number;
    coverage_radius: number;
    is_active: number;
    updated_at: string;
  };
  return {
    id: row.id,
    name: row.name,
    x: row.x,
    y: row.y,
    coverageRadius: row.coverage_radius,
    isActive: row.is_active === 1,
    updatedAt: row.updated_at,
  };
}

export function getAllDevices(db: Database.Database): VirtualDevice[] {
  const rows = db.prepare('SELECT * FROM devices ORDER BY id ASC').all() as RawDeviceRow[];
  const neighbourRows = db.prepare('SELECT device_id, neighbour_id FROM neighbour_tables').all() as Array<{
    device_id: string;
    neighbour_id: string;
  }>;
  const neighbourMap = new Map<string, string[]>();
  for (const n of neighbourRows) {
    const list = neighbourMap.get(n.device_id) ?? [];
    list.push(n.neighbour_id);
    neighbourMap.set(n.device_id, list);
  }
  return rows.map((r) => mapDeviceRow(r, neighbourMap.get(r.id) ?? []));
}

export function getAllLinks(db: Database.Database): WirelessLink[] {
  const rows = db.prepare('SELECT * FROM network_links ORDER BY id ASC').all() as Array<{
    id: string;
    source_id: string;
    destination_id: string;
    distance: number;
    effective_range: number;
    link_quality: number;
    available: number;
    manual_disabled: number;
    latency_ms: number;
    delivery_probability: number;
    cost: number;
    link_type: 'D2D_WIFI' | 'D2D_BLE';
    updated_at: string;
  }>;
  return rows.map((r) => ({
    id: r.id,
    sourceId: r.source_id,
    destinationId: r.destination_id,
    distance: r.distance,
    effectiveRange: r.effective_range,
    linkQuality: r.link_quality,
    available: r.available === 1,
    manualDisabled: r.manual_disabled === 1,
    latencyMs: r.latency_ms,
    deliveryProbability: r.delivery_probability,
    cost: r.cost,
    linkType: r.link_type,
    updatedAt: r.updated_at,
  }));
}

export function recomputeTopology(
  db: Database.Database,
  congestionFactor = 0,
  topologicalMapEnabled?: boolean
): {
  tower: Tower;
  devices: VirtualDevice[];
  links: WirelessLink[];
} {
  const now = new Date().toISOString();
  const tower = getTower(db);
  const rawDevices = db.prepare('SELECT * FROM devices ORDER BY id ASC').all() as RawDeviceRow[];

  let terrainEnabled = topologicalMapEnabled;
  if (terrainEnabled === undefined) {
    const cfgRow = db
      .prepare(`SELECT topological_map_enabled FROM simulation_configs WHERE id = 'DEFAULT'`)
      .get() as { topological_map_enabled?: number } | undefined;
    terrainEnabled = cfgRow?.topological_map_enabled === 1;
  }

  // Preserve manual_disabled flags on existing links
  const existingLinks = db
    .prepare('SELECT source_id, destination_id, manual_disabled FROM network_links')
    .all() as Array<{ source_id: string; destination_id: string; manual_disabled: number }>;
  const manualDisabledPairs = new Set<string>();
  for (const l of existingLinks) {
    if (l.manual_disabled === 1) {
      manualDisabledPairs.add(`${l.source_id}::${l.destination_id}`);
      manualDisabledPairs.add(`${l.destination_id}::${l.source_id}`);
    }
  }

  const updateDeviceStmt = db.prepare(`
    UPDATE devices
    SET cellular_signal_strength = ?, cellular_state = ?, status = ?, last_seen_at = ?
    WHERE id = ?
  `);

  const tx = db.transaction(() => {
    // 1. Evaluate cellular coverage for every device
    const evaluatedDevices = rawDevices.map((d) => {
      const isActive = d.is_active === 1 && d.battery_level > 0;
      const cov = evaluateCellularCoverage(
        {
          x: d.x,
          y: d.y,
          isActive,
          manualCellularOverride: d.manual_cellular_override,
        },
        tower
      );

      let status: 'ONLINE' | 'OFFLINE' | 'DEGRADED' = 'ONLINE';
      if (!isActive) {
        status = 'OFFLINE';
      } else if (cov.state === 'WEAK' || d.battery_level < 20) {
        status = 'DEGRADED';
      } else if (cov.state === 'NONE') {
        status = 'DEGRADED';
      }

      updateDeviceStmt.run(cov.signalStrength, cov.state, status, now, d.id);
      return {
        ...d,
        is_active: isActive ? 1 : 0,
        cellular_signal_strength: cov.signalStrength,
        cellular_state: cov.state,
        status,
      };
    });

    // 2. Rebuild local D2D links and neighbour discovery tables
    db.prepare('DELETE FROM neighbour_tables').run();
    db.prepare('DELETE FROM network_links').run();
    db.prepare('DELETE FROM gateways').run();

    const insertLink = db.prepare(`
      INSERT INTO network_links (
        id, source_id, destination_id, distance, effective_range, link_quality,
        available, manual_disabled, latency_ms, delivery_probability, cost, link_type, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const insertNeighbour = db.prepare(`
      INSERT OR REPLACE INTO neighbour_tables (device_id, neighbour_id, link_quality, latency_ms, updated_at)
      VALUES (?, ?, ?, ?, ?)
    `);

    for (let i = 0; i < evaluatedDevices.length; i++) {
      for (let j = i + 1; j < evaluatedDevices.length; j++) {
        const a = evaluatedDevices[i];
        const b = evaluatedDevices[j];

        // Do not create links between inactive devices
        if (a.is_active !== 1 || b.is_active !== 1) continue;

        // Check mutual relay/D2D communication eligibility
        const aCanD2D = a.relay_capable === 1 || a.role === 'AGENT' || a.role === 'CUSTOMER';
        const bCanD2D = b.relay_capable === 1 || b.role === 'AGENT' || b.role === 'CUSTOMER';
        if (!aCanD2D || !bCanD2D) continue;

        const distance = calculateDistance(a.x, a.y, b.x, b.y);
        const baseEffectiveRange = Math.min(a.wireless_range, b.wireless_range);
        const terrainImpact = evaluateLinkTerrainImpact(
          { x: a.x, y: a.y },
          { x: b.x, y: b.y },
          DEFAULT_TERRAIN_ZONES,
          terrainEnabled
        );
        const effectiveRange = Math.round(baseEffectiveRange * terrainImpact.rangeMultiplier);

        if (distance <= effectiveRange) {
          const ratio = distance / Math.max(1, effectiveRange);
          const baseQuality = Math.max(
            18,
            Math.round(100 - ratio * 58 - congestionFactor * 22 - terrainImpact.qualityPenalty)
          );
          const latencyMs =
            Math.round((14 + ratio * 38 + congestionFactor * 65 + terrainImpact.addedLatencyMs) * 10) / 10;
          const deliveryProb = Math.max(
            0.35,
            Math.min(
              0.995,
              Number((0.99 - ratio * 0.14 - congestionFactor * 0.25 - terrainImpact.deliveryPenalty).toFixed(3))
            )
          );
          const pairDisabled = manualDisabledPairs.has(`${a.id}::${b.id}`);
          const bothForwardCapable =
            (a.relay_capable === 1 && a.relay_available === 1) ||
            (b.relay_capable === 1 && b.relay_available === 1);
          const available = !pairDisabled && bothForwardCapable;
          const cost = Number(((100 - baseQuality) / 15 + latencyMs / 40 + 1).toFixed(2));
          const linkType = effectiveRange <= 100 ? 'D2D_BLE' : 'D2D_WIFI';
          const linkId = `LNK-${a.id}-${b.id}`;

          insertLink.run(
            linkId,
            a.id,
            b.id,
            Number(distance.toFixed(1)),
            effectiveRange,
            baseQuality,
            available ? 1 : 0,
            pairDisabled ? 1 : 0,
            latencyMs,
            deliveryProb,
            cost,
            linkType,
            now
          );

          if (available) {
            insertNeighbour.run(a.id, b.id, baseQuality, latencyMs, now);
            insertNeighbour.run(b.id, a.id, baseQuality, latencyMs, now);
          }
        }
      }
    }

    // 3. Refresh gateway registry (devices with usable cellular connection + gateway enabled)
    const insertGateway = db.prepare(`
      INSERT INTO gateways (
        device_id, status, cellular_signal_quality, upstream_latency_ms,
        capacity, available_capacity, reliability, current_load, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const d of evaluatedDevices) {
      if (d.gateway_capable === 1) {
        const usableCellular = d.is_active === 1 && d.gateway_enabled === 1 && d.cellular_state !== 'NONE';
        const gwStatus = usableCellular ? (d.cellular_state === 'STRONG' ? 'ACTIVE' : 'DEGRADED') : 'UNAVAILABLE';
        const availableCap = Math.max(0, d.gateway_capacity - d.gateway_load);
        insertGateway.run(
          d.id,
          gwStatus,
          d.cellular_signal_strength,
          d.gateway_latency_ms + congestionFactor * 80,
          d.gateway_capacity,
          availableCap,
          d.gateway_reliability,
          d.gateway_load,
          now
        );
      }
    }
  });

  tx();

  return {
    tower,
    devices: getAllDevices(db),
    links: getAllLinks(db),
  };
}
