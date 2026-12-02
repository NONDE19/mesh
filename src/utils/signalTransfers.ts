import {
  CommunicationMode,
  MessageForwardingStep,
  RouteCalculationResult,
  Tower,
  VirtualDevice,
  WirelessLink,
} from '../types/coopmesh';
import {
  FREQUENCY_CHANNELS,
  FrequencyChannelId,
  resolveDeviceChannel,
} from './collisionDetection';
import { easeInOutCubic } from './simulationAnimation';
import {
  DEFAULT_TERRAIN_ZONES,
  evaluateLinkTerrainImpact,
} from './topologicalTerrain';

export type SignalTransferKind =
  | 'TXN_PAYLOAD'
  | 'RETURN_ACK'
  | 'ROUTE_PROBE'
  | 'MESH_BEACON'
  | 'CELLULAR_UPLINK'
  | 'NMS_SYNC';

export type SignalProtocol = 'D2D_WIFI' | 'D2D_BLE' | 'CELL_LTE' | 'CORE_IP';

export type SignalTransferStatus = 'TRANSFERRING' | 'ATTENUATED' | 'BLOCKED';

export interface SignalTransferStream {
  id: string;
  kind: SignalTransferKind;
  kindLabel: string;
  protocol: SignalProtocol;
  fromNodeId: string;
  toNodeId: string;
  fromLabel: string;
  toLabel: string;
  fromPos: { x: number; y: number };
  toPos: { x: number; y: number };
  direction: 'REQUEST' | 'RESPONSE' | 'BEACON';
  signalQuality: number;
  signalDbm: number;
  latencyMs: number;
  bitrateKbps: number;
  payloadBytes: number;
  channelLabel: string;
  isRoutePath: boolean;
  obstructedByTerrain: boolean;
  terrainDelayMs: number;
  status: SignalTransferStatus;
  phaseOffset: number;
  cycleDurationMs: number;
}

export interface SignalTransferFrame extends SignalTransferStream {
  progress: number;
  x: number;
  y: number;
  trailX: number;
  trailY: number;
}

export interface SignalTransferSummary {
  totalStreams: number;
  activeStreams: number;
  attenuatedStreams: number;
  blockedStreams: number;
  aggregateKbps: number;
  avgLatencyMs: number;
  avgSignalDbm: number;
  packetsPerSec: number;
}

const INFRA_POSITIONS: Record<string, { label: string; x: number; y: number }> = {
  'SRV-TXN': { label: 'MoMo Server', x: 925, y: 175 },
  'SRV-NMS': { label: 'Mgmt Server', x: 925, y: 465 },
};

function toDbm(quality: number): number {
  const clamped = Math.max(0, Math.min(100, quality));
  return Math.round(-96 + clamped * 0.48);
}

export function computeSignalBitrateKbps(params: {
  signalQuality: number;
  protocol: SignalProtocol;
  congestionFactor: number;
  terrainObstructed?: boolean;
}): number {
  const qFactor = Math.max(0.15, Math.min(1, params.signalQuality / 100));
  const congestionFactor = Math.max(0.25, 1 - params.congestionFactor * 0.55);
  const terrainScale = params.terrainObstructed ? 0.72 : 1;

  const baseKbps =
    params.protocol === 'CORE_IP'
      ? 420
      : params.protocol === 'CELL_LTE'
      ? 148
      : params.protocol === 'D2D_WIFI'
      ? 38
      : 14;

  return Number((baseKbps * qFactor * congestionFactor * terrainScale).toFixed(1));
}

function resolveNodeInfo(
  nodeId: string,
  devices: VirtualDevice[],
  tower: Tower
): { label: string; x: number; y: number } | null {
  if (INFRA_POSITIONS[nodeId]) return INFRA_POSITIONS[nodeId];
  if (nodeId === tower.id || nodeId === 'TOWER-1') {
    return { label: tower.name, x: tower.x, y: tower.y };
  }
  const dev = devices.find((d) => d.id === nodeId);
  if (!dev) return null;
  return { label: dev.displayName, x: dev.x, y: dev.y };
}

