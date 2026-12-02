import { useEffect, useMemo, useRef } from 'react';
import * as d3 from 'd3';
import { TransactionRecord, VirtualDevice } from '../types/coopmesh';

export type HeatmapScope = 'ALL_PATH' | 'ORIGIN_ONLY' | 'RELAY_HOTSPOTS';

export interface DensityPoint {
  x: number;
  y: number;
  weight: number;
}

export function computeTransactionDensityPoints(
  transactions: TransactionRecord[],
  devices: VirtualDevice[],
  scope: HeatmapScope
): { points: DensityPoint[]; totalSamples: number; hotspotDeviceName: string | null; hotspotHits: number } {
  const deviceMap = new Map<string, VirtualDevice>();
  for (const d of devices) {
    deviceMap.set(d.id, d);
  }

  const points: DensityPoint[] = [];
  const hitCounts = new Map<string, number>();

  const bumpHit = (devId: string) => {
    hitCounts.set(devId, (hitCounts.get(devId) ?? 0) + 1);
  };

  for (let i = 0; i < transactions.length; i++) {
    const txn = transactions[i];
    // Recency multiplier (newest transactions carry slightly higher thermal weight)
    const recencyBoost = i < 5 ? 1.25 : 1.0;

    if (scope === 'ALL_PATH' || scope === 'ORIGIN_ONLY') {
      const origin = deviceMap.get(txn.originDeviceId);
      if (origin) {
        points.push({ x: origin.x, y: origin.y, weight: 1.0 * recencyBoost });
        bumpHit(origin.id);
      }
    }

    if (scope === 'ALL_PATH' || scope === 'RELAY_HOTSPOTS') {
      const pathNodes = txn.routePath ?? [];
      for (let h = 0; h < pathNodes.length; h++) {
        const nodeId = pathNodes[h];
        // In RELAY_HOTSPOTS, skip origin (index 0) unless it is only 1 node
        if (scope === 'RELAY_HOTSPOTS' && h === 0 && pathNodes.length > 1) continue;
        // In ALL_PATH, origin was already added above
        if (scope === 'ALL_PATH' && h === 0) continue;

        const dev = deviceMap.get(nodeId);
        if (dev) {
          const weight = (scope === 'RELAY_HOTSPOTS' ? 1.0 : 0.65) * recencyBoost;
          points.push({ x: dev.x, y: dev.y, weight });
          bumpHit(dev.id);
        }
      }
    }
  }

  let hotspotDeviceName: string | null = null;
  let hotspotHits = 0;
  for (const [devId, count] of hitCounts.entries()) {
    if (count > hotspotHits) {
      hotspotHits = count;
      hotspotDeviceName = deviceMap.get(devId)?.displayName ?? devId;
    }
  }

  return { points, totalSamples: points.length, hotspotDeviceName, hotspotHits };
}

interface TransactionHeatmapOverlayProps {
  visible: boolean;
  transactions: TransactionRecord[];
  devices: VirtualDevice[];
  bandwidth: number;
  opacity: number;
  scope: HeatmapScope;
}

export function TransactionHeatmapOverlay({
  visible,
  transactions,
  devices,
  bandwidth,
  opacity,
  scope,
}: TransactionHeatmapOverlayProps) {
  const groupRef = useRef<SVGGElement | null>(null);

  const { points } = useMemo(
    () => computeTransactionDensityPoints(transactions, devices, scope),
    [transactions, devices, scope]
  );

  useEffect(() => {
    const groupEl = groupRef.current;
    if (!groupEl) return;

    const root = d3.select(groupEl);

    if (!visible || points.length === 0) {
      root.selectAll('path.heatmap-contour').remove();
      return;
    }

    const densityGenerator = d3
      .contourDensity<DensityPoint>()
      .x((d) => d.x)
      .y((d) => d.y)
      .weight((d) => d.weight)
      .size([1000, 640])
      .cellSize(8)
      .bandwidth(bandwidth)
      .thresholds(14);

    const contours = densityGenerator(points);
    const maxVal = d3.max(contours, (c) => c.value) || 0.001;

    const colorScale = d3
      .scaleSequential((t: number) =>
        d3.interpolateRgbBasis([
          'rgba(14, 165, 233, 0.14)',
          'rgba(16, 185, 129, 0.28)',
          'rgba(245, 158, 11, 0.56)',
          'rgba(244, 63, 94, 0.82)',
        ])(t)
      )
      .domain([0, maxVal]);

    const strokeScale = d3
      .scaleSequential((t: number) =>
        d3.interpolateRgbBasis([
          'rgba(34, 211, 238, 0.2)',
          'rgba(52, 211, 153, 0.35)',
          'rgba(251, 191, 36, 0.5)',
          'rgba(251, 113, 133, 0.72)',
        ])(t)
      )
      .domain([0, maxVal]);

    const geoPath = d3.geoPath();

    root
      .selectAll<SVGPathElement, d3.ContourMultiPolygon>('path.heatmap-contour')
      .data(contours)
      .join(
        (enter) =>
          enter
            .append('path')
            .attr('class', 'heatmap-contour')
            .attr('d', (d) => geoPath(d) ?? '')
            .attr('fill', (d) => colorScale(d.value))
            .attr('stroke', (d) => strokeScale(d.value))
            .attr('stroke-width', 0.8)
            .attr('stroke-linejoin', 'round')
            .style('opacity', 0)
            .call((sel) => sel.transition().duration(320).style('opacity', 1)),
        (update) =>
          update.call((sel) =>
            sel
              .transition()
              .duration(320)
              .attr('d', (d) => geoPath(d) ?? '')
              .attr('fill', (d) => colorScale(d.value))
              .attr('stroke', (d) => strokeScale(d.value))
          ),
        (exit) => exit.transition().duration(200).style('opacity', 0).remove()
      );
  }, [visible, points, bandwidth]);

  if (!visible) return null;

  return (
    <g
      ref={groupRef}
      style={{ opacity, pointerEvents: 'none' }}
      filter="url(#coopHeatmapBlur)"
      aria-label="Real-time D3 transaction density heatmap overlay"
    />
  );
}
