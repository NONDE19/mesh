import Database from 'better-sqlite3';
import { PREDEFINED_SCENARIOS } from '../db/seed.ts';
import { logNetworkEvent, RealtimeEmitter } from '../network/forwardingEngine.ts';
import { recomputeTopology } from '../network/topologyEngine.ts';

function setBaselinePositions(db: Database.Database): void {
  const now = new Date().toISOString();
  db.prepare(`UPDATE towers SET x = 650, y = 320, coverage_radius = 260, is_active = 1, updated_at = ?`).run(now);
  db.prepare(`UPDATE simulation_configs SET congestion_factor = 0, hop_limit = 6, drop_next_response = 0, updated_at = ? WHERE id = 'DEFAULT'`).run(now);
  db.prepare(`UPDATE network_links SET manual_disabled = 0`).run();

  const updateDev = db.prepare(`
    UPDATE devices
    SET x = ?, y = ?, is_active = 1, wireless_range = ?, battery_level = ?,
        relay_capable = ?, relay_available = ?, gateway_capable = ?, gateway_enabled = ?,
        manual_cellular_override = 'AUTO', gateway_latency_ms = ?, gateway_capacity = ?, gateway_load = 0, gateway_reliability = ?
    WHERE id = ?
  `);

  updateDev.run(170, 320, 185, 88, 1, 1, 0, 0, 50, 8, 0.95, 'DEV-AGENT-A');
  updateDev.run(120, 420, 165, 74, 1, 1, 0, 0, 55, 6, 0.92, 'DEV-CUST-B');
  updateDev.run(340, 275, 195, 96, 1, 1, 0, 0, 45, 12, 0.98, 'DEV-RELAY-C');
  updateDev.run(335, 395, 190, 68, 1, 1, 0, 0, 50, 10, 0.94, 'DEV-RELAY-D');
  updateDev.run(530, 285, 200, 92, 1, 1, 1, 1, 35, 16, 0.99, 'DEV-GW-E');
  updateDev.run(505, 425, 200, 84, 1, 1, 1, 1, 48, 12, 0.96, 'DEV-GW-F');
  updateDev.run(670, 230, 160, 81, 1, 1, 0, 0, 40, 8, 0.97, 'DEV-CUST-G');
  updateDev.run(450, 175, 195, 79, 1, 1, 0, 0, 55, 10, 0.95, 'DEV-RELAY-H');
}