export function buildActiveSignalFlows(params: {
  tower: Tower;
  devices: VirtualDevice[];
  links: WirelessLink[];
  highlightedRoute: RouteCalculationResult | null;
  activeStep?: MessageForwardingStep | null;
  communicationMode: CommunicationMode;
  congestionFactor: number;
  topologicalMapEnabled: boolean;
  channelOverrides?: Record<string, FrequencyChannelId>;
}): SignalTransferStream[] {
  const {
    tower,
    devices,
    links,
    highlightedRoute,
    activeStep = null,
    communicationMode,
    congestionFactor,
    topologicalMapEnabled,
    channelOverrides = {},
  } = params;

  const flows: SignalTransferStream[] = [];
  const devMap = new Map(devices.map((d) => [d.id, d]));
  const linkMap = new Map<string, WirelessLink>();
  for (const l of links) {
    linkMap.set(`${l.sourceId}::${l.destinationId}`, l);
    linkMap.set(`${l.destinationId}::${l.sourceId}`, l);
  }

  const routePairs = new Set<string>();

  // 1. Live active transaction forwarding hop (highest priority)
  if (activeStep) {
    const fromInfo = resolveNodeInfo(activeStep.fromNodeId, devices, tower);
    const toInfo = resolveNodeInfo(activeStep.toNodeId, devices, tower);
    if (fromInfo && toInfo) {
      const link = linkMap.get(`${activeStep.fromNodeId}::${activeStep.toNodeId}`);
      const isCoreHop =
        activeStep.fromNodeId === 'SRV-TXN' ||
        activeStep.toNodeId === 'SRV-TXN' ||
        activeStep.fromNodeId === 'TOWER-1' ||
        activeStep.toNodeId === 'TOWER-1';
      const protocol: SignalProtocol = isCoreHop
        ? 'CELL_LTE'
        : link?.linkType ?? 'D2D_WIFI';
      const srcDev = devMap.get(activeStep.fromNodeId);
      const chId = srcDev
        ? resolveDeviceChannel(srcDev, links, channelOverrides)
        : 'CH_6_2437';
      const quality = link
        ? link.linkQuality
        : srcDev?.cellularSignalStrength ?? 88;
      const terrainImpact =
        !isCoreHop && topologicalMapEnabled
          ? evaluateLinkTerrainImpact(fromInfo, toInfo, DEFAULT_TERRAIN_ZONES, true)
          : null;
      const obstructed = Boolean(terrainImpact?.obstructed);

      flows.push({
        id: `SIG-TXN-${activeStep.id}`,
        kind: activeStep.direction === 'RESPONSE' ? 'RETURN_ACK' : 'TXN_PAYLOAD',
        kindLabel:
          activeStep.status === 'FAILED'
            ? 'Blocked Payload'
            : activeStep.direction === 'RESPONSE'
            ? 'Return ACK'
            : 'MoMo Payload',
        protocol,
        fromNodeId: activeStep.fromNodeId,
        toNodeId: activeStep.toNodeId,
        fromLabel: fromInfo.label,
        toLabel: toInfo.label,
        fromPos: { x: fromInfo.x, y: fromInfo.y },
        toPos: { x: toInfo.x, y: toInfo.y },
        direction: activeStep.direction,
        signalQuality: activeStep.status === 'FAILED' ? 0 : quality,
        signalDbm: activeStep.status === 'FAILED' ? -96 : toDbm(quality),
        latencyMs: activeStep.latencyMs,
        bitrateKbps:
          activeStep.status === 'FAILED'
            ? 0
            : computeSignalBitrateKbps({
                signalQuality: quality,
                protocol,
                congestionFactor,
                terrainObstructed: obstructed,
              }),
        payloadBytes: activeStep.direction === 'RESPONSE' ? 512 : 1420,
        channelLabel: isCoreHop ? 'LTE-B20' : FREQUENCY_CHANNELS[chId].shortLabel,
        isRoutePath: true,
        obstructedByTerrain: obstructed,
        terrainDelayMs: terrainImpact ? Math.round(terrainImpact.addedLatencyMs) : 0,
        status:
          activeStep.status === 'FAILED'
            ? 'BLOCKED'
            : obstructed
            ? 'ATTENUATED'
            : 'TRANSFERRING',
        phaseOffset: 0,
        cycleDurationMs: 1200,
      });
    }
  }

  // 2. Highlighted Cooperative route carrier streams (or Conventional blocked alert)
  if (highlightedRoute) {
    if (
      communicationMode === 'COOPERATIVE' &&
      highlightedRoute.reachable &&
      highlightedRoute.path.length > 1
    ) {
      for (let i = 0; i < highlightedRoute.path.length - 1; i++) {
        const fromId = highlightedRoute.path[i];
        const toId = highlightedRoute.path[i + 1];
        routePairs.add(`${fromId}::${toId}`);
        routePairs.add(`${toId}::${fromId}`);

        const fromInfo = resolveNodeInfo(fromId, devices, tower);
        const toInfo = resolveNodeInfo(toId, devices, tower);
        const link = linkMap.get(`${fromId}::${toId}`);
        if (!fromInfo || !toInfo || !link || !link.available || link.manualDisabled) continue;

        const terrainImpact = topologicalMapEnabled
          ? evaluateLinkTerrainImpact(fromInfo, toInfo, DEFAULT_TERRAIN_ZONES, true)
          : null;
        const obstructed = Boolean(terrainImpact?.obstructed);
        const srcDev = devMap.get(fromId);
        const chId = srcDev ? resolveDeviceChannel(srcDev, links, channelOverrides) : 'CH_6_2437';

        flows.push({
          id: `SIG-RTE-${fromId}-${toId}`,
          kind: 'ROUTE_PROBE',
          kindLabel: 'Route Relay',
          protocol: link.linkType,
          fromNodeId: fromId,
          toNodeId: toId,
          fromLabel: fromInfo.label,
          toLabel: toInfo.label,
          fromPos: { x: fromInfo.x, y: fromInfo.y },
          toPos: { x: toInfo.x, y: toInfo.y },
          direction: 'REQUEST',
          signalQuality: link.linkQuality,
          signalDbm: toDbm(link.linkQuality),
          latencyMs: link.latencyMs,
          bitrateKbps: computeSignalBitrateKbps({
            signalQuality: link.linkQuality,
            protocol: link.linkType,
            congestionFactor,
            terrainObstructed: obstructed,
          }),
          payloadBytes: 384,
          channelLabel: FREQUENCY_CHANNELS[chId].shortLabel,
          isRoutePath: true,
          obstructedByTerrain: obstructed,
          terrainDelayMs: terrainImpact ? Math.round(terrainImpact.addedLatencyMs) : 0,
          status: obstructed ? 'ATTENUATED' : 'TRANSFERRING',
          phaseOffset: (i * 0.24) % 1,
          cycleDurationMs: Math.max(950, 1250 + link.latencyMs * 10),
        });
      }
    } else if (
      communicationMode === 'CONVENTIONAL' &&
      !highlightedRoute.reachable &&
      highlightedRoute.originDeviceId
    ) {
      const originInfo = resolveNodeInfo(highlightedRoute.originDeviceId, devices, tower);
      if (originInfo) {
        flows.push({
          id: `SIG-BLK-${highlightedRoute.originDeviceId}`,
          kind: 'CELLULAR_UPLINK',
          kindLabel: 'Blocked Direct LTE',
          protocol: 'CELL_LTE',
          fromNodeId: highlightedRoute.originDeviceId,
          toNodeId: tower.id,
          fromLabel: originInfo.label,
          toLabel: tower.name,
          fromPos: { x: originInfo.x, y: originInfo.y },
          toPos: { x: tower.x, y: tower.y },
          direction: 'REQUEST',
          signalQuality: 0,
          signalDbm: -96,
          latencyMs: 0,
          bitrateKbps: 0,
          payloadBytes: 256,
          channelLabel: 'LTE-B20',
          isRoutePath: false,
          obstructedByTerrain: false,
          terrainDelayMs: 0,
          status: 'BLOCKED',
          phaseOffset: 0.1,
          cycleDurationMs: 1800,
        });
      }
    }
  }

  // 3. Active D2D wireless mesh beacon & neighbor discovery streams
  links.forEach((link, idx) => {
    if (!link.available || link.manualDisabled) return;
    if (routePairs.has(`${link.sourceId}::${link.destinationId}`)) return;

    const src = devMap.get(link.sourceId);
    const dst = devMap.get(link.destinationId);
    if (!src || !dst || !src.isActive || !dst.isActive) return;

    const terrainImpact = topologicalMapEnabled
      ? evaluateLinkTerrainImpact(src, dst, DEFAULT_TERRAIN_ZONES, true)
      : null;
    const obstructed = Boolean(terrainImpact?.obstructed);
    const chId = resolveDeviceChannel(src, links, channelOverrides);

    flows.push({
      id: `SIG-MESH-${link.id}`,
      kind: 'MESH_BEACON',
      kindLabel: obstructed ? 'Attenuated Beacon' : 'D2D Mesh Beacon',
      protocol: link.linkType,
      fromNodeId: src.id,
      toNodeId: dst.id,
      fromLabel: src.displayName,
      toLabel: dst.displayName,
      fromPos: { x: src.x, y: src.y },
      toPos: { x: dst.x, y: dst.y },
      direction: 'BEACON',
      signalQuality: link.linkQuality,
      signalDbm: toDbm(link.linkQuality),
      latencyMs: link.latencyMs,
      bitrateKbps: computeSignalBitrateKbps({
        signalQuality: link.linkQuality,
        protocol: link.linkType,
        congestionFactor,
        terrainObstructed: obstructed,
      }),
      payloadBytes: 128,
      channelLabel: FREQUENCY_CHANNELS[chId].shortLabel,
      isRoutePath: false,
      obstructedByTerrain: obstructed,
      terrainDelayMs: terrainImpact ? Math.round(terrainImpact.addedLatencyMs) : 0,
      status: obstructed ? 'ATTENUATED' : 'TRANSFERRING',
      phaseOffset: ((idx * 0.19) % 1),
      cycleDurationMs: Math.max(1350, 1750 + link.latencyMs * 12),
    });
  });

  // 4. Cellular uplinks from active gateways & cellular-connected nodes -> Tower -> Core Servers
  devices.forEach((dev, idx) => {
    if (!dev.isActive || dev.cellularState === 'NONE') return;
    if (!tower.isActive && dev.manualCellularOverride === 'AUTO') return;

    const isSelectedGw =
      Boolean(highlightedRoute?.reachable && highlightedRoute.targetGatewayId === dev.id);
    const quality = Math.max(20, dev.cellularSignalStrength || (dev.cellularState === 'STRONG' ? 85 : 52));
    const latency = dev.gatewayLatencyMs || (dev.cellularState === 'STRONG' ? 34 : 68);

    flows.push({
      id: `SIG-CELL-${dev.id}`,
      kind: 'CELLULAR_UPLINK',
      kindLabel: dev.gatewayCapable && dev.gatewayEnabled ? 'Gateway Uplink' : 'Cellular Sync',
      protocol: 'CELL_LTE',
      fromNodeId: dev.id,
      toNodeId: tower.id,
      fromLabel: dev.displayName,
      toLabel: tower.name,
      fromPos: { x: dev.x, y: dev.y },
      toPos: { x: tower.x, y: tower.y },
      direction: 'REQUEST',
      signalQuality: quality,
      signalDbm: toDbm(quality),
      latencyMs: latency,
      bitrateKbps: computeSignalBitrateKbps({
        signalQuality: quality,
        protocol: 'CELL_LTE',
        congestionFactor,
      }),
      payloadBytes: isSelectedGw ? 768 : 256,
      channelLabel: 'LTE-B20',
      isRoutePath: isSelectedGw,
      obstructedByTerrain: false,
      terrainDelayMs: 0,
      status: dev.cellularState === 'WEAK' ? 'ATTENUATED' : 'TRANSFERRING',
      phaseOffset: ((idx * 0.31 + 0.15) % 1),
      cycleDurationMs: Math.max(1100, 1450 + latency * 8),
    });
  });

  if (tower.isActive) {
    const activeGwCount = devices.filter(
      (d) => d.isActive && d.gatewayCapable && d.gatewayEnabled && d.cellularState !== 'NONE'
    ).length;

    if (activeGwCount > 0) {
      const txnSrv = INFRA_POSITIONS['SRV-TXN'];
      const hasSelectedGw = Boolean(highlightedRoute?.reachable && highlightedRoute.targetGatewayId);
      flows.push({
        id: 'SIG-BACKBONE-TXN',
        kind: 'CELLULAR_UPLINK',
        kindLabel: 'Backhaul Ledger Stream',
        protocol: 'CORE_IP',
        fromNodeId: tower.id,
        toNodeId: 'SRV-TXN',
        fromLabel: tower.name,
        toLabel: txnSrv.label,
        fromPos: { x: tower.x, y: tower.y },
        toPos: { x: txnSrv.x, y: txnSrv.y },
        direction: 'REQUEST',
        signalQuality: 96,
        signalDbm: toDbm(96),
        latencyMs: 14,
        bitrateKbps: computeSignalBitrateKbps({
          signalQuality: 96,
          protocol: 'CORE_IP',
          congestionFactor,
        }),
        payloadBytes: 1024,
        channelLabel: 'FIBER-10G',
        isRoutePath: hasSelectedGw,
        obstructedByTerrain: false,
        terrainDelayMs: 0,
        status: 'TRANSFERRING',
        phaseOffset: 0.42,
        cycleDurationMs: 1050,
      });
    }

    const nmsSrv = INFRA_POSITIONS['SRV-NMS'];
    flows.push({
      id: 'SIG-BACKBONE-NMS',
      kind: 'NMS_SYNC',
      kindLabel: 'Topology Telemetry',
      protocol: 'CORE_IP',
      fromNodeId: tower.id,
      toNodeId: 'SRV-NMS',
      fromLabel: tower.name,
      toLabel: nmsSrv.label,
      fromPos: { x: tower.x, y: tower.y },
      toPos: { x: nmsSrv.x, y: nmsSrv.y },
      direction: 'BEACON',
      signalQuality: 94,
      signalDbm: toDbm(94),
      latencyMs: 18,
      bitrateKbps: computeSignalBitrateKbps({
        signalQuality: 94,
        protocol: 'CORE_IP',
        congestionFactor,
      }),
      payloadBytes: 320,
      channelLabel: 'CTRL-IP',
      isRoutePath: false,
      obstructedByTerrain: false,
      terrainDelayMs: 0,
      status: 'TRANSFERRING',
      phaseOffset: 0.78,
      cycleDurationMs: 1900,
    });
  }

  return flows;
}

