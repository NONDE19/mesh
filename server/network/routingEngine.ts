import {
  CommunicationMode,
  RouteCalculationResult,
  RoutingMode,
  Tower,
  VirtualDevice,
  WirelessLink,
} from '../../src/types/coopmesh.ts';

function isViableGateway(device: VirtualDevice, tower: Tower): boolean {
  if (!device.isActive) return false;
  if (!device.gatewayCapable || !device.gatewayEnabled) return false;
  if (device.cellularState === 'NONE') return false;
  if (!tower.isActive && device.manualCellularOverride !== 'STRONG' && device.manualCellularOverride !== 'WEAK') {
    return false;
  }
  return device.gatewayLoad < device.gatewayCapacity;
}

function isViableRelay(device: VirtualDevice, tower: Tower): boolean {
  const isUnavailableGateway =
    (device.gatewayCapable || device.role === 'GATEWAY') &&
    (!device.gatewayEnabled ||
      device.cellularState === 'NONE' ||
      (!tower.isActive &&
        device.manualCellularOverride !== 'STRONG' &&
        device.manualCellularOverride !== 'WEAK'));

  return (
    device.isActive &&
    device.batteryLevel > 5 &&
    device.relayCapable &&
    device.relayAvailable &&
    !isUnavailableGateway
  );
}

function canCommunicateDirectlyWithTower(device: VirtualDevice, tower: Tower): boolean {
  if (!device.isActive) return false;
  if (device.cellularState === 'NONE') return false;
  if (!tower.isActive && device.manualCellularOverride === 'AUTO') return false;
  return true;
}

function buildAdjacencyMap(
  devices: VirtualDevice[],
  links: WirelessLink[],
  excludeDeviceIds: Set<string> = new Set(),
  excludeLinkIds: Set<string> = new Set()
): {
  deviceMap: Map<string, VirtualDevice>;
  adj: Map<string, Array<{ neighbourId: string; link: WirelessLink }>>;
} {
  const deviceMap = new Map<string, VirtualDevice>();
  const adj = new Map<string, Array<{ neighbourId: string; link: WirelessLink }>>();

  for (const d of devices) {
    deviceMap.set(d.id, d);
    adj.set(d.id, []);
  }

  for (const link of links) {
    if (!link.available || link.manualDisabled) continue;
    if (excludeLinkIds.has(link.id)) continue;
    if (excludeDeviceIds.has(link.sourceId) || excludeDeviceIds.has(link.destinationId)) continue;

    const src = deviceMap.get(link.sourceId);
    const dst = deviceMap.get(link.destinationId);
    if (!src || !dst || !src.isActive || !dst.isActive) continue;

    adj.get(link.sourceId)?.push({ neighbourId: link.destinationId, link });
    adj.get(link.destinationId)?.push({ neighbourId: link.sourceId, link });
  }

  return { deviceMap, adj };
}

export function calculateEdgeWeight(
  from: VirtualDevice,
  to: VirtualDevice,
  link: WirelessLink,
  congestionFactor = 0
): number {
  const qualityPenalty = (100 - link.linkQuality) / 20;
  const latencyPenalty = link.latencyMs / 35;
  const batteryPenalty = to.batteryLevel < 25 ? 4.5 : (100 - to.batteryLevel) / 45;
  const congestionPenalty = congestionFactor * 3.5;
  const reliabilityPenalty = (1 - link.deliveryProbability) * 8;
  return Number((1 + qualityPenalty + latencyPenalty + batteryPenalty + congestionPenalty + reliabilityPenalty).toFixed(3));
}

export function calculateGatewayTerminationCost(gateway: VirtualDevice, congestionFactor = 0): number {
  const signalPenalty = gateway.cellularState === 'WEAK' ? 4.2 : 0.4;
  const loadRatio = gateway.gatewayCapacity > 0 ? gateway.gatewayLoad / gateway.gatewayCapacity : 1;
  const loadPenalty = loadRatio * 5.0 + congestionFactor * 2.0;
  const reliabilityPenalty = (1 - gateway.gatewayReliability) * 10;
  const latencyPenalty = gateway.gatewayLatencyMs / 45;
  return Number((signalPenalty + loadPenalty + reliabilityPenalty + latencyPenalty).toFixed(3));
}

