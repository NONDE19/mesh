import { VirtualDevice, WirelessLink } from '../types/coopmesh';

export type TerrainObstructionKind = 'HILL' | 'VEGETATION';

export interface TerrainObstructionZone {
  id: string;
  name: string;
  kind: TerrainObstructionKind;
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  rotationDeg: number;
  attenuationFactor: number; // 0..0.45 reduction in effective wireless range
  latencyPenaltyMs: number;
  qualityPenalty: number;
  deliveryPenalty: number;
  densityLabel: string;
}

export interface LinkTerrainImpact {
  obstructed: boolean;
  crossedZones: Array<{
    id: string;
    name: string;
    kind: TerrainObstructionKind;
    overlapRatio: number;
  }>;
  rangeMultiplier: number;
  addedLatencyMs: number;
  qualityPenalty: number;
  deliveryPenalty: number;
  obstructionSummary: string;
}

export const DEFAULT_TERRAIN_ZONES: TerrainObstructionZone[] = [
  {
    id: 'TERRAIN-HILL-WEST',
    name: 'Kalulu Ridge',
    kind: 'HILL',
    cx: 255,
    cy: 335,
    rx: 74,
    ry: 54,
    rotationDeg: -14,
    attenuationFactor: 0.34,
    latencyPenaltyMs: 28,
    qualityPenalty: 22,
    deliveryPenalty: 0.08,
    densityLabel: '142m Granite Ridge',
  },
  {
    id: 'TERRAIN-HILL-NORTH',
    name: 'Chongwe Escarpment',
    kind: 'HILL',
    cx: 430,
    cy: 132,
    rx: 88,
    ry: 44,
    rotationDeg: 8,
    attenuationFactor: 0.38,
    latencyPenaltyMs: 32,
    qualityPenalty: 25,
    deliveryPenalty: 0.09,
    densityLabel: '165m Escarpment',
  },
  {
    id: 'TERRAIN-VEG-CENTRAL',
    name: 'Miombo Woodland',
    kind: 'VEGETATION',
    cx: 418,
    cy: 338,
    rx: 78,
    ry: 66,
    rotationDeg: 12,
    attenuationFactor: 0.24,
    latencyPenaltyMs: 18,
    qualityPenalty: 15,
    deliveryPenalty: 0.05,
    densityLabel: '78% Canopy Density',
  },
  {
    id: 'TERRAIN-VEG-SOUTH',
    name: 'Kafue Thicket',
    kind: 'VEGETATION',
    cx: 265,
    cy: 486,
    rx: 92,
    ry: 48,
    rotationDeg: -8,
    attenuationFactor: 0.20,
    latencyPenaltyMs: 15,
    qualityPenalty: 12,
    deliveryPenalty: 0.04,
    densityLabel: '65% Riverine Bush',
  },
];

function isPointInsideRotatedEllipse(
  px: number,
  py: number,
  zone: TerrainObstructionZone
): boolean {
  const rad = (-zone.rotationDeg * Math.PI) / 180;
  const dx = px - zone.cx;
  const dy = py - zone.cy;
  const localX = dx * Math.cos(rad) - dy * Math.sin(rad);
  const localY = dx * Math.sin(rad) + dy * Math.cos(rad);
  const norm = (localX * localX) / (zone.rx * zone.rx) + (localY * localY) / (zone.ry * zone.ry);
  return norm <= 1;
}

export function evaluateLinkTerrainImpact(
  p1: { x: number; y: number },
  p2: { x: number; y: number },
  zones: TerrainObstructionZone[] = DEFAULT_TERRAIN_ZONES,
  enabled = true
): LinkTerrainImpact {
  if (!enabled || zones.length === 0) {
    return {
      obstructed: false,
      crossedZones: [],
      rangeMultiplier: 1,
      addedLatencyMs: 0,
      qualityPenalty: 0,
      deliveryPenalty: 0,
      obstructionSummary: '',
    };
  }

  const samples = 24;
  const crossedZones: LinkTerrainImpact['crossedZones'] = [];
  let totalRangeLoss = 0;
  let addedLatencyMs = 0;
  let qualityPenalty = 0;
  let deliveryPenalty = 0;

  for (const zone of zones) {
    let hits = 0;
    for (let i = 0; i <= samples; i++) {
      const t = i / samples;
      const sx = p1.x + (p2.x - p1.x) * t;
      const sy = p1.y + (p2.y - p1.y) * t;
      if (isPointInsideRotatedEllipse(sx, sy, zone)) {
        hits += 1;
      }
    }

    if (hits > 0) {
      const overlapRatio = Math.min(1, hits / (samples + 1));
      const scale = 0.45 + 0.55 * overlapRatio;
      crossedZones.push({
        id: zone.id,
        name: zone.name,
        kind: zone.kind,
        overlapRatio: Number(overlapRatio.toFixed(2)),
      });
      totalRangeLoss += zone.attenuationFactor * scale;
      addedLatencyMs += zone.latencyPenaltyMs * scale;
      qualityPenalty += zone.qualityPenalty * scale;
      deliveryPenalty += zone.deliveryPenalty * scale;
    }
  }

  if (crossedZones.length === 0) {
    return {
      obstructed: false,
      crossedZones: [],
      rangeMultiplier: 1,
      addedLatencyMs: 0,
      qualityPenalty: 0,
      deliveryPenalty: 0,
      obstructionSummary: '',
    };
  }

  const rangeMultiplier = Number(Math.max(0.55, 1 - Math.min(0.45, totalRangeLoss)).toFixed(3));
  return {
    obstructed: true,
    crossedZones,
    rangeMultiplier,
    addedLatencyMs: Math.round(addedLatencyMs * 10) / 10,
    qualityPenalty: Math.round(qualityPenalty),
    deliveryPenalty: Number(Math.min(0.22, deliveryPenalty).toFixed(3)),
    obstructionSummary: crossedZones.map((z) => z.name).join(' + '),
  };
}

export function summarizeTerrainLinks(
  devices: VirtualDevice[],
  links: WirelessLink[],
  enabled: boolean
): {
  obstructedActiveLinks: number;
  avgPenaltyMs: number;
  maxRangeReductionPct: number;
} {
  if (!enabled) {
    return { obstructedActiveLinks: 0, avgPenaltyMs: 0, maxRangeReductionPct: 0 };
  }

  const deviceMap = new Map(devices.map((d) => [d.id, d]));
  let obstructedActiveLinks = 0;
  let penaltySum = 0;
  let maxRangeReductionPct = 0;

  for (const l of links) {
    if (!l.available || l.manualDisabled) continue;
    const src = deviceMap.get(l.sourceId);
    const dst = deviceMap.get(l.destinationId);
    if (!src || !dst) continue;
    const impact = evaluateLinkTerrainImpact(src, dst, DEFAULT_TERRAIN_ZONES, true);
    if (impact.obstructed) {
      obstructedActiveLinks += 1;
      penaltySum += impact.addedLatencyMs;
      const reductionPct = Math.round((1 - impact.rangeMultiplier) * 100);
      if (reductionPct > maxRangeReductionPct) {
        maxRangeReductionPct = reductionPct;
      }
    }
  }

  return {
    obstructedActiveLinks,
    avgPenaltyMs: obstructedActiveLinks > 0 ? Math.round((penaltySum / obstructedActiveLinks) * 10) / 10 : 0,
    maxRangeReductionPct,
  };
}