export function evaluateSignalTransferFrames(
  flows: SignalTransferStream[],
  elapsedMs: number,
  simulationSpeed: number,
  simulationRunning: boolean,
  activeStepProgress?: number
): SignalTransferFrame[] {
  const speedScale = (simulationRunning ? 1.0 : 0.38) * Math.max(0.4, simulationSpeed);

  return flows.map((flow) => {
    let rawProgress: number;
    if (flow.status === 'BLOCKED') {
      // Blocked beam pulses half-way repeatedly to show failure at boundary
      rawProgress = ((elapsedMs * speedScale) / flow.cycleDurationMs + flow.phaseOffset) % 0.52;
    } else if (flow.id.startsWith('SIG-TXN-') && activeStepProgress !== undefined) {
      rawProgress = Math.max(0, Math.min(1, activeStepProgress));
    } else {
      rawProgress = ((elapsedMs * speedScale) / flow.cycleDurationMs + flow.phaseOffset) % 1;
    }

    const eased = easeInOutCubic(rawProgress);
    const trailEased = easeInOutCubic(Math.max(0, rawProgress - 0.18));

    return {
      ...flow,
      progress: rawProgress,
      x: flow.fromPos.x + (flow.toPos.x - flow.fromPos.x) * eased,
      y: flow.fromPos.y + (flow.toPos.y - flow.fromPos.y) * eased,
      trailX: flow.fromPos.x + (flow.toPos.x - flow.fromPos.x) * trailEased,
      trailY: flow.fromPos.y + (flow.toPos.y - flow.fromPos.y) * trailEased,
    };
  });
}