export function applyScenario(
  db: Database.Database,
  scenarioId: string,
  emit?: RealtimeEmitter
): { scenarioId: string; title: string } {
  const scenario = PREDEFINED_SCENARIOS.find((s) => s.id === scenarioId);
  if (!scenario) {
    throw new Error(`Scenario ${scenarioId} not found.`);
  }

  const now = new Date().toISOString();
  setBaselinePositions(db);

  switch (scenarioId) {
    case 'SCN-01': // Strong cellular connectivity
      db.prepare(`UPDATE devices SET x = 620, y = 300 WHERE id = 'DEV-AGENT-A'`).run();
      db.prepare(`UPDATE devices SET x = 595, y = 370 WHERE id = 'DEV-CUST-B'`).run();
      db.prepare(`UPDATE simulation_configs SET communication_mode = 'CONVENTIONAL', routing_mode = 'BFS_SHORTEST_HOP' WHERE id = 'DEFAULT'`).run();
      break;

    case 'SCN-02': // Weak cellular connectivity
      db.prepare(`UPDATE devices SET x = 445, y = 310 WHERE id = 'DEV-AGENT-A'`).run();
      db.prepare(`UPDATE simulation_configs SET communication_mode = 'COOPERATIVE', routing_mode = 'DIJKSTRA_WEIGHTED' WHERE id = 'DEFAULT'`).run();
      break;

    case 'SCN-03': // Completely disconnected agent
      db.prepare(`UPDATE simulation_configs SET communication_mode = 'CONVENTIONAL', routing_mode = 'BFS_SHORTEST_HOP' WHERE id = 'DEFAULT'`).run();
      break;

    case 'SCN-04': // Single-hop relay
      db.prepare(`UPDATE devices SET x = 355, y = 315, wireless_range = 195 WHERE id = 'DEV-AGENT-A'`).run();
      db.prepare(`UPDATE devices SET is_active = 0 WHERE id IN ('DEV-RELAY-C', 'DEV-RELAY-D')`).run();
      db.prepare(`UPDATE simulation_configs SET communication_mode = 'COOPERATIVE', routing_mode = 'BFS_SHORTEST_HOP' WHERE id = 'DEFAULT'`).run();
      break;

    case 'SCN-05': // Multi-hop relay (baseline rural layout: A -> C -> E)
      db.prepare(`UPDATE devices SET x = 165, y = 320 WHERE id = 'DEV-AGENT-A'`).run();
      db.prepare(`UPDATE simulation_configs SET communication_mode = 'COOPERATIVE', routing_mode = 'BFS_SHORTEST_HOP' WHERE id = 'DEFAULT'`).run();
      break;

    case 'SCN-06': // Multiple gateways
      db.prepare(`UPDATE devices SET gateway_latency_ms = 32, gateway_reliability = 0.99, gateway_load = 1 WHERE id = 'DEV-GW-E'`).run();
      db.prepare(`UPDATE devices SET gateway_latency_ms = 85, gateway_reliability = 0.86, gateway_load = 8 WHERE id = 'DEV-GW-F'`).run();
      db.prepare(`UPDATE simulation_configs SET communication_mode = 'COOPERATIVE', routing_mode = 'DIJKSTRA_WEIGHTED' WHERE id = 'DEFAULT'`).run();
      break;

    case 'SCN-07': // Relay C is offline before forwarding; select the alternate route via Relay D -> GW F.
      db.prepare(`UPDATE devices SET is_active = 0 WHERE id = 'DEV-RELAY-C'`).run();
      db.prepare(`UPDATE simulation_configs SET communication_mode = 'COOPERATIVE', routing_mode = 'BFS_SHORTEST_HOP' WHERE id = 'DEFAULT'`).run();
      break;

    case 'SCN-08': // Gateway failure (GW E loses upstream cellular, failover to GW F)
      db.prepare(`UPDATE devices SET manual_cellular_override = 'NONE', gateway_enabled = 0 WHERE id = 'DEV-GW-E'`).run();
      db.prepare(`UPDATE devices SET manual_cellular_override = 'WEAK' WHERE id = 'DEV-GW-F'`).run();
      db.prepare(`UPDATE simulation_configs SET communication_mode = 'COOPERATIVE', routing_mode = 'BFS_SHORTEST_HOP' WHERE id = 'DEFAULT'`).run();
      break;

    case 'SCN-09': // No viable route (Tower outage)
      db.prepare(`UPDATE towers SET is_active = 0`).run();
      db.prepare(`UPDATE simulation_configs SET communication_mode = 'COOPERATIVE', routing_mode = 'BFS_SHORTEST_HOP' WHERE id = 'DEFAULT'`).run();
      break;

    case 'SCN-10': // Duplicate request protection
      db.prepare(`UPDATE simulation_configs SET communication_mode = 'COOPERATIVE', routing_mode = 'BFS_SHORTEST_HOP' WHERE id = 'DEFAULT'`).run();
      break;

    case 'SCN-11': // Network partition (West cluster isolated from East gateway cluster)
      db.prepare(`UPDATE devices SET is_active = 0 WHERE id IN ('DEV-RELAY-C', 'DEV-RELAY-D', 'DEV-RELAY-H')`).run();
      db.prepare(`UPDATE simulation_configs SET communication_mode = 'COOPERATIVE', routing_mode = 'BFS_SHORTEST_HOP' WHERE id = 'DEFAULT'`).run();
      break;

    case 'SCN-12': // High relay burden (Relay C low battery & loaded; Relay D + GW F healthy)
      db.prepare(`UPDATE devices SET battery_level = 16 WHERE id = 'DEV-RELAY-C'`).run();
      db.prepare(`UPDATE devices SET battery_level = 92 WHERE id = 'DEV-RELAY-D'`).run();
      db.prepare(`UPDATE simulation_configs SET communication_mode = 'COOPERATIVE', routing_mode = 'DIJKSTRA_WEIGHTED' WHERE id = 'DEFAULT'`).run();
      break;

    case 'SCN-13': // Congestion
      db.prepare(`UPDATE simulation_configs SET communication_mode = 'COOPERATIVE', routing_mode = 'DIJKSTRA_WEIGHTED', congestion_factor = 0.65 WHERE id = 'DEFAULT'`).run();
      break;

    case 'SCN-14': // Transaction response interruption (arm single-shot drop_next_response)
      db.prepare(`UPDATE simulation_configs SET communication_mode = 'COOPERATIVE', routing_mode = 'BFS_SHORTEST_HOP', drop_next_response = 1 WHERE id = 'DEFAULT'`).run();
      break;

    case 'SCN-15': // High Traffic Market Day (dense cluster, active dual gateways, 35% congestion, Dijkstra)
      db.prepare(`UPDATE devices SET x = 235, y = 310, wireless_range = 210, battery_level = 90 WHERE id = 'DEV-AGENT-A'`).run();
      db.prepare(`UPDATE devices SET x = 220, y = 415, wireless_range = 195, battery_level = 82 WHERE id = 'DEV-CUST-B'`).run();
      db.prepare(`UPDATE devices SET x = 355, y = 265, wireless_range = 215, battery_level = 94 WHERE id = 'DEV-RELAY-C'`).run();
      db.prepare(`UPDATE devices SET x = 370, y = 385, wireless_range = 210, battery_level = 86 WHERE id = 'DEV-RELAY-D'`).run();
      db.prepare(`UPDATE devices SET x = 445, y = 205, wireless_range = 205, battery_level = 88 WHERE id = 'DEV-RELAY-H'`).run();
      db.prepare(`UPDATE devices SET x = 515, y = 285, wireless_range = 215, gateway_load = 6, gateway_latency_ms = 34 WHERE id = 'DEV-GW-E'`).run();
      db.prepare(`UPDATE devices SET x = 525, y = 415, wireless_range = 215, gateway_load = 4, gateway_latency_ms = 42 WHERE id = 'DEV-GW-F'`).run();
      db.prepare(`UPDATE devices SET x = 605, y = 330, wireless_range = 190, battery_level = 85 WHERE id = 'DEV-CUST-G'`).run();
      db.prepare(`UPDATE simulation_configs SET communication_mode = 'COOPERATIVE', routing_mode = 'DIJKSTRA_WEIGHTED', congestion_factor = 0.35 WHERE id = 'DEFAULT'`).run();
      break;

    case 'SCN-16': // Sparse Village Morning (widely dispersed nodes, sleeping north relay, low congestion)
      db.prepare(`UPDATE devices SET x = 105, y = 195, wireless_range = 215, battery_level = 92 WHERE id = 'DEV-AGENT-A'`).run();
      db.prepare(`UPDATE devices SET x = 115, y = 490, wireless_range = 195, battery_level = 78 WHERE id = 'DEV-CUST-B'`).run();
      db.prepare(`UPDATE devices SET x = 285, y = 250, wireless_range = 215, battery_level = 95 WHERE id = 'DEV-RELAY-C'`).run();
      db.prepare(`UPDATE devices SET x = 295, y = 435, wireless_range = 215, battery_level = 84 WHERE id = 'DEV-RELAY-D'`).run();
      db.prepare(`UPDATE devices SET is_active = 0 WHERE id = 'DEV-RELAY-H'`).run();
      db.prepare(`UPDATE devices SET x = 485, y = 275, wireless_range = 210 WHERE id = 'DEV-GW-E'`).run();
      db.prepare(`UPDATE devices SET x = 550, y = 475, wireless_range = 195 WHERE id = 'DEV-GW-F'`).run();
      db.prepare(`UPDATE devices SET x = 720, y = 195, wireless_range = 165 WHERE id = 'DEV-CUST-G'`).run();
      db.prepare(`UPDATE simulation_configs SET communication_mode = 'COOPERATIVE', routing_mode = 'BFS_SHORTEST_HOP', congestion_factor = 0 WHERE id = 'DEFAULT'`).run();
      break;

    case 'SCN-17': // Network Outage Simulation (tower down + Relay C & Gateway E offline)
      db.prepare(`UPDATE towers SET is_active = 0`).run();
      db.prepare(`UPDATE devices SET is_active = 0 WHERE id IN ('DEV-RELAY-C', 'DEV-GW-E')`).run();
      db.prepare(`UPDATE devices SET x = 190, y = 335, wireless_range = 200 WHERE id = 'DEV-AGENT-A'`).run();
      db.prepare(`UPDATE devices SET x = 150, y = 445, wireless_range = 185 WHERE id = 'DEV-CUST-B'`).run();
      db.prepare(`UPDATE devices SET x = 350, y = 395, wireless_range = 210 WHERE id = 'DEV-RELAY-D'`).run();
      db.prepare(`UPDATE devices SET x = 515, y = 415, wireless_range = 205 WHERE id = 'DEV-GW-F'`).run();
      db.prepare(`UPDATE simulation_configs SET communication_mode = 'COOPERATIVE', routing_mode = 'BFS_SHORTEST_HOP', congestion_factor = 0.2 WHERE id = 'DEFAULT'`).run();
      break;
  }

  db.prepare(`UPDATE simulation_sessions SET scenario_id = ?, updated_at = ? WHERE id = 'MAIN'`).run(scenarioId, now);

  const cfg = db.prepare(`SELECT congestion_factor FROM simulation_configs WHERE id = 'DEFAULT'`).get() as { congestion_factor: number };
  recomputeTopology(db, cfg.congestion_factor);

  logNetworkEvent(
    db,
    'SCENARIO_LOADED',
    'INFO',
    `Loaded Scenario ${scenario.number}: ${scenario.title}.`,
    { metadata: { scenarioId } },
    emit
  );

  return { scenarioId: scenario.id, title: scenario.title };
}