/**
 * Mode A: Breadth-First Search (shortest-hop routing to a reachable gateway)
 */
export function findShortestHopRouteBFS(
  originDeviceId: string,
  devices: VirtualDevice[],
  links: WirelessLink[],
  tower: Tower,
  hopLimit = 6,
  options?: {
    excludeDeviceIds?: Set<string>;
    excludeLinkIds?: Set<string>;
    allowDirectCellular?: boolean;
  }
): RouteCalculationResult {
  const { deviceMap, adj } = buildAdjacencyMap(
    devices,
    links,
    options?.excludeDeviceIds,
    options?.excludeLinkIds
  );

  const origin = deviceMap.get(originDeviceId);
  if (!origin || !origin.isActive) {
    return {
      originDeviceId,
      targetGatewayId: null,
      path: [],
      hopCount: 0,
      totalCost: Infinity,
      estimatedLatencyMs: 0,
      reachable: false,
      mode: 'BFS_SHORTEST_HOP',
      discoverySource: 'UNREACHABLE',
      reason: 'Origin device is inactive or unavailable.',
    };
  }

  // If device itself has usable cellular connectivity and direct cellular is allowed
  if (options?.allowDirectCellular !== false && canCommunicateDirectlyWithTower(origin, tower)) {
    const upstreamLatency = origin.cellularState === 'STRONG' ? 35 : 95;
    return {
      originDeviceId,
      targetGatewayId: origin.id,
      path: [origin.id],
      hopCount: 0,
      totalCost: origin.cellularState === 'STRONG' ? 1 : 3,
      estimatedLatencyMs: upstreamLatency,
      reachable: true,
      mode: 'BFS_SHORTEST_HOP',
      discoverySource: 'DIRECT_CELLULAR',
    };
  }

  // BFS over local D2D neighbours to find fewest-hop active gateway
  const queue: Array<{ nodeId: string; path: string[]; latency: number; cost: number }> = [
    { nodeId: originDeviceId, path: [originDeviceId], latency: 0, cost: 0 },
  ];
  const visited = new Set<string>([originDeviceId]);

  while (queue.length > 0) {
    const current = queue.shift()!;
    const currentHops = current.path.length - 1;

    if (current.nodeId !== originDeviceId) {
      const node = deviceMap.get(current.nodeId);
      if (node && isViableGateway(node, tower)) {
        return {
          originDeviceId,
          targetGatewayId: node.id,
          path: current.path,
          hopCount: currentHops,
          totalCost: Number((current.cost + calculateGatewayTerminationCost(node)).toFixed(2)),
          estimatedLatencyMs: Math.round(current.latency + node.gatewayLatencyMs),
          reachable: true,
          mode: 'BFS_SHORTEST_HOP',
          discoverySource: 'LOCAL_NEIGHBOUR',
        };
      }
    }

    if (currentHops >= hopLimit) continue;

    // Intermediate nodes beyond origin must be viable relays (or gateways)
    if (current.nodeId !== originDeviceId) {
      const currDev = deviceMap.get(current.nodeId);
      if (!currDev || !isViableRelay(currDev, tower)) continue;
    }

    const neighbours = adj.get(current.nodeId) ?? [];
    for (const edge of neighbours) {
      if (visited.has(edge.neighbourId)) continue;
      const nextDev = deviceMap.get(edge.neighbourId);
      if (!nextDev) continue;

      // Neighbour must be either a viable gateway OR a viable relay
      if (!isViableGateway(nextDev, tower) && !isViableRelay(nextDev, tower)) continue;

      visited.add(edge.neighbourId);
      queue.push({
        nodeId: edge.neighbourId,
        path: [...current.path, edge.neighbourId],
        latency: current.latency + edge.link.latencyMs,
        cost: current.cost + edge.link.cost,
      });
    }
  }

  return {
    originDeviceId,
    targetGatewayId: null,
    path: [],
    hopCount: 0,
    totalCost: Infinity,
    estimatedLatencyMs: 0,
    reachable: false,
    mode: 'BFS_SHORTEST_HOP',
    discoverySource: 'UNREACHABLE',
    reason: 'No viable cooperative relay path to an active gateway within hop limit.',
  };
}

/**
 * Mode B: Dijkstra's algorithm for weighted routing (link quality, latency, battery, gateway quality, load)
 */
