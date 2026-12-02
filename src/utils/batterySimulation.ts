import { VirtualDevice, WirelessLink } from '../types/coopmesh';

export type BatteryHealth = 'HEALTHY' | 'MODERATE' | 'CRITICAL' | 'DEPLETED';

export interface ActivityIntensitySummary {
  level: 'IDLE' | 'NORMAL' | 'HIGH';
  multiplier: number;
  label: string;
}

export function clampBattery(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(Math.max(0, Math.min(100, value)) * 100) / 100;
}

export function getNodeBattery(device: Pick<VirtualDevice, 'battery' | 'batteryLevel'>): number {
  const raw = typeof device.battery === 'number' ? device.battery : device.batteryLevel;
  return clampBattery(raw ?? 0);
}

export function classifyBatteryHealth(battery: number): BatteryHealth {
  if (battery <= 0) return 'DEPLETED';
  if (battery < 20) return 'CRITICAL';
  if (battery < 50) return 'MODERATE';
  return 'HEALTHY';
}

export function getBatteryColor(battery: number): string {
  const health = classifyBatteryHealth(battery);
  switch (health) {
    case 'HEALTHY':
      return '#10b981'; // Emerald
    case 'MODERATE':
      return '#f59e0b'; // Amber
    case 'CRITICAL':
      return '#f43f5e'; // Rose
    case 'DEPLETED':
      return '#991b1b'; // Deep red
  }
}

export function computeActivityIntensity(params: {
  running: boolean;
  speed: number;
  congestionFactor: number;
  recentTransactionCount: number;
  burstActive?: boolean;
}): ActivityIntensitySummary {
  const { running, speed, congestionFactor, recentTransactionCount, burstActive = false } = params;

  const isHighLoad =
    congestionFactor >= 0.25 ||
    recentTransactionCount >= 3 ||
    speed >= 2 ||
    burstActive;

  if (!running && !burstActive && recentTransactionCount === 0) {
    return {
      level: 'IDLE',
      multiplier: 0.2,
      label: 'Standby (minimal drain)',
    };
  }

  if (isHighLoad) {
    const multiplier = Number(
      (
        1.6 +
        congestionFactor * 2.2 +
        Math.min(1.5, recentTransactionCount * 0.25) +
        (burstActive ? 1.2 : 0) +
        (speed >= 2 ? Math.min(1.2, (speed - 1) * 0.3) : 0)
      ).toFixed(2)
    );
    return {
      level: 'HIGH',
      multiplier,
      label: 'High Activity (accelerated RF drain)',
    };
  }

  return {
    level: 'NORMAL',
    multiplier: 1,
    label: 'Normal Mesh Polling',
  };
}

export function computeNodeTickBatteryDrain(params: {
  device: Pick<
    VirtualDevice,
    'id' | 'isActive' | 'role' | 'gatewayCapable' | 'gatewayEnabled' | 'gatewayLoad' | 'discoveredNeighbours'
  >;
  activeLinksCount: number;
  congestionFactor: number;
  recentTxnsForNode: number;
  speed: number;
  isBursting?: boolean;
}): number {
  const {
    device,
    activeLinksCount,
    congestionFactor,
    recentTxnsForNode,
    speed,
    isBursting = false,
  } = params;

  if (!device.isActive) return 0;

  // Base standby drain per simulation tick
  let drain = 0.06;

  // High-activity conditions: congestion, speed >= 2x, active mesh links, gateway load, or RF burst
  const highActivitySignal =
    congestionFactor >= 0.25 ||
    recentTxnsForNode > 0 ||
    isBursting ||
    speed >= 2 ||
    device.gatewayLoad > 0;

  if (highActivitySignal) {
    const linkLoad = Math.min(0.6, activeLinksCount * 0.12);
    const congestionLoad = congestionFactor * 0.85;
    const txnLoad = Math.min(0.9, recentTxnsForNode * 0.22);
    const gatewayDuty =
      device.gatewayCapable && device.gatewayEnabled
        ? 0.18 + Math.min(0.4, device.gatewayLoad * 0.06)
        : 0;
    const relayDuty = device.role === 'RELAY' ? 0.16 : 0;
    const burstPenalty = isBursting ? 0.75 : 0;
    const speedFactor = speed >= 2 ? 1 + Math.min(0.6, (speed - 1) * 0.15) : 1;

    drain += (0.28 + linkLoad + congestionLoad + txnLoad + gatewayDuty + relayDuty + burstPenalty) * speedFactor;
  }

  return Math.round(drain * 100) / 100;
}

export function computeBatteryStats(devices: VirtualDevice[], links: WirelessLink[]) {
  const active = devices.filter((d) => d.isActive);
  if (active.length === 0) {
    return {
      averagePct: 0,
      lowBatteryCount: 0,
      depletedCount: 0,
      activeLinksCount: links.filter((l) => l.available && !l.manualDisabled).length,
    };
  }
  const total = active.reduce((sum, d) => sum + getNodeBattery(d), 0);
  const lowBatteryCount = active.filter((d) => getNodeBattery(d) < 20).length;
  const depletedCount = devices.filter((d) => getNodeBattery(d) <= 0).length;
  return {
    averagePct: Math.round(total / active.length),
    lowBatteryCount,
    depletedCount,
    activeLinksCount: links.filter((l) => l.available && !l.manualDisabled).length,
  };
}
