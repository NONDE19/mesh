import crypto from 'crypto';
import Database from 'better-sqlite3';
import bcrypt from 'bcryptjs';
import { ScenarioDefinition } from '../../src/types/coopmesh.ts';

export const PREDEFINED_SCENARIOS: ScenarioDefinition[] = [
  {
    id: 'SCN-01',
    number: 1,
    title: 'Strong Cellular Connectivity',
    category: 'Baseline',
    description: 'All primary agents and customers are inside the inner 50% tower coverage zone with strong direct signal.',
    expectedOutcome: 'Transactions complete directly over cellular links with 0 wireless mesh hops.',
    recommendedMode: 'CONVENTIONAL',
  },
  {
    id: 'SCN-02',
    number: 2,
    title: 'Weak Cellular Connectivity',
    category: 'Coverage Degradation',
    description: 'Devices sit in the outer 50–100% weak coverage band where direct cellular links suffer elevated drop risk and latency.',
    expectedOutcome: 'Weighted routing can select a higher-quality cooperative gateway route when available.',
    recommendedMode: 'COOPERATIVE',
  },
  {
    id: 'SCN-03',
    number: 3,
    title: 'Completely Disconnected Agent',
    category: 'Core Problem',
    description: 'Agent Mutale operates outside the rural tower coverage radius (no direct cellular signal) with nearby cooperative nodes.',
    expectedOutcome: 'Conventional mode fails (NOT_SUBMITTED); Cooperative mode succeeds via mesh relay to gateway.',
    recommendedMode: 'COOPERATIVE',
  },
  {
    id: 'SCN-04',
    number: 4,
    title: 'Single-Hop Relay',
    category: 'Cooperative Forwarding',
    description: 'Disconnected Agent A is placed directly within D2D wireless range of connected Gateway E.',
    expectedOutcome: 'Request and response traverse exactly 1 wireless hop (Agent A → Gateway E → Server).',
    recommendedMode: 'COOPERATIVE',
  },
  {
    id: 'SCN-05',
    number: 5,
    title: 'Multi-Hop Relay',
    category: 'Cooperative Forwarding',
    description: 'Agent A is positioned outside cellular coverage and reaches Gateway E through Relay C.',
    expectedOutcome: 'Message traverses 2 wireless hops (Agent A → Relay C → Gateway E → Server) and returns.',
    recommendedMode: 'COOPERATIVE',
  },
  {
    id: 'SCN-06',
    number: 6,
    title: 'Multiple Gateways',
    category: 'Gateway Selection',
    description: 'Two active gateways (Gateway E high-capacity strong signal, Gateway F congested/weak) are reachable.',
    expectedOutcome: 'Shortest-hop or Dijkstra weighted routing selects the optimal gateway based on routing mode.',
    recommendedMode: 'COOPERATIVE',
  },
  {
    id: 'SCN-07',
    number: 7,
    title: 'Relay C Unavailable — Alternate Route',
    category: 'Fault Tolerance',
    description: 'Relay C is offline before the request starts; Relay D and Gateway F remain available.',
    expectedOutcome: 'Routing excludes Relay C and selects the available route through Relay D to Gateway F.',
    recommendedMode: 'COOPERATIVE',
  },
  {
    id: 'SCN-08',
    number: 8,
    title: 'Gateway Failure',
    category: 'Fault Tolerance',
    description: 'Primary Gateway E loses upstream cellular connectivity while backup Gateway F stays online.',
    expectedOutcome: 'Routing engine fails over to Gateway F so cooperative transactions continue completing.',
    recommendedMode: 'COOPERATIVE',
  },
  {
    id: 'SCN-09',
    number: 9,
    title: 'No Viable Route',
    category: 'Boundary Condition',
    description: 'Tower outage or isolated positioning leaves zero cellular and zero D2D relay paths to any gateway.',
    expectedOutcome: 'Transactions truthfully record NOT_SUBMITTED without fabricating local confirmations.',
    recommendedMode: 'COOPERATIVE',
  },
  {
    id: 'SCN-10',
    number: 10,
    title: 'Duplicate Request Protection',
    category: 'Financial Integrity',
    description: 'Simulates repeated submission of the same transaction ID and idempotency key across retries.',
    expectedOutcome: 'Server commits the financial ledger entry exactly once and returns the original outcome on retries.',
    recommendedMode: 'COOPERATIVE',
  },
  {
    id: 'SCN-11',
    number: 11,
    title: 'Network Partition',
    category: 'Topology Split',
    description: 'Devices split into two isolated clusters: Cluster East has a gateway, Cluster West is completely isolated.',
    expectedOutcome: 'Only devices in the gateway-connected partition reach the server; isolated cluster stays unreachable.',
    recommendedMode: 'COOPERATIVE',
  },
  {
    id: 'SCN-12',
    number: 12,
    title: 'High Relay Burden',
    category: 'Load Balancing',
    description: 'Multiple rural devices route through a single low-battery relay while a secondary relay offers spare capacity.',
    expectedOutcome: 'Weighted Dijkstra routing shifts load away from congested/low-battery relays.',
    recommendedMode: 'COOPERATIVE',
  },
  {
    id: 'SCN-13',
    number: 13,
    title: 'Network Congestion',
    category: 'Performance Stress',
    description: 'Elevated congestion factor (65%) increases queueing latency and reduces link delivery reliability.',
    expectedOutcome: 'Analytics reflect higher completion latencies, retries, and gateway capacity pressure.',
    recommendedMode: 'COOPERATIVE',
  },
  {
    id: 'SCN-14',
    number: 14,
    title: 'Transaction Response Interruption',
    category: 'Idempotent Recovery',
    description: 'Transaction server commits the ledger operation, but the return confirmation path is interrupted.',
    expectedOutcome: 'Origin device enters PENDING state and resolves the authoritative outcome via idempotent status lookup.',
    recommendedMode: 'COOPERATIVE',
  },
  {
    id: 'SCN-15',
    number: 15,
    title: 'High Traffic Market Day',
    category: 'Field Preset',
    description: 'Dense market cluster with active dual gateways, elevated congestion (35%), and weighted load balancing.',
    expectedOutcome: 'Rich multi-path D2D mesh forms across clustered traders while Dijkstra balances load across Gateways E and F.',
    recommendedMode: 'COOPERATIVE',
  },
  {
    id: 'SCN-16',
    number: 16,
    title: 'Sparse Village Morning',
    category: 'Field Preset',
    description: 'Widely dispersed village nodes with long-range links, sleeping northern relay, and low morning contention.',
    expectedOutcome: 'Traffic traverses extended sparse multi-hop links with clear signal attenuation across long distances.',
    recommendedMode: 'COOPERATIVE',
  },
  {
    id: 'SCN-17',
    number: 17,
    title: 'Network Outage Simulation',
    category: 'Field Preset',
    description: 'Simulates a major cellular tower outage combined with Relay C and Gateway E going offline simultaneously.',
    expectedOutcome: 'Local D2D cluster survives among active rural nodes while external server submissions truthfully report unreachable.',
    recommendedMode: 'COOPERATIVE',
  },
];

