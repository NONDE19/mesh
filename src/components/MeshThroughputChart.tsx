import { useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import { Activity, ChevronDown, ChevronUp, RotateCcw } from 'lucide-react';
import { TransactionRecord, WirelessLink } from '../types/coopmesh';

export type ThroughputMetricView = 'KBPS' | 'PACKETS';

export interface ThroughputSample {
  seq: number;
  tickCount: number;
  timestampMs: number;
  timeLabel: string;
  actualKbps: number;
  capacityKbps: number;
  hopPackets: number;
  txnsInWindow: number;
}

const WINDOW_MS = 12_000;
const KBITS_PER_HOP_PACKET = 12.8; // 1.6 KB simulated mobile-money frame + security/idempotency envelope
const MAX_SAMPLES = 40;

export function calculateAvailableMeshCapacityKbps(
  links: WirelessLink[],
  congestionFactor: number
): number {
  const activeLinks = links.filter((l) => l.available && !l.manualDisabled);
  if (activeLinks.length === 0) return 0;

  const totalKbps = activeLinks.reduce((sum, link) => {
    const qualityFactor = Math.max(0.1, link.linkQuality / 100);
    const congestionPenalty = Math.max(0.25, 1 - congestionFactor * 0.55);
    // Normalized single-link effective D2D payload headroom (~14–22 kbps per active hop link)
    return sum + link.deliveryProbability * qualityFactor * congestionPenalty * 20;
  }, 0);

  return Number(totalKbps.toFixed(1));
}

export function computeWindowThroughputMetrics(
  transactions: TransactionRecord[],
  links: WirelessLink[],
  congestionFactor: number,
  nowMs: number,
  liveSignalKbps = 0,
  livePacketsPerSec = 0
): { actualKbps: number; capacityKbps: number; hopPackets: number; txnsInWindow: number } {
  const windowStart = nowMs - WINDOW_MS;
  let hopPackets = 0;
  let txnsInWindow = 0;

  for (const txn of transactions) {
    const txnTs = Date.parse(txn.updatedAt || txn.createdAt);
    if (!Number.isFinite(txnTs) || txnTs < windowStart || txnTs > nowMs + 1000) {
      continue;
    }
    if (txn.status === 'NOT_SUBMITTED') {
      continue;
    }

    txnsInWindow += 1;
    if (txn.mode === 'COOPERATIVE') {
      const hops = Math.max(1, txn.hopCount);
      hopPackets += txn.status === 'CONFIRMED' ? hops * 2 : hops;
    } else if (txn.status === 'CONFIRMED') {
      // Direct cellular uplink bypasses D2D mesh relays (counted minimally as 1 access packet)
      hopPackets += 1;
    }
  }

  const windowSeconds = WINDOW_MS / 1000;
  const capacityKbps = calculateAvailableMeshCapacityKbps(links, congestionFactor);
  const txnKbps = (hopPackets * KBITS_PER_HOP_PACKET) / windowSeconds;
  // Blend active D2D/carrier signal stream load (bounded cleanly within capacity headroom)
  const carrierShareKbps =
    liveSignalKbps > 0 ? Math.min(capacityKbps * 0.45, liveSignalKbps * 0.08) : 0;
  const actualKbps = Number((txnKbps + carrierShareKbps).toFixed(1));
  const totalHopPackets = hopPackets + (livePacketsPerSec > 0 ? Math.round(livePacketsPerSec * 2) : 0);

  return { actualKbps, capacityKbps, hopPackets: totalHopPackets, txnsInWindow };
}

function formatClockLabel(ms: number, tickCount: number): string {
  const d = new Date(ms);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return tickCount > 0 ? `T${tickCount} · ${hh}:${mm}:${ss}` : `${hh}:${mm}:${ss}`;
}

interface MeshThroughputChartProps {
  transactions: TransactionRecord[];
  links: WirelessLink[];
  tickCount: number;
  running: boolean;
  congestionFactor: number;
  simulationSpeed?: number;
  liveSignalKbps?: number;
  livePacketsPerSec?: number;
  showSignalTransfers?: boolean;
}

export function MeshThroughputChart({
  transactions,
  links,
  tickCount,
  running,
  congestionFactor,
  simulationSpeed = 1,
  liveSignalKbps = 0,
  livePacketsPerSec = 0,
  showSignalTransfers = true,
}: MeshThroughputChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const seqRef = useRef(0);

  const [chartWidth, setChartWidth] = useState(720);
  const [metricView, setMetricView] = useState<ThroughputMetricView>('KBPS');
  const [historyExpanded, setHistoryExpanded] = useState(false);
  const [samples, setSamples] = useState<ThroughputSample[]>(() => {
    const now = Date.now();
    const initial = computeWindowThroughputMetrics(
      transactions,
      links,
      congestionFactor,
      now,
      showSignalTransfers ? liveSignalKbps : 0,
      showSignalTransfers ? livePacketsPerSec : 0
    );
    seqRef.current = 1;
    return [
      {
        seq: 1,
        tickCount,
        timestampMs: now,
        timeLabel: formatClockLabel(now, tickCount),
        ...initial,
      },
    ];
  });
  const [hoveredSample, setHoveredSample] = useState<ThroughputSample | null>(null);

  // Track container width cleanly via ResizeObserver
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateWidth = () => {
      const nextWidth = Math.max(320, Math.floor(el.clientWidth));
      setChartWidth(nextWidth);
    };
    updateWidth();
    const observer = new ResizeObserver(updateWidth);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Append a real-time sample whenever tickCount, transactions, links, or congestion changes
  const activeLinkCount = useMemo(
    () => links.filter((l) => l.available && !l.manualDisabled).length,
    [links]
  );
  const latestTxnStamp = transactions[0]?.updatedAt ?? transactions[0]?.createdAt ?? 'none';

  useEffect(() => {
    const now = Date.now();
    const metrics = computeWindowThroughputMetrics(
      transactions,
      links,
      congestionFactor,
      now,
      showSignalTransfers ? liveSignalKbps : 0,
      showSignalTransfers ? livePacketsPerSec : 0
    );

    setSamples((prev) => {
      const last = prev[prev.length - 1];
      // Avoid duplicate zero-delta samples within 250ms unless tickCount or txn count changed
      if (
        last &&
        now - last.timestampMs < 250 &&
        last.tickCount === tickCount &&
        last.actualKbps === metrics.actualKbps &&
        last.capacityKbps === metrics.capacityKbps
      ) {
        return prev;
      }

      seqRef.current += 1;
      const next: ThroughputSample = {
        seq: seqRef.current,
        tickCount,
        timestampMs: now,
        timeLabel: formatClockLabel(now, tickCount),
        ...metrics,
      };
      return [...prev, next].slice(-MAX_SAMPLES);
    });
  }, [
    tickCount,
    transactions.length,
    latestTxnStamp,
    activeLinkCount,
    congestionFactor,
    transactions,
    links,
    showSignalTransfers,
    liveSignalKbps,
    livePacketsPerSec,
  ]);

  // Smoothly sample sliding-window decay while simulation is running or live signal streams are active
  const latestSample = samples[samples.length - 1];
  const hasActiveWindowTraffic = Boolean(latestSample && latestSample.actualKbps > 0);

  useEffect(() => {
    if (!running && !hasActiveWindowTraffic && !(showSignalTransfers && liveSignalKbps > 0)) return;
    const sampleIntervalMs = Math.max(450, Math.round(1400 / Math.max(0.25, simulationSpeed)));
    const interval = setInterval(() => {
      const now = Date.now();
      const metrics = computeWindowThroughputMetrics(
        transactions,
        links,
        congestionFactor,
        now,
        showSignalTransfers ? liveSignalKbps : 0,
        showSignalTransfers ? livePacketsPerSec : 0
      );
      setSamples((prev) => {
        seqRef.current += 1;
        const next: ThroughputSample = {
          seq: seqRef.current,
          tickCount,
          timestampMs: now,
          timeLabel: formatClockLabel(now, tickCount),
          ...metrics,
        };
        return [...prev, next].slice(-MAX_SAMPLES);
      });
    }, sampleIntervalMs);
    return () => clearInterval(interval);
  }, [
    running,
    hasActiveWindowTraffic,
    transactions,
    links,
    congestionFactor,
    tickCount,
    simulationSpeed,
    showSignalTransfers,
    liveSignalKbps,
    livePacketsPerSec,
  ]);

  // Render D3 line chart
  useEffect(() => {
    const svgEl = svgRef.current;
    if (!svgEl || samples.length === 0) return;

    const height = 216;
    const margin = { top: 14, right: 18, bottom: 28, left: 46 };
    const innerWidth = Math.max(120, chartWidth - margin.left - margin.right);
    const innerHeight = height - margin.top - margin.bottom;

    const svg = d3.select(svgEl);
    svg.selectAll('*').remove();

    const defs = svg.append('defs');
    const areaGradient = defs
      .append('linearGradient')
      .attr('id', 'coopThroughputAreaGrad')
      .attr('x1', '0%')
      .attr('y1', '0%')
      .attr('x2', '0%')
      .attr('y2', '100%');
    areaGradient.append('stop').attr('offset', '0%').attr('stop-color', '#06b6d4').attr('stop-opacity', 0.3);
    areaGradient.append('stop').attr('offset', '100%').attr('stop-color', '#06b6d4').attr('stop-opacity', 0.02);

    const g = svg.append('g').attr('transform', `translate(${margin.left},${margin.top})`);

    const plotData: ThroughputSample[] =
      samples.length === 1
        ? [{ ...samples[0], seq: samples[0].seq - 1 }, samples[0]]
        : samples;

    const xScale = d3
      .scaleLinear()
      .domain([plotData[0].seq, plotData[plotData.length - 1].seq])
      .range([0, innerWidth]);

    const yMax =
      metricView === 'KBPS'
        ? Math.max(
            20,
            d3.max(plotData, (d) => Math.max(d.actualKbps, d.capacityKbps)) ?? 20
          ) * 1.15
        : Math.max(6, (d3.max(plotData, (d) => Math.max(d.hopPackets, d.txnsInWindow)) ?? 4) * 1.25);

    const yScale = d3.scaleLinear().domain([0, yMax]).nice().range([innerHeight, 0]);

    // Horizontal gridlines
    const yTicks = yScale.ticks(4);
    g.append('g')
      .selectAll('line.grid-line')
      .data(yTicks)
      .join('line')
      .attr('class', 'grid-line')
      .attr('x1', 0)
      .attr('x2', innerWidth)
      .attr('y1', (d) => yScale(d))
      .attr('y2', (d) => yScale(d))
      .attr('stroke', 'rgba(148, 163, 184, 0.16)')
      .attr('stroke-dasharray', '3 3');

    // X & Y Axes
    const xTickValues =
      plotData.length <= 5
        ? plotData.map((d) => d.seq)
        : d3.ticks(plotData[0].seq, plotData[plotData.length - 1].seq, 5).map(Math.round);

    const xAxis = d3
      .axisBottom<number>(xScale)
      .tickValues(xTickValues)
      .tickFormat((seqVal) => {
        const match = plotData.find((d) => d.seq === Math.round(seqVal));
        if (!match) return '';
        const parts = match.timeLabel.split(' · ');
        return parts[parts.length - 1];
      })
      .tickSizeOuter(0);

    const xAxisGroup = g
      .append('g')
      .attr('transform', `translate(0,${innerHeight})`)
      .call(xAxis);
    xAxisGroup.select('.domain').attr('stroke', 'rgba(148, 163, 184, 0.28)');
    xAxisGroup.selectAll('.tick line').attr('stroke', 'rgba(148, 163, 184, 0.28)');
    xAxisGroup
      .selectAll('text')
      .attr('fill', '#94a3b8')
      .attr('font-size', '10px')
      .attr('font-family', 'JetBrains Mono, monospace');

    const yAxis = d3
      .axisLeft<number>(yScale)
      .ticks(4)
      .tickFormat((d) => (metricView === 'KBPS' ? `${d}` : `${d}`))
      .tickSizeOuter(0);

    const yAxisGroup = g.append('g').call(yAxis);
    yAxisGroup.select('.domain').attr('stroke', 'rgba(148, 163, 184, 0.28)');
    yAxisGroup.selectAll('.tick line').attr('stroke', 'rgba(148, 163, 184, 0.28)');
    yAxisGroup
      .selectAll('text')
      .attr('fill', '#94a3b8')
      .attr('font-size', '10px')
      .attr('font-family', 'JetBrains Mono, monospace');

    if (metricView === 'KBPS') {
      // Available Mesh Capacity dashed reference line
      const capacityLine = d3
        .line<ThroughputSample>()
        .x((d) => xScale(d.seq))
        .y((d) => yScale(d.capacityKbps))
        .curve(d3.curveMonotoneX);

      g.append('path')
        .datum(plotData)
        .attr('fill', 'none')
        .attr('stroke', '#10b981')
        .attr('stroke-width', 1.75)
        .attr('stroke-dasharray', '5 4')
        .attr('d', capacityLine);

      // Actual Mesh Throughput area + line
      const throughputArea = d3
        .area<ThroughputSample>()
        .x((d) => xScale(d.seq))
        .y0(innerHeight)
        .y1((d) => yScale(d.actualKbps))
        .curve(d3.curveMonotoneX);

      g.append('path')
        .datum(plotData)
        .attr('fill', 'url(#coopThroughputAreaGrad)')
        .attr('d', throughputArea);

      const throughputLine = d3
        .line<ThroughputSample>()
        .x((d) => xScale(d.seq))
        .y((d) => yScale(d.actualKbps))
        .curve(d3.curveMonotoneX);

      g.append('path')
        .datum(plotData)
        .attr('fill', 'none')
        .attr('stroke', '#06b6d4')
        .attr('stroke-width', 2.5)
        .attr('d', throughputLine);

      if (showSignalTransfers) {
        g.append('path')
          .datum(plotData)
          .attr('fill', 'none')
          .attr('stroke', '#67e8f9')
          .attr('stroke-width', 2.2)
          .attr('stroke-dasharray', '6 10')
          .attr('class', 'animate-route-flow')
          .style('--route-flow-duration', `${Math.max(0.45, 1.4 / Math.max(0.25, simulationSpeed)).toFixed(2)}s`)
          .attr('d', throughputLine);
      }

      // Data points on throughput line
      g.selectAll('circle.throughput-dot')
        .data(plotData)
        .join('circle')
        .attr('class', 'throughput-dot')
        .attr('cx', (d) => xScale(d.seq))
        .attr('cy', (d) => yScale(d.actualKbps))
        .attr('r', (d) => (d.actualKbps > 0 ? 3.2 : 2))
        .attr('fill', '#06b6d4')
        .attr('stroke', '#0f172a')
        .attr('stroke-width', 1);

      const lastPt = plotData[plotData.length - 1];
      if (lastPt && (running || lastPt.actualKbps > 0)) {
        g.append('circle')
          .attr('cx', xScale(lastPt.seq))
          .attr('cy', yScale(lastPt.actualKbps))
          .attr('r', 7)
          .attr('fill', 'none')
          .attr('stroke', '#22d3ee')
          .attr('stroke-width', 1.5)
          .attr('class', 'animate-node-halo');
      }
    } else {
      // Hop-Packets area + line and Txns in window line
      const packetArea = d3
        .area<ThroughputSample>()
        .x((d) => xScale(d.seq))
        .y0(innerHeight)
        .y1((d) => yScale(d.hopPackets))
        .curve(d3.curveMonotoneX);

      g.append('path')
        .datum(plotData)
        .attr('fill', 'url(#coopThroughputAreaGrad)')
        .attr('d', packetArea);

      const packetLine = d3
        .line<ThroughputSample>()
        .x((d) => xScale(d.seq))
        .y((d) => yScale(d.hopPackets))
        .curve(d3.curveMonotoneX);

      g.append('path')
        .datum(plotData)
        .attr('fill', 'none')
        .attr('stroke', '#06b6d4')
        .attr('stroke-width', 2.5)
        .attr('d', packetLine);

      if (showSignalTransfers) {
        g.append('path')
          .datum(plotData)
          .attr('fill', 'none')
          .attr('stroke', '#67e8f9')
          .attr('stroke-width', 2.2)
          .attr('stroke-dasharray', '6 10')
          .attr('class', 'animate-route-flow')
          .style('--route-flow-duration', `${Math.max(0.45, 1.4 / Math.max(0.25, simulationSpeed)).toFixed(2)}s`)
          .attr('d', packetLine);
      }

      const txnLine = d3
        .line<ThroughputSample>()
        .x((d) => xScale(d.seq))
        .y((d) => yScale(d.txnsInWindow))
        .curve(d3.curveMonotoneX);

      g.append('path')
        .datum(plotData)
        .attr('fill', 'none')
        .attr('stroke', '#f59e0b')
        .attr('stroke-width', 1.8)
        .attr('stroke-dasharray', '4 3')
        .attr('d', txnLine);

      g.selectAll('circle.packet-dot')
        .data(plotData)
        .join('circle')
        .attr('class', 'packet-dot')
        .attr('cx', (d) => xScale(d.seq))
        .attr('cy', (d) => yScale(d.hopPackets))
        .attr('r', (d) => (d.hopPackets > 0 ? 3.2 : 2))
        .attr('fill', '#06b6d4')
        .attr('stroke', '#0f172a')
        .attr('stroke-width', 1);

      const lastPt = plotData[plotData.length - 1];
      if (lastPt && (running || lastPt.hopPackets > 0)) {
        g.append('circle')
          .attr('cx', xScale(lastPt.seq))
          .attr('cy', yScale(lastPt.hopPackets))
          .attr('r', 7)
          .attr('fill', 'none')
          .attr('stroke', '#22d3ee')
          .attr('stroke-width', 1.5)
          .attr('class', 'animate-node-halo');
      }
    }

    // Hover crosshair & bisector interaction
    const crosshair = g
      .append('line')
      .attr('y1', 0)
      .attr('y2', innerHeight)
      .attr('stroke', '#64748b')
      .attr('stroke-width', 1)
      .attr('stroke-dasharray', '3 3')
      .style('opacity', 0);

    const focusDot = g
      .append('circle')
      .attr('r', 5)
      .attr('fill', '#22d3ee')
      .attr('stroke', '#ffffff')
      .attr('stroke-width', 1.5)
      .style('opacity', 0);

    const bisectSeq = d3.bisector<ThroughputSample, number>((d) => d.seq).center;

    g.append('rect')
      .attr('width', innerWidth)
      .attr('height', innerHeight)
      .attr('fill', 'transparent')
      .style('cursor', 'crosshair')
      .on('mousemove', function (event: MouseEvent) {
        const [mx] = d3.pointer(event, this);
        const hoveredSeq = xScale.invert(mx);
        const idx = bisectSeq(plotData, hoveredSeq);
        const datum = plotData[Math.max(0, Math.min(plotData.length - 1, idx))];
        if (!datum) return;

        const cx = xScale(datum.seq);
        const cy = yScale(metricView === 'KBPS' ? datum.actualKbps : datum.hopPackets);
        crosshair.attr('x1', cx).attr('x2', cx).style('opacity', 1);
        focusDot.attr('cx', cx).attr('cy', cy).style('opacity', 1);
        setHoveredSample(datum);
      })
      .on('mouseleave', () => {
        crosshair.style('opacity', 0);
        focusDot.style('opacity', 0);
        setHoveredSample(null);
      });
  }, [samples, chartWidth, metricView, showSignalTransfers, simulationSpeed]);

  const peakKbps = useMemo(
    () => samples.reduce((max, s) => Math.max(max, s.actualKbps), 0),
    [samples]
  );

  const handleResetSeries = () => {
    const now = Date.now();
    const current = computeWindowThroughputMetrics(
      transactions,
      links,
      congestionFactor,
      now,
      showSignalTransfers ? liveSignalKbps : 0,
      showSignalTransfers ? livePacketsPerSec : 0
    );
    seqRef.current += 1;
    setSamples([
      {
        seq: seqRef.current,
        tickCount,
        timestampMs: now,
        timeLabel: formatClockLabel(now, tickCount),
        ...current,
      },
    ]);
  };

  const displaySample = hoveredSample ?? latestSample;

  return (
    <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-cyan-500 shrink-0" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Real-Time Mesh Network Throughput Over Time
            </h3>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mt-1 font-mono tabular-nums">
            <span>
              Current:{' '}
              <strong className="text-cyan-600 dark:text-cyan-400">
                {displaySample?.actualKbps ?? 0} kbps
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Peak: <strong className="text-slate-800 dark:text-slate-200">{peakKbps} kbps</strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Mesh Capacity:{' '}
              <strong className="text-emerald-600 dark:text-emerald-400">
                {displaySample?.capacityKbps ?? 0} kbps
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Window: <strong className="text-slate-800 dark:text-slate-200">{displaySample?.hopPackets ?? 0} hop-pkts</strong>
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setMetricView('KBPS')}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                metricView === 'KBPS'
                  ? 'bg-cyan-600 text-white'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Throughput (kbps)
            </button>
            <button
              type="button"
              onClick={() => setMetricView('PACKETS')}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                metricView === 'PACKETS'
                  ? 'bg-cyan-600 text-white'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Hop Packets
            </button>
          </div>

          <button
            type="button"
            onClick={handleResetSeries}
            title="Clear timeline history"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-3 h-3 shrink-0" />
            <span>Reset Chart</span>
          </button>
          <button
            type="button"
            onClick={() => setHistoryExpanded((expanded) => !expanded)}
            aria-expanded={historyExpanded}
            aria-controls="throughput-history-details"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            {historyExpanded ? <ChevronUp className="w-3 h-3 shrink-0" /> : <ChevronDown className="w-3 h-3 shrink-0" />}
            <span>{historyExpanded ? 'Hide history' : 'Show history'}</span>
          </button>
        </div>
      </div>

      <div id="throughput-history-details" hidden={!historyExpanded}>
      <div ref={containerRef} className="w-full relative">
        <svg
          ref={svgRef}
          width={chartWidth}
          height={216}
          className="w-full h-[216px] block overflow-visible"
          role="img"
          aria-label="D3 line chart visualizing total mesh network throughput over simulation time"
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
        <div className="flex flex-wrap items-center gap-4">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-4 h-0.5 bg-cyan-500 inline-block" aria-hidden="true" />
            <span>
              {metricView === 'KBPS' ? 'Delivered Mesh Throughput (kbps)' : 'D2D Hop-Packets (12s window)'}
            </span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span
              className={`w-4 h-0.5 inline-block border-t-2 border-dashed ${
                metricView === 'KBPS' ? 'border-emerald-500' : 'border-amber-500'
              }`}
              aria-hidden="true"
            />
            <span>
              {metricView === 'KBPS' ? 'Available D2D Link Capacity (kbps)' : 'Transactions in Window'}
            </span>
          </span>
        </div>
        <span className="font-mono tabular-nums">
          {hoveredSample
            ? `Inspecting ${hoveredSample.timeLabel} · ${hoveredSample.txnsInWindow} txns`
            : `${samples.length} samples · Tick ${tickCount}`}
        </span>
      </div>
      </div>
    </div>
  );
}
