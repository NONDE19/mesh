import {
  CommunicationMode,
  MessageForwardingStep,
  TransactionRecord,
  VirtualDevice,
  WirelessLink,
} from '../types/coopmesh';

export type FrequencyChannelId = 'CH_1_2412' | 'CH_6_2437' | 'CH_11_2462' | 'BLE_37_2402';

export interface FrequencyChannelSpec {
  id: FrequencyChannelId;
  shortLabel: string;
  label: string;
  frequencyMhz: number;
  band: 'WIFI_24' | 'BLE_24';
}

export const FREQUENCY_CHANNELS: Record<FrequencyChannelId, FrequencyChannelSpec> = {
  CH_6_2437: {
    id: 'CH_6_2437',
    shortLabel: 'Ch 6',
    label: 'Wi-Fi Direct Ch 6 (2437 MHz)',
    frequencyMhz: 2437,
    band: 'WIFI_24',
  },
  CH_1_2412: {
    id: 'CH_1_2412',
    shortLabel: 'Ch 1',
    label: 'Wi-Fi Direct Ch 1 (2412 MHz)',
    frequencyMhz: 2412,
    band: 'WIFI_24',
  },
  CH_11_2462: {
    id: 'CH_11_2462',
    shortLabel: 'Ch 11',
    label: 'Wi-Fi Direct Ch 11 (2462 MHz)',
    frequencyMhz: 2462,
    band: 'WIFI_24',
  },
  BLE_37_2402: {
    id: 'BLE_37_2402',
    shortLabel: 'BLE 37',
    label: 'BLE Mesh Ch 37 (2402 MHz)',
    frequencyMhz: 2402,
    band: 'BLE_24',
  },
};

export type CollisionSeverity = 'COLLISION' | 'CONTENTION';

export interface FrequencyCollisionAlert {
  id: string;
  severity: CollisionSeverity;
  channelId: FrequencyChannelId;
  channelLabel: string;
  shortChannel: string;
  frequencyMhz: number;
  nodeIds: string[];
  nodeNames: string[];
  epicenter: { x: number; y: number };
  interferenceRadius: number;
  estimatedPacketLossPct: number;
  reason: string;
  mitigationHint: string;
}

/**
 * Determines the default rural unlicensed RF channel for a device based on its active links.
 * In rural deployments without coordinated channel planning, D2D_WIFI nodes commonly contend on Ch 6 (2437 MHz)
 * while BLE-only nodes share BLE Ch 37 (2402 MHz).
 */
export function resolveDeviceChannel(
  device: VirtualDevice,
  links: WirelessLink[],
  overrides: Record<string, FrequencyChannelId> = {}
): FrequencyChannelId {
  if (overrides[device.id]) {
    return overrides[device.id];
  }
  const activeLinks = links.filter(
    (l) => l.available && !l.manualDisabled && (l.sourceId === device.id || l.destinationId === device.id)
  );
  const hasWifi = activeLinks.some((l) => l.linkType === 'D2D_WIFI');
  const hasBleOnly = activeLinks.length > 0 && activeLinks.every((l) => l.linkType === 'D2D_BLE');
  if (hasBleOnly) {
    return 'BLE_37_2402';
  }
  if (hasWifi || device.role === 'AGENT' || device.role === 'RELAY' || device.role === 'GATEWAY') {
    return 'CH_6_2437';
  }
  return 'CH_6_2437';
}