export function summarizeSignalTransfers(
  flows: SignalTransferStream[],
  simulationRunning: boolean,
  simulationSpeed: number
): SignalTransferSummary {
  const active = flows.filter((f) => f.status !== 'BLOCKED');
  const attenuatedStreams = flows.filter((f) => f.status === 'ATTENUATED').length;
  const blockedStreams = flows.filter((f) => f.status === 'BLOCKED').length;

  if (active.length === 0) {
    return {
      totalStreams: flows.length,
      activeStreams: 0,
      attenuatedStreams,
      blockedStreams,
      aggregateKbps: 0,
      avgLatencyMs: 0,
      avgSignalDbm: -96,
      packetsPerSec: 0,
    };
  }

  const speedScale = (simulationRunning ? 1.0 : 0.38) * Math.max(0.4, simulationSpeed);
  const aggregateKbps = Number(active.reduce((sum, f) => sum + f.bitrateKbps, 0).toFixed(1));
  const avgLatencyMs = Math.round(active.reduce((sum, f) => sum + f.latencyMs, 0) / active.length);
  const avgSignalDbm = Math.round(active.reduce((sum, f) => sum + f.signalDbm, 0) / active.length);
  const packetsPerSec = Number(
    active
      .reduce((sum, f) => sum + (1000 * speedScale) / Math.max(350, f.cycleDurationMs), 0)
      .toFixed(1)
  );

  return {
    totalStreams: flows.length,
    activeStreams: active.length,
    attenuatedStreams,
    blockedStreams,
    aggregateKbps,
    avgLatencyMs,
    avgSignalDbm,
    packetsPerSec,
  };
}
