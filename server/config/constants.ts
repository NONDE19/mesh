import crypto from 'crypto';

// Runtime JWT secret from environment or ephemeral cryptographic secret per process
export const JWT_SECRET =
  process.env.JWT_SECRET && process.env.JWT_SECRET.trim().length >= 16
    ? process.env.JWT_SECRET.trim()
    : crypto.randomBytes(32).toString('hex');

export const CANVAS_WIDTH = 1000;
export const CANVAS_HEIGHT = 640;

export const SERVER_NODES = {
  TRANSACTION_SERVER: { id: 'SRV-TXN', label: 'Mobile Money Transaction Server', x: 920, y: 180 },
  MANAGEMENT_SERVER: { id: 'SRV-NMS', label: 'Network Management Server', x: 920, y: 440 },
} as const;

export const SIMULATED_DATA_DISCLAIMER =
  'SIMULATED DATA — NOT REAL MOBILE NETWORK OR MOBILE MONEY PROVIDER DATA.';

export const TRANSACTION_LIMITS = {
  MIN_AMOUNT_ZMW: 1,
  MAX_SINGLE_TXN_ZMW: 25000,
} as const;