function dist2D(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * Computes an orthogonal channel assignment (graph coloring over CH_6, CH_1, CH_11)
 * so interfering neighbors stop colliding on the same RF frequency.
 */
export function computeOrthogonalChannelPlan(
  devices: VirtualDevice[],
  links: WirelessLink[]
): Record<string, FrequencyChannelId> {
  const wifiChannels: FrequencyChannelId[] = ['CH_6_2437', 'CH_1_2412', 'CH_11_2462'];
  const activeDevices = devices.filter((d) => d.isActive);
  const plan: Record<string, FrequencyChannelId> = {};

  for (const dev of activeDevices) {
    const devLinks = links.filter(
      (l) => l.available && !l.manualDisabled && (l.sourceId === dev.id || l.destinationId === dev.id)
    );
    if (devLinks.length > 0 && devLinks.every((l) => l.linkType === 'D2D_BLE')) {
      plan[dev.id] = 'BLE_37_2402';
      continue;
    }

    const neighborChannels = new Set<FrequencyChannelId>();
    for (const other of activeDevices) {
      if (other.id === dev.id) continue;
      const d = dist2D(dev, other);
      const maxOverlap = Math.max(dev.wirelessRange, other.wirelessRange);
      if (d <= maxOverlap && plan[other.id]) {
        neighborChannels.add(plan[other.id]);
      }
    }

    const freeChannel = wifiChannels.find((ch) => !neighborChannels.has(ch));
    plan[dev.id] = freeChannel ?? wifiChannels[activeDevices.indexOf(dev) % wifiChannels.length];
  }

  return plan;
}

export interface DetectCollisionsInput {
  devices: VirtualDevice[];
  links: WirelessLink[];
  transactions: TransactionRecord[];
  activeStep?: MessageForwardingStep | null;
  congestionFactor?: number;
  communicationMode?: CommunicationMode;
  channelOverrides?: Record<string, FrequencyChannelId>;
  forcedSimultaneousNodeIds?: string[];
  nowMs?: number;
}

/**
 * Evaluates active and overlapping rural mesh nodes to detect simultaneous co-channel broadcasts
 * (data collisions) and high-risk co-channel contention zones.
 */
export function detectFrequencyCollisions({
  devices,
  links,
  transactions,
  activeStep = null,
  congestionFactor = 0,
  communicationMode = 'COOPERATIVE',
  channelOverrides = {},
  forcedSimultaneousNodeIds = [],
  nowMs = Date.now(),
}: DetectCollisionsInput): FrequencyCollisionAlert[] {
  const activeDevices = devices.filter((d) => d.isActive);
  if (activeDevices.length < 2) return [];

  // Identify devices that are actively broadcasting (via live animation step, recent concurrent transactions, or burst trigger)
  const broadcastingIds = new Set<string>(forcedSimultaneousNodeIds);

  if (activeStep && activeStep.status !== 'FAILED') {
    if (activeDevices.some((d) => d.id === activeStep.fromNodeId)) {
      broadcastingIds.add(activeStep.fromNodeId);
    }
    if (activeDevices.some((d) => d.id === activeStep.toNodeId)) {
      broadcastingIds.add(activeStep.toNodeId);
    }
  }

  // Recent transactions within a 12-second window whose active nodes overlap create simultaneous channel load
  const recentTxns = transactions.filter((t) => {
    const ts = new Date(t.createdAt).getTime();
    return Number.isFinite(ts) && nowMs - ts <= 12_000 && t.mode === 'COOPERATIVE';
  });
  if (recentTxns.length >= 2) {
    for (const t of recentTxns.slice(0, 4)) {
      for (const nid of t.routePath) {
        if (activeDevices.some((d) => d.id === nid)) {
          broadcastingIds.add(nid);
        }
      }
    }
  }

  // In high-congestion cooperative environments (>= 0.30), busy relays and agents experience hidden-node collisions
  if (communicationMode === 'COOPERATIVE' && congestionFactor >= 0.3) {
    for (const dev of activeDevices) {
      if (dev.role === 'AGENT' || dev.role === 'RELAY') {
        broadcastingIds.add(dev.id);
      }
    }
  }

  // Group active devices by RF frequency channel
  const byChannel = new Map<FrequencyChannelId, VirtualDevice[]>();
  for (const dev of activeDevices) {
    const ch = resolveDeviceChannel(dev, links, channelOverrides);
    const list = byChannel.get(ch) ?? [];
    list.push(dev);
    byChannel.set(ch, list);
  }

  const alerts: FrequencyCollisionAlert[] = [];

  for (const [channelId, chDevices] of byChannel.entries()) {
    if (chDevices.length < 2) continue;
    const spec = FREQUENCY_CHANNELS[channelId];

    // Build connected components of spatially overlapping devices on this same frequency channel
    const visited = new Set<string>();
    for (const seed of chDevices) {
      if (visited.has(seed.id)) continue;
      const cluster: VirtualDevice[] = [];
      const queue: VirtualDevice[] = [seed];
      visited.add(seed.id);

      while (queue.length > 0) {
        const cur = queue.shift()!;
        cluster.push(cur);
        for (const cand of chDevices) {
          if (visited.has(cand.id)) continue;
          const d = dist2D(cur, cand);
          const interferenceReach = Math.max(cur.wirelessRange, cand.wirelessRange) * 0.95;
          if (d <= interferenceReach) {
            visited.add(cand.id);
            queue.push(cand);
          }
        }
      }

      if (cluster.length < 2) continue;

      const activeBroadcasters = cluster.filter((d) => broadcastingIds.has(d.id));
      const hasSimultaneousCollision = activeBroadcasters.length >= 2;
      const hasDenseContention =
        communicationMode === 'COOPERATIVE' && cluster.length >= 3 && (congestionFactor >= 0.15 || activeBroadcasters.length >= 1);

      if (!hasSimultaneousCollision && !hasDenseContention) {
        continue;
      }

      const targetGroup = hasSimultaneousCollision ? activeBroadcasters : cluster;
      const cx = Math.round(targetGroup.reduce((s, d) => s + d.x, 0) / targetGroup.length);
      const cy = Math.round(targetGroup.reduce((s, d) => s + d.y, 0) / targetGroup.length);
      const maxOffset = Math.max(
        52,
        ...targetGroup.map((d) => Math.round(dist2D({ x: cx, y: cy }, d)) + 26)
      );

      const lossBase = hasSimultaneousCollision ? 24 : 9;
      const estimatedPacketLossPct = Math.min(
        78,
        Math.round(lossBase + (targetGroup.length - 2) * 11 + congestionFactor * 38)
      );

      const severity: CollisionSeverity = hasSimultaneousCollision ? 'COLLISION' : 'CONTENTION';
      const nodeIds = targetGroup.map((d) => d.id);
      const nodeNames = targetGroup.map((d) => d.displayName);

      const altChannel =
        channelId === 'CH_6_2437'
          ? 'Ch 1 (2412 MHz)'
          : channelId === 'CH_1_2412'
          ? 'Ch 11 (2462 MHz)'
          : 'Ch 6 (2437 MHz)';

      alerts.push({
        id: `COL-${channelId}-${nodeIds.join('-')}`,
        severity,
        channelId,
        channelLabel: spec.label,
        shortChannel: spec.shortLabel,
        frequencyMhz: spec.frequencyMhz,
        nodeIds,
        nodeNames,
        epicenter: { x: cx, y: cy },
        interferenceRadius: Math.min(185, maxOffset),
        estimatedPacketLossPct,
        reason: hasSimultaneousCollision
          ? `${nodeNames.join(' & ')} are transmitting simultaneously on ${spec.label}, risking RF packet collision.`
          : `${targetGroup.length} overlapping mesh nodes share ${spec.label} with hidden-terminal contention risk.`,
        mitigationHint: `Assign an orthogonal channel (${altChannel}) to ${nodeNames[nodeNames.length - 1]} or stagger broadcast slots.`,
      });
    }
  }

  // Sort active collisions before warnings
  return alerts.sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === 'COLLISION' ? -1 : 1;
    return b.estimatedPacketLossPct - a.estimatedPacketLossPct;
  });
}