export function findWeightedRouteDijkstra(
  originDeviceId: string,
  devices: VirtualDevice[],
  links: WirelessLink[],
  tower: Tower,
  hopLimit = 6,
  congestionFactor = 0,
  options?: {
    excludeDeviceIds?: Set<string>;
    excludeLinkIds?: Set<string>;
    allowDirectCellular?: boolean;
  }
): RouteCalculationResult {
  const { deviceMap, adj } = buildAdjacencyMap(
    devices,
    links,
    options?.excludeDeviceIds,
    options?.excludeLinkIds
  );

  const origin = deviceMap.get(originDeviceId);
  if (!origin || !origin.isActive) {
    return {
      originDeviceId,
      targetGatewayId: null,
      path: [],
      hopCount: 0,
      totalCost: Infinity,
      estimatedLatencyMs: 0,
      reachable: false,
      mode: 'DIJKSTRA_WEIGHTED',
      discoverySource: 'UNREACHABLE',
      reason: 'Origin device is inactive or unavailable.',
    };
  }

  // Evaluate direct cellular candidate if strong or weak
  let bestDirect: RouteCalculationResult | null = null;
  if (options?.allowDirectCellular !== false && canCommunicateDirectlyWithTower(origin, tower)) {
    const directCost = origin.cellularState === 'STRONG' ? 1.2 : 6.8 + congestionFactor * 3;
    const directLat = origin.cellularState === 'STRONG' ? 35 : 135 + congestionFactor * 90;
    bestDirect = {
      originDeviceId,
      targetGatewayId: origin.id,
      path: [origin.id],
      hopCount: 0,
      totalCost: Number(directCost.toFixed(2)),
      estimatedLatencyMs: Math.round(directLat),
      reachable: true,
      mode: 'DIJKSTRA_WEIGHTED',
      discoverySource: 'DIRECT_CELLULAR',
    };

    // If strong direct cellular, return immediately
    if (origin.cellularState === 'STRONG') {
      return bestDirect;
    }
  }

  // Dijkstra over wireless mesh links to all reachable gateways
  const dist = new Map<string, number>();
  const latencyMap = new Map<string, number>();
  const prev = new Map<string, string | null>();
  const hops = new Map<string, number>();
  const unvisited = new Set<string>(devices.map((d) => d.id));

  dist.set(originDeviceId, 0);
  latencyMap.set(originDeviceId, 0);
  prev.set(originDeviceId, null);
  hops.set(originDeviceId, 0);

  let bestGatewayResult: RouteCalculationResult | null = null;

  while (unvisited.size > 0) {
    let currentId: string | null = null;
    let smallestDist = Infinity;
    for (const id of unvisited) {
      const d = dist.get(id) ?? Infinity;
      if (d < smallestDist) {
        smallestDist = d;
        currentId = id;
      }
    }

    if (currentId === null || smallestDist === Infinity) break;
    unvisited.delete(currentId);

    const currentDev = deviceMap.get(currentId);
    const currentHops = hops.get(currentId) ?? 0;
    if (!currentDev) continue;

    // Evaluate gateway termination option (excluding origin if we are comparing relay path)
    if (currentId !== originDeviceId && isViableGateway(currentDev, tower)) {
      const termCost = smallestDist + calculateGatewayTerminationCost(currentDev, congestionFactor);
      const path: string[] = [];
      let trace: string | null = currentId;
      while (trace) {
        path.unshift(trace);
        trace = prev.get(trace) ?? null;
      }

      if (!bestGatewayResult || termCost < bestGatewayResult.totalCost) {
        bestGatewayResult = {
          originDeviceId,
          targetGatewayId: currentId,
          path,
          hopCount: path.length - 1,
          totalCost: Number(termCost.toFixed(2)),
          estimatedLatencyMs: Math.round((latencyMap.get(currentId) ?? 0) + currentDev.gatewayLatencyMs),
          reachable: true,
          mode: 'DIJKSTRA_WEIGHTED',
          discoverySource: 'SERVER_ASSISTED',
        };
      }
    }

    if (currentHops >= hopLimit) continue;
    if (currentId !== originDeviceId && !isViableRelay(currentDev, tower)) continue;

    const neighbours = adj.get(currentId) ?? [];
    for (const edge of neighbours) {
      if (!unvisited.has(edge.neighbourId)) continue;
      const nextDev = deviceMap.get(edge.neighbourId);
      if (!nextDev) continue;
      if (!isViableGateway(nextDev, tower) && !isViableRelay(nextDev, tower)) continue;

      const edgeWeight = calculateEdgeWeight(currentDev, nextDev, edge.link, congestionFactor);
      const alt = smallestDist + edgeWeight;
      if (alt < (dist.get(edge.neighbourId) ?? Infinity)) {
        dist.set(edge.neighbourId, alt);
        latencyMap.set(edge.neighbourId, (latencyMap.get(currentId) ?? 0) + edge.link.latencyMs);
        prev.set(edge.neighbourId, currentId);
        hops.set(edge.neighbourId, currentHops + 1);
      }
    }
  }

  // If weak direct cellular AND a cooperative mesh route exists, pick lower total weighted cost
  if (bestDirect && bestGatewayResult) {
    return bestGatewayResult.totalCost < bestDirect.totalCost ? bestGatewayResult : bestDirect;
  }
  if (bestGatewayResult) return bestGatewayResult;
  if (bestDirect) return bestDirect;

  return {
    originDeviceId,
    targetGatewayId: null,
    path: [],
    hopCount: 0,
    totalCost: Infinity,
    estimatedLatencyMs: 0,
    reachable: false,
    mode: 'DIJKSTRA_WEIGHTED',
    discoverySource: 'UNREACHABLE',
    reason: 'No viable gateway path discovered within weighted routing constraints.',
  };
}

