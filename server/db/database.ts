import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';

let dbInstance: Database.Database | null = null;

export function createDatabase(dbPath?: string): Database.Database {
  const targetPath = dbPath ?? process.env.DB_PATH ?? path.resolve(process.cwd(), 'data', 'coopmesh.db');

  if (targetPath !== ':memory:') {
    const dir = path.dirname(targetPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  const db = new Database(targetPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  runMigrations(db);
  return db;
}

export function getDb(): Database.Database {
  if (!dbInstance) {
    dbInstance = createDatabase();
  }
  return dbInstance;
}

export function setDbForTesting(db: Database.Database): void {
  dbInstance = db;
}

export function runMigrations(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS roles (
      code TEXT PRIMARY KEY,
      label TEXT NOT NULL,
      description TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      full_name TEXT NOT NULL,
      phone_number TEXT NOT NULL UNIQUE,
      role TEXT NOT NULL REFERENCES roles(code),
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS wallets (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      balance REAL NOT NULL DEFAULT 0 CHECK (balance >= 0),
      currency TEXT NOT NULL DEFAULT 'ZMW',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS agent_floats (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      float_balance REAL NOT NULL DEFAULT 0 CHECK (float_balance >= 0),
      currency TEXT NOT NULL DEFAULT 'ZMW',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS towers (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      x REAL NOT NULL,
      y REAL NOT NULL,
      coverage_radius REAL NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS devices (
      id TEXT PRIMARY KEY,
      user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      display_name TEXT NOT NULL,
      role TEXT NOT NULL,
      device_type TEXT NOT NULL,
      x REAL NOT NULL,
      y REAL NOT NULL,
      cellular_signal_strength REAL NOT NULL DEFAULT 0,
      cellular_state TEXT NOT NULL DEFAULT 'NONE',
      manual_cellular_override TEXT NOT NULL DEFAULT 'AUTO',
      is_active INTEGER NOT NULL DEFAULT 1,
      wireless_range REAL NOT NULL DEFAULT 175,
      battery_level REAL NOT NULL DEFAULT 100,
      relay_capable INTEGER NOT NULL DEFAULT 1,
      relay_available INTEGER NOT NULL DEFAULT 1,
      gateway_capable INTEGER NOT NULL DEFAULT 0,
      gateway_enabled INTEGER NOT NULL DEFAULT 0,
      gateway_latency_ms REAL NOT NULL DEFAULT 45,
      gateway_capacity INTEGER NOT NULL DEFAULT 10,
      gateway_load INTEGER NOT NULL DEFAULT 0,
      gateway_reliability REAL NOT NULL DEFAULT 0.98,
      status TEXT NOT NULL DEFAULT 'ONLINE',
      last_seen_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS network_links (
      id TEXT PRIMARY KEY,
      source_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
      destination_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
      distance REAL NOT NULL,
      effective_range REAL NOT NULL,
      link_quality REAL NOT NULL,
      available INTEGER NOT NULL DEFAULT 1,
      manual_disabled INTEGER NOT NULL DEFAULT 0,
      latency_ms REAL NOT NULL,
      delivery_probability REAL NOT NULL,
      cost REAL NOT NULL,
      link_type TEXT NOT NULL DEFAULT 'D2D_WIFI',
      updated_at TEXT NOT NULL,
      UNIQUE(source_id, destination_id)
    );

    CREATE TABLE IF NOT EXISTS neighbour_tables (
      device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
      neighbour_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
      link_quality REAL NOT NULL,
      latency_ms REAL NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (device_id, neighbour_id)
    );

    CREATE TABLE IF NOT EXISTS gateways (
      device_id TEXT PRIMARY KEY REFERENCES devices(id) ON DELETE CASCADE,
      status TEXT NOT NULL,
      cellular_signal_quality REAL NOT NULL,
      upstream_latency_ms REAL NOT NULL,
      capacity INTEGER NOT NULL,
      available_capacity INTEGER NOT NULL,
      reliability REAL NOT NULL,
      current_load INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS routing_records (
      id TEXT PRIMARY KEY,
      origin_device_id TEXT NOT NULL,
      target_gateway_id TEXT,
      routing_mode TEXT NOT NULL,
      path_json TEXT NOT NULL,
      hop_count INTEGER NOT NULL,
      total_cost REAL NOT NULL,
      estimated_latency_ms REAL NOT NULL,
      discovery_source TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS simulation_configs (
      id TEXT PRIMARY KEY,
      speed REAL NOT NULL DEFAULT 1,
      routing_mode TEXT NOT NULL DEFAULT 'BFS_SHORTEST_HOP',
      communication_mode TEXT NOT NULL DEFAULT 'COOPERATIVE',
      hop_limit INTEGER NOT NULL DEFAULT 6,
      message_retry_limit INTEGER NOT NULL DEFAULT 2,
      message_expiry_ms INTEGER NOT NULL DEFAULT 30000,
      congestion_factor REAL NOT NULL DEFAULT 0,
      seed INTEGER NOT NULL DEFAULT 2026,
      drop_next_response INTEGER NOT NULL DEFAULT 0,
      topological_map_enabled INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS simulation_sessions (
      id TEXT PRIMARY KEY,
      scenario_id TEXT,
      status TEXT NOT NULL DEFAULT 'PAUSED',
      tick_count INTEGER NOT NULL DEFAULT 0,
      started_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS simulation_scenarios (
      id TEXT PRIMARY KEY,
      number INTEGER NOT NULL UNIQUE,
      title TEXT NOT NULL,
      category TEXT NOT NULL,
      description TEXT NOT NULL,
      expected_outcome TEXT NOT NULL,
      recommended_mode TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS transactions (
      id TEXT PRIMARY KEY,
      idempotency_key TEXT NOT NULL UNIQUE,
      type TEXT NOT NULL,
      mode TEXT NOT NULL,
      routing_mode TEXT NOT NULL,
      origin_device_id TEXT NOT NULL,
      origin_user_id TEXT NOT NULL REFERENCES users(id),
      counterparty_user_id TEXT REFERENCES users(id),
      counterparty_account TEXT,
      amount REAL NOT NULL CHECK (amount >= 0),
      status TEXT NOT NULL,
      route_path_json TEXT NOT NULL DEFAULT '[]',
      response_path_json TEXT NOT NULL DEFAULT '[]',
      hop_count INTEGER NOT NULL DEFAULT 0,
      gateway_id TEXT,
      estimated_latency_ms REAL NOT NULL DEFAULT 0,
      actual_latency_ms REAL,
      server_processing_ms REAL,
      retry_count INTEGER NOT NULL DEFAULT 0,
      duplicate_attempts INTEGER NOT NULL DEFAULT 0,
      failure_reason TEXT,
      response_interrupted INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      completed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS ledger_entries (
      id TEXT PRIMARY KEY,
      transaction_id TEXT NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
      account_type TEXT NOT NULL,
      user_id TEXT NOT NULL REFERENCES users(id),
      entry_type TEXT NOT NULL CHECK (entry_type IN ('DEBIT', 'CREDIT')),
      amount REAL NOT NULL CHECK (amount >= 0),
      balance_after REAL NOT NULL CHECK (balance_after >= 0),
      description TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS transaction_status_history (
      id TEXT PRIMARY KEY,
      transaction_id TEXT NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
      status TEXT NOT NULL,
      note TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS idempotency_records (
      idempotency_key TEXT PRIMARY KEY,
      transaction_id TEXT NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
      origin_user_id TEXT NOT NULL,
      request_hash TEXT NOT NULL,
      response_json TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS deleted_transaction_idempotency_keys (
      idempotency_key TEXT PRIMARY KEY,
      deleted_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      transaction_id TEXT NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
      origin_device_id TEXT NOT NULL,
      destination_id TEXT NOT NULL,
      message_type TEXT NOT NULL,
      direction TEXT NOT NULL,
      payload_hash TEXT NOT NULL,
      hop_limit INTEGER NOT NULL,
      current_hop INTEGER NOT NULL DEFAULT 0,
      route_path_json TEXT NOT NULL,
      visited_nodes_json TEXT NOT NULL,
      status TEXT NOT NULL,
      retry_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS message_forwarding_history (
      id TEXT PRIMARY KEY,
      message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
      transaction_id TEXT NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
      direction TEXT NOT NULL,
      step_order INTEGER NOT NULL,
      from_node_id TEXT NOT NULL,
      to_node_id TEXT NOT NULL,
      status TEXT NOT NULL,
      latency_ms REAL NOT NULL,
      note TEXT NOT NULL,
      timestamp TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS network_events (
      id TEXT PRIMARY KEY,
      event_type TEXT NOT NULL,
      severity TEXT NOT NULL,
      device_id TEXT,
      transaction_id TEXT,
      description TEXT NOT NULL,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS performance_metrics (
      id TEXT PRIMARY KEY,
      scenario_id TEXT NOT NULL,
      scenario_title TEXT NOT NULL,
      seed INTEGER NOT NULL,
      trials_count INTEGER NOT NULL,
      conventional_json TEXT NOT NULL,
      cooperative_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      action TEXT NOT NULL,
      resource_type TEXT NOT NULL,
      resource_id TEXT,
      details_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_devices_user ON devices(user_id);
    CREATE INDEX IF NOT EXISTS idx_txns_user ON transactions(origin_user_id);
    CREATE INDEX IF NOT EXISTS idx_txns_status ON transactions(status);
    CREATE INDEX IF NOT EXISTS idx_ledger_txn ON ledger_entries(transaction_id);
    CREATE INDEX IF NOT EXISTS idx_ledger_user ON ledger_entries(user_id);
    CREATE INDEX IF NOT EXISTS idx_events_created ON network_events(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_fwd_txn ON message_forwarding_history(transaction_id);
  `);

  const simConfigCols = db
    .prepare(`PRAGMA table_info(simulation_configs)`)
    .all() as Array<{ name: string }>;
  if (!simConfigCols.some((c) => c.name === 'topological_map_enabled')) {
    db.exec(`ALTER TABLE simulation_configs ADD COLUMN topological_map_enabled INTEGER NOT NULL DEFAULT 0`);
  }
}