export function seedDatabase(db: Database.Database, options?: { forceReset?: boolean }): void {
  const existingUsers = db.prepare('SELECT COUNT(*) as cnt FROM users').get() as { cnt: number };
  if (existingUsers.cnt > 0 && !options?.forceReset) {
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE users SET full_name = 'CoopMesh Administrator', updated_at = ?
       WHERE id = 'USR-ADMIN' AND full_name IN ('LinkForge', 'Dalitso Phiri (Admin)')`
    ).run(now);
    db.prepare(`
      UPDATE users
      SET full_name = CASE id
        WHEN 'USR-CUST-1' THEN 'Chanda Mwenya'
        WHEN 'USR-CUST-2' THEN 'Mwansa Mwape'
      END,
      updated_at = ?
      WHERE (id = 'USR-CUST-1' AND full_name = 'Chanda Tembo')
         OR (id = 'USR-CUST-2' AND full_name = 'Mwansa Zulu')
    `).run(now);
    return;
  }

  const now = new Date().toISOString();
  const configuredDemoPasscode = process.env.DEMO_ACCOUNT_PASSCODE?.trim();
  if (configuredDemoPasscode && configuredDemoPasscode.length < 16) {
    throw new Error('DEMO_ACCOUNT_PASSCODE must contain at least 16 characters.');
  }
  if (!configuredDemoPasscode && process.env.NODE_ENV === 'production') {
    throw new Error('DEMO_ACCOUNT_PASSCODE is required before production startup.');
  }
  const demoPasscode = configuredDemoPasscode || crypto.randomBytes(32).toString('hex');
  const passwordHash = bcrypt.hashSync(demoPasscode, 10);

  const tx = db.transaction(() => {
    if (options?.forceReset) {
      db.exec(`
        DELETE FROM message_forwarding_history;
        DELETE FROM messages;
        DELETE FROM idempotency_records;
        DELETE FROM transaction_status_history;
        DELETE FROM ledger_entries;
        DELETE FROM transactions;
        DELETE FROM routing_records;
        DELETE FROM network_events;
        DELETE FROM neighbour_tables;
        DELETE FROM network_links;
        DELETE FROM gateways;
        DELETE FROM devices;
        DELETE FROM towers;
        DELETE FROM simulation_sessions;
        DELETE FROM simulation_configs;
        DELETE FROM simulation_scenarios;
        DELETE FROM performance_metrics;
        DELETE FROM audit_logs;
        DELETE FROM agent_floats;
        DELETE FROM wallets;
        DELETE FROM users;
        DELETE FROM roles;
        DELETE FROM settings;
      `);
    }

    const insertRole = db.prepare('INSERT OR IGNORE INTO roles (code, label, description) VALUES (?, ?, ?)');
    insertRole.run('ADMIN', 'System Administrator', 'Full platform, user, device, simulation, and configuration control.');
    insertRole.run('AGENT', 'Mobile Money Agent', 'Manage float, process customer deposits/withdrawals, and initiate mesh transactions.');
    insertRole.run('CUSTOMER', 'Customer', 'Manage personal wallet balance, P2P transfers, deposits, withdrawals, and history.');
    insertRole.run('OPERATOR', 'Network Operator / Analyst', 'Monitor topology, gateways, routes, scenarios, and performance analytics.');

    const insertUser = db.prepare(`
      INSERT INTO users (id, email, password_hash, full_name, phone_number, role, is_active, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)
    `);
    insertUser.run('USR-ADMIN', 'admin@coopmesh.zm', passwordHash, 'CoopMesh Administrator', '+260970000001', 'ADMIN', now, now);
    insertUser.run('USR-AGENT-1', 'agent.mutale@coopmesh.zm', passwordHash, 'Mutale Mulenga (Agent)', '+260970000101', 'AGENT', now, now);
    insertUser.run('USR-CUST-1', 'customer.chanda@coopmesh.zm', passwordHash, 'Chanda Mwenya', '+260970000201', 'CUSTOMER', now, now);
    insertUser.run('USR-CUST-2', 'customer.mwansa@coopmesh.zm', passwordHash, 'Mwansa Mwape', '+260970000202', 'CUSTOMER', now, now);
    insertUser.run('USR-OP-1', 'operator.banda@coopmesh.zm', passwordHash, 'Thandiwe Banda (Analyst)', '+260970000301', 'OPERATOR', now, now);
    insertUser.run('USR-BILLER-ZESCO', 'biller.zesco@coopmesh.zm', passwordHash, 'Rural Power Utility (Simulated)', '+260970000900', 'CUSTOMER', now, now);

    const insertWallet = db.prepare('INSERT INTO wallets (id, user_id, balance, currency, updated_at) VALUES (?, ?, ?, ?, ?)');
    insertWallet.run('WLT-ADMIN', 'USR-ADMIN', 1000, 'ZMW', now);
    insertWallet.run('WLT-AGENT-1', 'USR-AGENT-1', 250, 'ZMW', now);
    insertWallet.run('WLT-CUST-1', 'USR-CUST-1', 500, 'ZMW', now);
    insertWallet.run('WLT-CUST-2', 'USR-CUST-2', 320, 'ZMW', now);
    insertWallet.run('WLT-OP-1', 'USR-OP-1', 150, 'ZMW', now);
    insertWallet.run('WLT-BILLER-ZESCO', 'USR-BILLER-ZESCO', 0, 'ZMW', now);

    const insertFloat = db.prepare('INSERT INTO agent_floats (id, user_id, float_balance, currency, updated_at) VALUES (?, ?, ?, ?, ?)');
    insertFloat.run('FLT-AGENT-1', 'USR-AGENT-1', 5000, 'ZMW', now);

    // Primary rural cellular tower centered on the east-center side so the western village sits outside coverage
    db.prepare(`
      INSERT INTO towers (id, name, x, y, coverage_radius, is_active, updated_at)
      VALUES (?, ?, ?, ?, ?, 1, ?)
    `).run('TWR-CHONGWE-01', 'Chongwe East Rural Tower', 650, 320, 260, now);

    // Seeded rural devices demonstrating multi-hop, single-hop, weak coverage, and alternative routes
    const insertDevice = db.prepare(`
      INSERT INTO devices (
        id, user_id, display_name, role, device_type, x, y,
        cellular_signal_strength, cellular_state, manual_cellular_override,
        is_active, wireless_range, battery_level,
        relay_capable, relay_available, gateway_capable, gateway_enabled,
        gateway_latency_ms, gateway_capacity, gateway_load, gateway_reliability,
        status, last_seen_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    // Agent A: Outside coverage (dist to 650,320 is ~480 > 260)
    insertDevice.run('DEV-AGENT-A', 'USR-AGENT-1', 'Agent Mutale Booth', 'AGENT', 'Agent POS Smartphone', 170, 320, 0, 'NONE', 'AUTO', 1, 185, 88, 1, 1, 0, 0, 50, 8, 0, 0.95, 'ONLINE', now);
    // Customer B: Near Agent A outside coverage
    insertDevice.run('DEV-CUST-B', 'USR-CUST-1', 'Chanda Phone', 'CUSTOMER', 'Android Feature Phone', 120, 420, 0, 'NONE', 'AUTO', 1, 165, 74, 1, 1, 0, 0, 55, 6, 0, 0.92, 'ONLINE', now);
    // Relay C: Bridge node 1
    insertDevice.run('DEV-RELAY-C', null, 'Relay C (Clinic Roof)', 'RELAY', 'Solar Mesh Node', 320, 270, 0, 'NONE', 'AUTO', 1, 190, 96, 1, 1, 0, 0, 45, 12, 0, 0.98, 'ONLINE', now);
    // Relay D: Bridge node 2 (weak edge)
    insertDevice.run('DEV-RELAY-D', null, 'Relay D (Market Post)', 'RELAY', 'Community Relay Phone', 350, 420, 0, 'NONE', 'AUTO', 1, 190, 68, 1, 1, 0, 0, 50, 10, 0, 0.94, 'ONLINE', now);
    // Gateway E: Inside strong/weak boundary with high reliability
    insertDevice.run('DEV-GW-E', null, 'Gateway E (School Hub)', 'GATEWAY', 'Dual-Radio Gateway', 490, 290, 58, 'WEAK', 'AUTO', 1, 200, 92, 1, 1, 1, 1, 35, 16, 0, 0.99, 'ONLINE', now);
    // Alternative Gateway F: Inside strong coverage (south-east)
    insertDevice.run('DEV-GW-F', null, 'Gateway F (Co-op Office)', 'GATEWAY', '5G/LTE Gateway Hub', 530, 440, 68, 'STRONG', 'AUTO', 1, 200, 84, 1, 1, 1, 1, 48, 12, 0, 0.96, 'ONLINE', now);
    // Customer G: Inside strong tower coverage directly
    insertDevice.run('DEV-CUST-G', 'USR-CUST-2', 'Mwansa Phone', 'CUSTOMER', 'Android Smartphone', 670, 230, 85, 'STRONG', 'AUTO', 1, 160, 81, 1, 1, 0, 0, 40, 8, 0, 0.97, 'ONLINE', now);
    // Relay H: Alternative upper-path relay for route recovery demos
    insertDevice.run('DEV-RELAY-H', null, 'Relay H (Borehole)', 'RELAY', 'Low-Power Relay', 450, 175, 18, 'WEAK', 'AUTO', 1, 195, 79, 1, 1, 0, 0, 55, 10, 0, 0.95, 'ONLINE', now);

    db.prepare(`
      INSERT INTO simulation_configs (
        id, speed, routing_mode, communication_mode, hop_limit,
        message_retry_limit, message_expiry_ms, congestion_factor, seed, drop_next_response, topological_map_enabled, updated_at
      ) VALUES ('DEFAULT', 1, 'BFS_SHORTEST_HOP', 'COOPERATIVE', 6, 2, 30000, 0, 2026, 0, 0, ?)
    `).run(now);

    db.prepare(`
      INSERT INTO simulation_sessions (id, scenario_id, status, tick_count, started_at, updated_at)
      VALUES ('MAIN', 'SCN-05', 'PAUSED', 0, ?, ?)
    `).run(now, now);

    const insertScenario = db.prepare(`
      INSERT INTO simulation_scenarios (id, number, title, category, description, expected_outcome, recommended_mode)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    for (const s of PREDEFINED_SCENARIOS) {
      insertScenario.run(s.id, s.number, s.title, s.category, s.description, s.expectedOutcome, s.recommendedMode);
    }

    const insertSetting = db.prepare('INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)');
    insertSetting.run('currency_label', 'ZMW (K)', now);
    insertSetting.run('simulation_disclaimer', 'SIMULATED DATA — NOT REAL MOBILE NETWORK OR MOBILE MONEY PROVIDER DATA.', now);
    insertSetting.run('max_hop_limit', '6', now);
    insertSetting.run('default_wireless_range', '185', now);

    db.prepare(`
      INSERT INTO network_events (id, event_type, severity, device_id, transaction_id, description, metadata_json, created_at)
      VALUES (?, 'SIMULATION_INITIALIZED', 'INFO', NULL, NULL, ?, '{}', ?)
    `).run('EVT-BOOT-1', 'CoopMesh rural Zambia simulation initialized with 8 virtual devices and 1 cellular tower.', now);
  });

  tx();
}