export function resolveCommunicationRoute(params: {
  originDeviceId: string;
  communicationMode: CommunicationMode;
  routingMode: RoutingMode;
  devices: VirtualDevice[];
  links: WirelessLink[];
  tower: Tower;
  hopLimit?: number;
  congestionFactor?: number;
  excludeDeviceIds?: Set<string>;
  excludeLinkIds?: Set<string>;
}): RouteCalculationResult {
  const {
    originDeviceId,
    communicationMode,
    routingMode,
    devices,
    links,
    tower,
    hopLimit = 6,
    congestionFactor = 0,
    excludeDeviceIds,
    excludeLinkIds,
  } = params;

  const origin = devices.find((d) => d.id === originDeviceId);
  if (!origin || !origin.isActive) {
    return {
      originDeviceId,
      targetGatewayId: null,
      path: [],
      hopCount: 0,
      totalCost: Infinity,
      estimatedLatencyMs: 0,
      reachable: false,
      mode: routingMode,
      discoverySource: 'UNREACHABLE',
      reason: 'Origin device is inactive or offline.',
    };
  }

  // Conventional mode: ONLY direct cellular connectivity to tower is permitted
  if (communicationMode === 'CONVENTIONAL') {
    if (canCommunicateDirectlyWithTower(origin, tower)) {
      return {
        originDeviceId,
        targetGatewayId: origin.id,
        path: [origin.id],
        hopCount: 0,
        totalCost: origin.cellularState === 'STRONG' ? 1 : 4,
        estimatedLatencyMs: origin.cellularState === 'STRONG' ? 35 : 140 + Math.round(congestionFactor * 90),
        reachable: true,
        mode: routingMode,
        discoverySource: 'DIRECT_CELLULAR',
      };
    }

    return {
      originDeviceId,
      targetGatewayId: null,
      path: [],
      hopCount: 0,
      totalCost: Infinity,
      estimatedLatencyMs: 0,
      reachable: false,
      mode: routingMode,
      discoverySource: 'UNREACHABLE',
      reason: 'Conventional mode failed: origin device has no direct cellular tower connectivity.',
    };
  }

  // Cooperative mode: direct cellular OR multi-hop relay to reachable gateway
  if (routingMode === 'DIJKSTRA_WEIGHTED') {
    return findWeightedRouteDijkstra(originDeviceId, devices, links, tower, hopLimit, congestionFactor, {
      excludeDeviceIds,
      excludeLinkIds,
    });
  }

  return findShortestHopRouteBFS(originDeviceId, devices, links, tower, hopLimit, {
    excludeDeviceIds,
    excludeLinkIds,
  });
}
