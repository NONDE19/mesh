import { useEffect, useMemo, useRef, useState } from 'react';
import * as d3 from 'd3';
import { ChevronDown, ChevronUp, GitFork, Radio, RotateCcw, Wifi, WifiOff } from 'lucide-react';
import {
  MessageForwardingStep,
  RouteCalculationResult,
  VirtualDevice,
  WirelessLink,
} from '../types/coopmesh';
import { easeInOutCubic } from '../utils/simulationAnimation';
import { classifyBatteryHealth, getBatteryColor, getNodeBattery } from '../utils/batterySimulation';
import { SignalTransferFrame } from '../utils/signalTransfers';

export type LinkGraphFilter = 'ALL_ACTIVE' | 'AGENT_LINKS' | 'INCLUDE_FAILED';
export type LinkLabelMode = 'BOTH' | 'LATENCY' | 'SIGNAL';

interface GraphNode extends d3.SimulationNodeDatum {
  id: string;
  device: VirtualDevice;
}

interface GraphLink extends d3.SimulationLinkDatum<GraphNode> {
  id: string;
  link: WirelessLink;
  isRouteEdge: boolean;
}

export function estimateSignalDbm(linkQuality: number): number {
  const clamped = Math.max(0, Math.min(100, linkQuality));
  return Math.round(-96 + clamped * 0.48); // 0% -> -96 dBm, 100% -> -48 dBm
}

export function classifyLatencyRating(latencyMs: number): 'Low' | 'Moderate' | 'Elevated' {
  if (latencyMs <= 35) return 'Low';
  if (latencyMs <= 70) return 'Moderate';
  return 'Elevated';
}

export function filterMeshLinksForGraph(
  links: WirelessLink[],
  devices: VirtualDevice[],
  filter: LinkGraphFilter
): WirelessLink[] {
  const agentIds = new Set(devices.filter((d) => d.role === 'AGENT').map((d) => d.id));

  if (filter === 'INCLUDE_FAILED') {
    return links;
  }

  const activeLinks = links.filter((l) => l.available && !l.manualDisabled);
  if (filter === 'ALL_ACTIVE') {
    return activeLinks;
  }

  // AGENT_LINKS: direct links touching any Agent node or 1-hop relay links connected to an Agent's neighbor
  const agentNeighborIds = new Set<string>(agentIds);
  for (const l of activeLinks) {
    if (agentIds.has(l.sourceId)) agentNeighborIds.add(l.destinationId);
    if (agentIds.has(l.destinationId)) agentNeighborIds.add(l.sourceId);
  }
  return activeLinks.filter(
    (l) => agentNeighborIds.has(l.sourceId) || agentNeighborIds.has(l.destinationId)
  );
}

export function computeLinkTelemetrySummary(links: WirelessLink[]): {
  activeCount: number;
  failedCount: number;
  avgLatencyMs: number;
  avgSignalPct: number;
} {
  const active = links.filter((l) => l.available && !l.manualDisabled);
  const failedCount = links.length - active.length;
  if (active.length === 0) {
    return { activeCount: 0, failedCount, avgLatencyMs: 0, avgSignalPct: 0 };
  }
  const avgLatencyMs = Math.round(active.reduce((s, l) => s + l.latencyMs, 0) / active.length);
  const avgSignalPct = Math.round(active.reduce((s, l) => s + l.linkQuality, 0) / active.length);
  return { activeCount: active.length, failedCount, avgLatencyMs, avgSignalPct };
}

interface MeshLinkGraphPanelProps {
  devices: VirtualDevice[];
  links: WirelessLink[];
  selectedDeviceId: string | null;
  highlightedRoute: RouteCalculationResult | null;
  activeStep?: MessageForwardingStep | null;
  stepProgress?: number;
  simulationSpeed?: number;
  signalFrames?: SignalTransferFrame[];
  showSignalTransfers?: boolean;
  canControlLinks: boolean;
  onSelectDevice: (deviceId: string) => void;
  onToggleLink: (linkId: string, manualDisabled: boolean) => Promise<void>;
}

function resolveNodeId(ref: string | number | GraphNode): string {
  if (typeof ref === 'string') return ref;
  if (typeof ref === 'number') return String(ref);
  return ref.id;
}

export function MeshLinkGraphPanel({
  devices,
  links,
  selectedDeviceId,
  highlightedRoute,
  activeStep = null,
  stepProgress = 0,
  simulationSpeed = 1,
  signalFrames = [],
  showSignalTransfers = true,
  canControlLinks,
  onSelectDevice,
  onToggleLink,
}: MeshLinkGraphPanelProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const simulationRef = useRef<d3.Simulation<GraphNode, GraphLink> | null>(null);
  const nodesMapRef = useRef<Map<string, GraphNode>>(new Map());
  const packetLayerRef = useRef<SVGGElement | null>(null);
  const linkLinesSelRef = useRef<d3.Selection<SVGLineElement, GraphLink, SVGGElement, unknown> | null>(null);
  const linkPulseSelRef = useRef<d3.Selection<SVGLineElement, GraphLink, SVGGElement, unknown> | null>(null);
  const edgeLabelsSelRef = useRef<d3.Selection<SVGGElement, GraphLink, SVGGElement, unknown> | null>(null);
  const nodeGroupsSelRef = useRef<d3.Selection<SVGGElement, GraphNode, SVGGElement, unknown> | null>(null);
  const pinnedPositionsRef = useRef<Map<string, { fx: number | null; fy: number | null }>>(new Map());
  const settledPositionsRef = useRef<Map<string, { x: number; y: number }>>(new Map());
  const hoverClearTimerRef = useRef<number | null>(null);
  const onSelectDeviceRef = useRef(onSelectDevice);
  onSelectDeviceRef.current = onSelectDevice;

  const [graphWidth, setGraphWidth] = useState(760);
  const [filterMode, setFilterMode] = useState<LinkGraphFilter>('ALL_ACTIVE');
  const [labelMode, setLabelMode] = useState<LinkLabelMode>('BOTH');
  const [selectedLinkId, setSelectedLinkId] = useState<string | null>(null);
  const [hoveredLinkId, setHoveredLinkId] = useState<string | null>(null);
  const [layoutVersion, setLayoutVersion] = useState(0);
  const [linkBusy, setLinkBusy] = useState(false);
  const [detailsExpanded, setDetailsExpanded] = useState(false);

  const graphHeight = 320;

  // Measure responsive container width
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => setGraphWidth(Math.max(360, Math.floor(el.clientWidth)));
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Cleanup any pending hover clear timer on unmount
  useEffect(() => {
    return () => {
      if (hoverClearTimerRef.current !== null) {
        window.clearTimeout(hoverClearTimerRef.current);
      }
    };
  }, []);

  const visibleLinks = useMemo(
    () => filterMeshLinksForGraph(links, devices, filterMode),
    [links, devices, filterMode]
  );

  const summary = useMemo(() => computeLinkTelemetrySummary(links), [links]);

  const routeEdgeSet = useMemo(() => {
    const set = new Set<string>();
    if (highlightedRoute?.reachable && highlightedRoute.path.length > 1) {
      for (let i = 0; i < highlightedRoute.path.length - 1; i++) {
        const a = highlightedRoute.path[i];
        const b = highlightedRoute.path[i + 1];
        set.add(`${a}::${b}`);
        set.add(`${b}::${a}`);
      }
    }
    return set;
  }, [highlightedRoute]);

  // Structural signature so hover/selection/metric ticks NEVER restart force physics
  const topologyStructureKey = useMemo(() => {
    const devSig = devices
      .map((d) => `${d.id}:${d.isActive ? 1 : 0}:${d.role}`)
      .join('|');
    const linkSig = visibleLinks
      .map((l) => `${l.id}:${l.available ? 1 : 0}:${l.manualDisabled ? 1 : 0}`)
      .join('|');
    return `${devSig}__${linkSig}`;
  }, [devices, visibleLinks]);

  const latestDevicesRef = useRef(devices);
  latestDevicesRef.current = devices;
  const latestVisibleLinksRef = useRef(visibleLinks);
  latestVisibleLinksRef.current = visibleLinks;

  // Keep selected link synced if links update
  const activeInspectLink = useMemo(() => {
    const targetId = hoveredLinkId ?? selectedLinkId;
    if (targetId) {
      const found = links.find((l) => l.id === targetId);
      if (found) return found;
    }
    if (selectedDeviceId) {
      const adjacent = visibleLinks.find(
        (l) => l.sourceId === selectedDeviceId || l.destinationId === selectedDeviceId
      );
      if (adjacent) return adjacent;
    }
    return visibleLinks[0] ?? null;
  }, [hoveredLinkId, selectedLinkId, links, selectedDeviceId, visibleLinks]);

  const deviceNameMap = useMemo(() => {
    const map = new Map<string, VirtualDevice>();
    for (const d of devices) map.set(d.id, d);
    return map;
  }, [devices]);

  const setHoveredLinkDebounced = (linkId: string | null) => {
    if (hoverClearTimerRef.current !== null) {
      window.clearTimeout(hoverClearTimerRef.current);
      hoverClearTimerRef.current = null;
    }
    if (linkId !== null) {
      setHoveredLinkId(linkId);
      return;
    }
    // Short 24ms grace avoids micro-flicker when pointer moves between edge hit-line and edge label badge
    hoverClearTimerRef.current = window.setTimeout(() => {
      setHoveredLinkId(null);
      hoverClearTimerRef.current = null;
    }, 24);
  };

  // Effect 1: Build D3 Force Simulation ONLY when graph structure, width, or explicit Re-layout changes
  useEffect(() => {
    const svgEl = svgRef.current;
    const currentDevices = latestDevicesRef.current;
    const currentLinks = latestVisibleLinksRef.current;
    if (!svgEl || currentDevices.length === 0) return;

    const svg = d3.select(svgEl);
    svg.selectAll('*').remove();

    const defs = svg.append('defs');
    const glow = defs
      .append('filter')
      .attr('id', 'coopLinkGraphGlow')
      .attr('x', '-40%')
      .attr('y', '-40%')
      .attr('width', '180%')
      .attr('height', '180%');
    glow.append('feGaussianBlur').attr('stdDeviation', '2.5').attr('result', 'blur');
    const merge = glow.append('feMerge');
    merge.append('feMergeNode').attr('in', 'blur');
    merge.append('feMergeNode').attr('in', 'SourceGraphic');

    // Preserve already-settled positions when switching filters so layout doesn't jump unnecessarily
    const nodes: GraphNode[] = currentDevices.map((d) => {
      const pinned = pinnedPositionsRef.current.get(d.id);
      const settled = settledPositionsRef.current.get(d.id);
      const scaledX = Math.max(48, Math.min(graphWidth - 48, (d.x / 840) * (graphWidth - 96) + 48));
      const scaledY = Math.max(44, Math.min(graphHeight - 44, (d.y / 640) * (graphHeight - 88) + 44));
      return {
        id: d.id,
        device: d,
        x: pinned?.fx ?? settled?.x ?? scaledX,
        y: pinned?.fy ?? settled?.y ?? scaledY,
        fx: pinned?.fx ?? null,
        fy: pinned?.fy ?? null,
      };
    });

    const nodeById = new Map(nodes.map((n) => [n.id, n]));
    nodesMapRef.current = nodeById;

    const simLinks: GraphLink[] = currentLinks
      .filter((l) => nodeById.has(l.sourceId) && nodeById.has(l.destinationId))
      .map((l) => ({
        id: l.id,
        source: l.sourceId,
        target: l.destinationId,
        link: l,
        isRouteEdge: false,
      }));

    const linkGroup = svg.append('g').attr('class', 'mesh-graph-links');
    const labelGroup = svg.append('g').attr('class', 'mesh-graph-labels');
    const packetLayer = svg
      .append('g')
      .attr('class', 'mesh-graph-packet')
      .style('pointer-events', 'none');
    packetLayerRef.current = packetLayer.node();
    const nodeGroup = svg.append('g').attr('class', 'mesh-graph-nodes');

    const linkLines = linkGroup
      .selectAll<SVGLineElement, GraphLink>('line.mesh-edge')
      .data(simLinks, (d) => d.id)
      .join('line')
      .attr('class', 'mesh-edge')
      .style('transition', 'stroke-opacity 140ms ease, stroke-width 140ms ease')
      .style('pointer-events', 'none');
    linkLinesSelRef.current = linkLines;

    const linkPulseLines = linkGroup
      .selectAll<SVGLineElement, GraphLink>('line.mesh-edge-pulse')
      .data(simLinks, (d) => d.id)
      .join('line')
      .attr('class', 'mesh-edge-pulse')
      .style('pointer-events', 'none');
    linkPulseSelRef.current = linkPulseLines;

    const linkHitTargets = linkGroup
      .selectAll<SVGLineElement, GraphLink>('line.mesh-edge-hit')
      .data(simLinks, (d) => d.id)
      .join('line')
      .attr('class', 'mesh-edge-hit')
      .attr('stroke', 'transparent')
      .attr('stroke-width', 16)
      .style('cursor', 'pointer')
      .on('mouseenter', (_event, d) => setHoveredLinkDebounced(d.id))
      .on('mouseleave', () => setHoveredLinkDebounced(null))
      .on('click', (_event, d) => {
        setSelectedLinkId(d.id);
      });

    const edgeLabels = labelGroup
      .selectAll<SVGGElement, GraphLink>('g.edge-metric-label')
      .data(simLinks, (d) => d.id)
      .join('g')
      .attr('class', 'edge-metric-label')
      .style('cursor', 'pointer')
      .style('transition', 'opacity 140ms ease')
      .on('mouseenter', (_event, d) => setHoveredLinkDebounced(d.id))
      .on('mouseleave', () => setHoveredLinkDebounced(null))
      .on('click', (_event, d) => setSelectedLinkId(d.id));
    edgeLabelsSelRef.current = edgeLabels;

    edgeLabels
      .append('rect')
      .attr('class', 'edge-badge-bg')
      .attr('rx', 4)
      .attr('ry', 4)
      .attr('height', 16)
      .attr('y', -8)
      .attr('stroke-width', 1)
      .style('transition', 'fill 140ms ease, stroke 140ms ease');

    edgeLabels
      .append('text')
      .attr('class', 'edge-badge-text')
      .attr('text-anchor', 'middle')
      .attr('y', 3.5)
      .attr('font-size', '9.5px')
      .attr('font-family', 'JetBrains Mono, monospace')
      .attr('font-weight', '600');

    const nodeGroups = nodeGroup
      .selectAll<SVGGElement, GraphNode>('g.mesh-node')
      .data(nodes, (d) => d.id)
      .join('g')
      .attr('class', 'mesh-node')
      .style('cursor', 'grab')
      .on('click', (_event, d) => {
        onSelectDeviceRef.current(d.id);
      })
      .on('dblclick', (_event, d) => {
        d.fx = null;
        d.fy = null;
        pinnedPositionsRef.current.delete(d.id);
        simulationRef.current?.alpha(0.3).restart();
      });
    nodeGroupsSelRef.current = nodeGroups;

    // Outer selection / route halo circle (toggled smoothly without rebuilding DOM)
    nodeGroups
      .append('circle')
      .attr('class', 'node-outer-ring')
      .attr('r', 23)
      .attr('fill', 'none')
      .attr('stroke-width', 1.75)
      .style('transition', 'opacity 140ms ease, stroke 140ms ease');

    // Node body circle
    nodeGroups
      .append('circle')
      .attr('class', 'node-body')
      .attr('r', 17)
      .attr('fill', (d) => (d.device.isActive ? '#0f172a' : '#26151c'))
      .attr('stroke', (d) => {
        if (!d.device.isActive) return '#ef4444';
        if (d.device.role === 'AGENT') return '#f59e0b';
        if (d.device.role === 'GATEWAY') return '#10b981';
        if (d.device.role === 'RELAY') return '#06b6d4';
        return '#818cf8';
      });

    // Role abbreviation badge inside node
    nodeGroups
      .append('text')
      .attr('text-anchor', 'middle')
      .attr('y', 3.5)
      .attr('font-size', '10px')
      .attr('font-weight', '700')
      .attr('font-family', 'JetBrains Mono, monospace')
      .attr('fill', (d) => {
        if (!d.device.isActive) return '#fca5a5';
        if (d.device.role === 'AGENT') return '#fbbf24';
        if (d.device.role === 'GATEWAY') return '#34d399';
        if (d.device.role === 'RELAY') return '#38bdf8';
        return '#c4b5fd';
      })
      .text((d) =>
        d.device.role === 'AGENT'
          ? 'AG'
          : d.device.role === 'GATEWAY'
          ? 'GW'
          : d.device.role === 'RELAY'
          ? 'RL'
          : 'CU'
      );

    // Node display name
    nodeGroups
      .append('text')
      .attr('text-anchor', 'middle')
      .attr('y', 30)
      .attr('font-size', '10.5px')
      .attr('font-weight', '600')
      .attr('fill', '#e2e8f0')
      .text((d) => {
        const name = d.device.displayName;
        return name.length > 18 ? `${name.slice(0, 16)}…` : name;
      });

    // Micro Battery Indicator on each D3 node
    const batteryGroup = nodeGroups.append('g').attr('class', 'node-battery-indicator').attr('transform', 'translate(13, -20)');
    batteryGroup
      .append('rect')
      .attr('class', 'node-battery-case')
      .attr('x', 0)
      .attr('y', 0)
      .attr('width', 16)
      .attr('height', 8)
      .attr('rx', 1.8)
      .attr('fill', '#020617')
      .attr('stroke', '#64748b')
      .attr('stroke-width', 1.1);
    batteryGroup
      .append('rect')
      .attr('class', 'node-battery-cap')
      .attr('x', 16.3)
      .attr('y', 2)
      .attr('width', 1.8)
      .attr('height', 4)
      .attr('rx', 0.6)
      .attr('fill', '#64748b');
    batteryGroup
      .append('rect')
      .attr('class', 'node-battery-fill')
      .attr('x', 1.5)
      .attr('y', 1.5)
      .attr('height', 5)
      .attr('rx', 0.8)
      .style('transition', 'width 240ms ease, fill 240ms ease');
    nodeGroups
      .append('text')
      .attr('class', 'node-battery-label')
      .attr('text-anchor', 'middle')
      .attr('y', 41)
      .attr('font-size', '8.5px')
      .attr('font-family', 'JetBrains Mono, monospace');

    // Well-damped D3 Force Simulation (prevents springy oscillation / bounce)
    const simulation = d3
      .forceSimulation<GraphNode>(nodes)
      .velocityDecay(0.55)
      .alphaDecay(0.065)
      .force(
        'link',
        d3
          .forceLink<GraphNode, GraphLink>(simLinks)
          .id((d) => d.id)
          .distance((d) => Math.max(88, Math.min(165, d.link.distance * 0.58)))
          .strength(0.55)
      )
      .force('charge', d3.forceManyBody().strength(-310))
      .force('center', d3.forceCenter(graphWidth / 2, graphHeight / 2))
      .force('collide', d3.forceCollide<GraphNode>().radius(38).strength(0.85))
      .force('x', d3.forceX<GraphNode>((d) => (d.device.x / 840) * (graphWidth - 110) + 55).strength(0.3))
      .force('y', d3.forceY<GraphNode>((d) => (d.device.y / 640) * (graphHeight - 80) + 40).strength(0.3));

    simulationRef.current = simulation;

    const applyPositions = () => {
      for (const n of nodes) {
        n.x = Math.max(32, Math.min(graphWidth - 32, n.x ?? graphWidth / 2));
        n.y = Math.max(28, Math.min(graphHeight - 38, n.y ?? graphHeight / 2));
        settledPositionsRef.current.set(n.id, { x: n.x, y: n.y });
      }

      linkLines
        .attr('x1', (d) => (d.source as GraphNode).x ?? 0)
        .attr('y1', (d) => (d.source as GraphNode).y ?? 0)
        .attr('x2', (d) => (d.target as GraphNode).x ?? 0)
        .attr('y2', (d) => (d.target as GraphNode).y ?? 0);

      linkPulseLines
        .attr('x1', (d) => (d.source as GraphNode).x ?? 0)
        .attr('y1', (d) => (d.source as GraphNode).y ?? 0)
        .attr('x2', (d) => (d.target as GraphNode).x ?? 0)
        .attr('y2', (d) => (d.target as GraphNode).y ?? 0);

      linkHitTargets
        .attr('x1', (d) => (d.source as GraphNode).x ?? 0)
        .attr('y1', (d) => (d.source as GraphNode).y ?? 0)
        .attr('x2', (d) => (d.target as GraphNode).x ?? 0)
        .attr('y2', (d) => (d.target as GraphNode).y ?? 0);

      edgeLabels.attr('transform', (d) => {
        const sx = (d.source as GraphNode).x ?? 0;
        const sy = (d.source as GraphNode).y ?? 0;
        const tx = (d.target as GraphNode).x ?? 0;
        const ty = (d.target as GraphNode).y ?? 0;
        return `translate(${(sx + tx) / 2}, ${(sy + ty) / 2})`;
      });

      nodeGroups.attr('transform', (d) => `translate(${d.x ?? 0}, ${d.y ?? 0})`);
    };

    // Pre-settle initial layout quietly so the graph appears calm immediately without initial jitter
    const hasSettled = nodes.every((n) => settledPositionsRef.current.has(n.id));
    simulation.stop();
    const warmTicks = hasSettled ? 8 : 55;
    for (let i = 0; i < warmTicks; i++) {
      simulation.tick();
    }
    applyPositions();
    if (!hasSettled) {
      simulation.alpha(0.18).restart();
    }

    // D3 Drag behavior
    const dragBehavior = d3
      .drag<SVGGElement, GraphNode>()
      .on('start', (event, d) => {
        if (!event.active) simulation.alphaTarget(0.18).restart();
        d.fx = d.x ?? graphWidth / 2;
        d.fy = d.y ?? graphHeight / 2;
      })
      .on('drag', (event, d) => {
        d.fx = Math.max(30, Math.min(graphWidth - 30, event.x));
        d.fy = Math.max(30, Math.min(graphHeight - 36, event.y));
        applyPositions();
      })
      .on('end', (event, d) => {
        if (!event.active) simulation.alphaTarget(0);
        pinnedPositionsRef.current.set(d.id, { fx: d.fx ?? null, fy: d.fy ?? null });
      });

    nodeGroups.call(dragBehavior);
    simulation.on('tick', applyPositions);

    return () => {
      simulation.stop();
    };
  }, [topologyStructureKey, graphWidth, layoutVersion]);

  // Effect 2: Pure visual highlight, label, and live telemetry updates (ZERO physics restart / ZERO bounce!)
  useEffect(() => {
    const linkLines = linkLinesSelRef.current;
    const linkPulseLines = linkPulseSelRef.current;
    const edgeLabels = edgeLabelsSelRef.current;
    const nodeGroups = nodeGroupsSelRef.current;
    if (!linkLines || !edgeLabels || !nodeGroups) return;

    const latestLinksById = new Map(visibleLinks.map((l) => [l.id, l]));
    const flowDuration = `${Math.max(0.35, 1.2 / Math.max(0.25, simulationSpeed)).toFixed(2)}s`;
    const carrierDuration = `${Math.max(0.65, 2.0 / Math.max(0.25, simulationSpeed)).toFixed(2)}s`;

    const refreshDatum = (d: GraphLink): GraphLink => {
      const fresh = latestLinksById.get(d.id);
      if (fresh) d.link = fresh;
      d.isRouteEdge = routeEdgeSet.has(`${d.link.sourceId}::${d.link.destinationId}`);
      return d;
    };

    linkLines
      .each((d) => {
        refreshDatum(d);
      })
      .attr('class', (d) =>
        `mesh-edge ${d.isRouteEdge && d.link.available && !d.link.manualDisabled ? 'animate-route-flow' : ''}`
      )
      .attr('stroke', (d) => {
        if (!d.link.available || d.link.manualDisabled) return '#f43f5e';
        if (hoveredLinkId === d.id || selectedLinkId === d.id) return '#67e8f9';
        if (d.isRouteEdge) return '#22d3ee';
        if (d.link.linkQuality >= 75) return '#10b981';
        if (d.link.linkQuality >= 50) return '#38bdf8';
        return '#f59e0b';
      })
      .attr('stroke-width', (d) => {
        if (!d.link.available || d.link.manualDisabled) return hoveredLinkId === d.id ? 2.2 : 1.5;
        if (hoveredLinkId === d.id || selectedLinkId === d.id) return 3.8;
        if (d.isRouteEdge) return 3.5;
        return 1.5 + (d.link.linkQuality / 100) * 1.8;
      })
      .attr('stroke-opacity', (d) => {
        const srcId = resolveNodeId(d.source);
        const dstId = resolveNodeId(d.target);
        if (!d.link.available || d.link.manualDisabled) return hoveredLinkId === d.id ? 0.85 : 0.5;
        if (selectedLinkId === d.id || hoveredLinkId === d.id) return 1;
        if (hoveredLinkId !== null && hoveredLinkId !== d.id) {
          // Gently dim non-hovered edges for crisp focus without moving anything
          return d.isRouteEdge ? 0.68 : 0.34;
        }
        if (selectedDeviceId && srcId !== selectedDeviceId && dstId !== selectedDeviceId && !d.isRouteEdge) {
          return 0.24;
        }
        return d.isRouteEdge ? 0.98 : 0.72;
      })
      .attr('stroke-dasharray', (d) => {
        if (!d.link.available || d.link.manualDisabled) return '4 5';
        if (d.isRouteEdge) return '9 5';
        return d.link.linkQuality < 50 ? '5 3' : null;
      })
      .attr('filter', (d) => (d.isRouteEdge || hoveredLinkId === d.id ? 'url(#coopLinkGraphGlow)' : null))
      .style('--route-flow-duration', flowDuration);

    if (linkPulseLines) {
      linkPulseLines
        .attr('class', (d) =>
          `mesh-edge-pulse ${
            showSignalTransfers && d.link.available && !d.link.manualDisabled && !d.isRouteEdge
              ? 'animate-link-heartbeat'
              : ''
          }`
        )
        .attr('stroke', (d) =>
          d.link.linkQuality >= 75 ? '#34d399' : d.link.linkQuality >= 50 ? '#38bdf8' : '#fbbf24'
        )
        .attr('stroke-width', 2)
        .attr('stroke-dasharray', '4 14')
        .attr('stroke-opacity', (d) =>
          showSignalTransfers && d.link.available && !d.link.manualDisabled && !d.isRouteEdge ? 0.82 : 0
        )
        .style('--heartbeat-duration', carrierDuration);
    }

    const formatEdgeMetric = (d: GraphLink): string => {
      if (!d.link.available || d.link.manualDisabled) return 'OFF';
      if (labelMode === 'LATENCY') return `${d.link.latencyMs}ms`;
      if (labelMode === 'SIGNAL') return `${d.link.linkQuality}%`;
      return `${d.link.latencyMs}ms · ${d.link.linkQuality}%`;
    };

    edgeLabels
      .each((d) => {
        refreshDatum(d);
      })
      .style('opacity', (d) => {
        const srcId = resolveNodeId(d.source);
        const dstId = resolveNodeId(d.target);
        if (selectedLinkId === d.id || hoveredLinkId === d.id) return 1;
        if (hoveredLinkId !== null && hoveredLinkId !== d.id) return 0.42;
        if (d.isRouteEdge) return 1;
        if (selectedDeviceId && srcId !== selectedDeviceId && dstId !== selectedDeviceId) return 0.28;
        return 0.92;
      });

    edgeLabels
      .select<SVGRectElement>('rect.edge-badge-bg')
      .attr('width', (d) => formatEdgeMetric(d).length * 6.2 + 10)
      .attr('x', (d) => -(formatEdgeMetric(d).length * 6.2 + 10) / 2)
      .attr('fill', (d) =>
        selectedLinkId === d.id || hoveredLinkId === d.id
          ? '#082f49'
          : d.isRouteEdge
          ? '#0f172a'
          : 'rgba(15, 23, 42, 0.9)'
      )
      .attr('stroke', (d) =>
        selectedLinkId === d.id || hoveredLinkId === d.id
          ? '#22d3ee'
          : d.isRouteEdge
          ? 'rgba(34, 211, 238, 0.65)'
          : 'rgba(71, 85, 105, 0.55)'
      );

    edgeLabels
      .select<SVGTextElement>('text.edge-badge-text')
      .attr('fill', (d) => {
        if (!d.link.available || d.link.manualDisabled) return '#fda4af';
        if (hoveredLinkId === d.id || selectedLinkId === d.id || d.isRouteEdge) return '#67e8f9';
        if (d.link.linkQuality >= 75) return '#6ee7b7';
        if (d.link.linkQuality >= 50) return '#bae6fd';
        return '#fcd34d';
      })
      .text(formatEdgeMetric);

    // Highlight nodes connected to the hovered link as well as selected/route nodes
    const hoveredLinkObj = hoveredLinkId ? latestLinksById.get(hoveredLinkId) ?? null : null;

    nodeGroups
      .select<SVGCircleElement>('circle.node-outer-ring')
      .style('opacity', (d) => {
        const onHover = hoveredLinkObj && (hoveredLinkObj.sourceId === d.id || hoveredLinkObj.destinationId === d.id);
        const onRoute = Boolean(highlightedRoute?.path.includes(d.id));
        return d.id === selectedDeviceId || onRoute || onHover ? 1 : 0;
      })
      .attr('stroke', (d) => {
        if (hoveredLinkObj && (hoveredLinkObj.sourceId === d.id || hoveredLinkObj.destinationId === d.id)) {
          return '#67e8f9';
        }
        return d.id === selectedDeviceId ? '#fbbf24' : '#22d3ee';
      })
      .attr('stroke-dasharray', (d) => {
        if (d.id === selectedDeviceId) return null;
        if (hoveredLinkObj && (hoveredLinkObj.sourceId === d.id || hoveredLinkObj.destinationId === d.id)) {
          return null;
        }
        return '4 3';
      });

    nodeGroups
      .select<SVGCircleElement>('circle.node-body')
      .attr('stroke-width', (d) => (d.id === selectedDeviceId ? 3 : 2.2));

    // Sync live battery bar & label on D3 nodes without disturbing layout
    const latestDevicesById = new Map(devices.map((d) => [d.id, d]));
    nodeGroups.each(function (d) {
      const freshDev = latestDevicesById.get(d.id);
      if (freshDev) d.device = freshDev;
    });

    nodeGroups
      .select<SVGRectElement>('rect.node-battery-case')
      .attr('stroke', (d) => {
        const health = classifyBatteryHealth(getNodeBattery(d.device));
        return health === 'CRITICAL' || health === 'DEPLETED' ? '#fb7185' : '#64748b';
      });
    nodeGroups
      .select<SVGRectElement>('rect.node-battery-cap')
      .attr('fill', (d) => {
        const health = classifyBatteryHealth(getNodeBattery(d.device));
        return health === 'CRITICAL' || health === 'DEPLETED' ? '#fb7185' : '#64748b';
      });
    nodeGroups
      .select<SVGRectElement>('rect.node-battery-fill')
      .attr('width', (d) => {
        const pct = getNodeBattery(d.device);
        return Math.max(0, Math.min(13, (pct / 100) * 13));
      })
      .attr('fill', (d) => (d.device.isActive ? getBatteryColor(getNodeBattery(d.device)) : '#64748b'));

    nodeGroups
      .select<SVGTextElement>('text.node-battery-label')
      .attr('fill', (d) => {
        const health = classifyBatteryHealth(getNodeBattery(d.device));
        if (!d.device.isActive) return '#fca5a5';
        if (health === 'CRITICAL') return '#fda4af';
        if (health === 'MODERATE') return '#fcd34d';
        return '#94a3b8';
      })
      .text((d) => {
        const pct = Math.round(getNodeBattery(d.device));
        return d.device.isActive ? `BAT ${pct}%` : 'OFFLINE';
      });
  }, [
    devices,
    visibleLinks,
    selectedDeviceId,
    selectedLinkId,
    hoveredLinkId,
    labelMode,
    routeEdgeSet,
    highlightedRoute,
    simulationSpeed,
    topologyStructureKey,
    graphWidth,
    layoutVersion,
    showSignalTransfers,
  ]);

  // Effect 3: 60fps synchronized traveling packet & continuous signal stream overlay without resetting simulation physics
  useEffect(() => {
    const layerEl = packetLayerRef.current;
    if (!layerEl) return;
    const layer = d3.select(layerEl);
    layer.selectAll('*').remove();

    // Render live continuous D2D signal streams on graph edges
    if (showSignalTransfers && signalFrames.length > 0) {
      for (const frame of signalFrames) {
        if (frame.protocol !== 'D2D_WIFI' && frame.protocol !== 'D2D_BLE') continue;
        if (activeStep && frame.id.startsWith('SIG-TXN-')) continue;
        const srcNode = nodesMapRef.current.get(frame.fromNodeId);
        const dstNode = nodesMapRef.current.get(frame.toNodeId);
        if (
          !srcNode ||
          !dstNode ||
          srcNode.x === undefined ||
          srcNode.y === undefined ||
          dstNode.x === undefined ||
          dstNode.y === undefined
        ) {
          continue;
        }

        const eased = easeInOutCubic(frame.progress);
        const tailEased = easeInOutCubic(Math.max(0, frame.progress - 0.18));
        const px = srcNode.x + (dstNode.x - srcNode.x) * eased;
        const py = srcNode.y + (dstNode.y - srcNode.y) * eased;
        const tx = srcNode.x + (dstNode.x - srcNode.x) * tailEased;
        const ty = srcNode.y + (dstNode.y - srcNode.y) * tailEased;

        const streamColor =
          frame.status === 'BLOCKED'
            ? '#fb7185'
            : frame.status === 'ATTENUATED'
            ? '#fbbf24'
            : frame.isRoutePath
            ? '#22d3ee'
            : '#38bdf8';

        // Transmit shockwave ring at source node
        if (frame.progress < 0.28) {
          const waveT = frame.progress / 0.28;
          layer
            .append('circle')
            .attr('cx', srcNode.x)
            .attr('cy', srcNode.y)
            .attr('r', 17 + waveT * 11)
            .attr('fill', 'none')
            .attr('stroke', streamColor)
            .attr('stroke-width', 1.6)
            .attr('stroke-opacity', Math.max(0, 0.72 * (1 - waveT)));
        }

        // Arrival shockwave ring at target node
        if (frame.progress > 0.72) {
          const waveT = (frame.progress - 0.72) / 0.28;
          layer
            .append('circle')
            .attr('cx', dstNode.x)
            .attr('cy', dstNode.y)
            .attr('r', 17 + waveT * 12)
            .attr('fill', 'none')
            .attr('stroke', streamColor)
            .attr('stroke-width', 1.8)
            .attr('stroke-opacity', Math.max(0, 0.78 * (1 - waveT)));
        }

        layer
          .append('line')
          .attr('x1', tx)
          .attr('y1', ty)
          .attr('x2', px)
          .attr('y2', py)
          .attr('stroke', streamColor)
          .attr('stroke-opacity', frame.isRoutePath ? 0.92 : 0.74)
          .attr('stroke-width', frame.isRoutePath ? 4 : 2.8)
          .attr('stroke-linecap', 'round')
          .attr('filter', 'url(#coopLinkGraphGlow)');

        layer
          .append('circle')
          .attr('cx', px)
          .attr('cy', py)
          .attr('r', frame.isRoutePath ? 9.5 : 7)
          .attr('fill', streamColor)
          .attr('fill-opacity', 0.28);

        layer
          .append('circle')
          .attr('cx', px)
          .attr('cy', py)
          .attr('r', frame.isRoutePath ? 4.8 : 3.5)
          .attr('fill', streamColor)
          .attr('stroke', '#020617')
          .attr('stroke-width', 1.4);

        if (frame.isRoutePath && frame.status !== 'BLOCKED') {
          const badge = layer
            .append('g')
            .attr('transform', `translate(${px}, ${py - 14})`);
          badge
            .append('rect')
            .attr('x', -24)
            .attr('y', -7)
            .attr('width', 48)
            .attr('height', 13)
            .attr('rx', 3)
            .attr('fill', '#020617')
            .attr('fill-opacity', 0.92)
            .attr('stroke', streamColor)
            .attr('stroke-width', 0.9);
          badge
            .append('text')
            .attr('x', 0)
            .attr('y', 2.2)
            .attr('text-anchor', 'middle')
            .attr('fill', streamColor)
            .attr('font-size', '7.5px')
            .attr('font-weight', '700')
            .attr('font-family', 'JetBrains Mono, monospace')
            .text(`${frame.bitrateKbps.toFixed(0)}kbps`);
        }
      }
    }

    if (!activeStep) return;
    const srcNode = nodesMapRef.current.get(activeStep.fromNodeId);
    const dstNode = nodesMapRef.current.get(activeStep.toNodeId);
    if (!srcNode || !dstNode || srcNode.x === undefined || srcNode.y === undefined || dstNode.x === undefined || dstNode.y === undefined) {
      // Highlight gateway node when packet is traversing Gateway <-> Core Server cellular backhaul
      const gwId = activeStep.fromNodeId.startsWith('DEV-')
        ? activeStep.fromNodeId
        : activeStep.toNodeId.startsWith('DEV-')
        ? activeStep.toNodeId
        : null;
      const gwNode = gwId ? nodesMapRef.current.get(gwId) : null;
      if (gwNode && gwNode.x !== undefined && gwNode.y !== undefined) {
        const gwColor = activeStep.direction === 'RESPONSE' ? '#34d399' : '#22d3ee';
        layer
          .append('circle')
          .attr('cx', gwNode.x)
          .attr('cy', gwNode.y)
          .attr('r', 22 + Math.sin(stepProgress * Math.PI) * 8)
          .attr('fill', 'none')
          .attr('stroke', gwColor)
          .attr('stroke-width', 2.5)
          .attr('stroke-opacity', 0.85)
          .attr('filter', 'url(#coopLinkGraphGlow)');
      }
      return;
    }

    const eased = easeInOutCubic(stepProgress);
    const tailEased = easeInOutCubic(Math.max(0, stepProgress - 0.22));
    const px = srcNode.x + (dstNode.x - srcNode.x) * eased;
    const py = srcNode.y + (dstNode.y - srcNode.y) * eased;
    const tx = srcNode.x + (dstNode.x - srcNode.x) * tailEased;
    const ty = srcNode.y + (dstNode.y - srcNode.y) * tailEased;

    const color =
      activeStep.status === 'FAILED'
        ? '#fb7185'
        : activeStep.direction === 'REQUEST'
        ? '#22d3ee'
        : '#34d399';

    layer
      .append('line')
      .attr('x1', srcNode.x)
      .attr('y1', srcNode.y)
      .attr('x2', dstNode.x)
      .attr('y2', dstNode.y)
      .attr('stroke', color)
      .attr('stroke-opacity', 0.45)
      .attr('stroke-width', 5);

    layer
      .append('line')
      .attr('x1', tx)
      .attr('y1', ty)
      .attr('x2', px)
      .attr('y2', py)
      .attr('stroke', color)
      .attr('stroke-width', 4.5)
      .attr('stroke-linecap', 'round');

    layer
      .append('circle')
      .attr('cx', px)
      .attr('cy', py)
      .attr('r', 10)
      .attr('fill', color)
      .attr('fill-opacity', 0.25);

    layer
      .append('circle')
      .attr('cx', px)
      .attr('cy', py)
      .attr('r', 5.5)
      .attr('fill', color)
      .attr('stroke', '#020617')
      .attr('stroke-width', 1.8);
  }, [activeStep, stepProgress, signalFrames, showSignalTransfers]);

  const handleResetLayout = () => {
    pinnedPositionsRef.current.clear();
    settledPositionsRef.current.clear();
    setLayoutVersion((v) => v + 1);
  };

  const handleToggleInspectedLink = async () => {
    if (!activeInspectLink) return;
    setLinkBusy(true);
    try {
      await onToggleLink(activeInspectLink.id, !activeInspectLink.manualDisabled);
    } finally {
      setLinkBusy(false);
    }
  };

  return (
    <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
      {/* Header + Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <GitFork className="w-4 h-4 text-cyan-500 shrink-0" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Interactive Mesh Link &amp; Signal Graph
            </h3>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mt-1 font-mono tabular-nums">
            <span>
              Active Links: <strong className="text-emerald-600 dark:text-emerald-400">{summary.activeCount}</strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Avg Latency: <strong className="text-cyan-600 dark:text-cyan-400">{summary.avgLatencyMs} ms</strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Avg Signal: <strong className="text-slate-800 dark:text-slate-200">{summary.avgSignalPct}%</strong>
            </span>
            {summary.failedCount > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span>
                  Offline Links: <strong className="text-rose-600 dark:text-rose-400">{summary.failedCount}</strong>
                </span>
              </>
            )}
            {showSignalTransfers && (
              <>
                <span aria-hidden="true">·</span>
                <span>
                  Live Pulses:{' '}
                  <strong className="text-sky-600 dark:text-sky-400">
                    {signalFrames.filter((f) => f.protocol === 'D2D_WIFI' || f.protocol === 'D2D_BLE').length} streams
                  </strong>
                </span>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Link Scope Filter */}
          <div className="flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
            {(
              [
                { id: 'ALL_ACTIVE', label: 'Active Mesh' },
                { id: 'AGENT_LINKS', label: 'Agent Links' },
                { id: 'INCLUDE_FAILED', label: 'All Links' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setFilterMode(opt.id)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  filterMode === opt.id
                    ? 'bg-cyan-600 text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <select
            aria-label="Graph Edge Metric Labels"
            value={labelMode}
            onChange={(e) => setLabelMode(e.target.value as LinkLabelMode)}
            className="px-2.5 py-1.5 text-xs rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700"
          >
            <option value="BOTH">Latency + Signal</option>
            <option value="LATENCY">Latency (ms)</option>
            <option value="SIGNAL">Signal (%)</option>
          </select>

          <button
            type="button"
            onClick={handleResetLayout}
            title="Reset dragged node positions and re-center graph"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-3 h-3 shrink-0" />
            <span>Re-layout</span>
          </button>
          <button
            type="button"
            onClick={() => setDetailsExpanded((expanded) => !expanded)}
            aria-expanded={detailsExpanded}
            aria-controls="mesh-link-details"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            {detailsExpanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
            <span>{detailsExpanded ? 'Hide graph' : 'Show graph'}</span>
          </button>
        </div>
      </div>

      <div id="mesh-link-details" hidden={!detailsExpanded} className="space-y-3">
        {/* D3 Force-Directed Graph Canvas */}
        <div
          ref={containerRef}
          className="relative w-full rounded-lg bg-slate-950 border border-slate-800 overflow-hidden"
        >
          <svg
            ref={svgRef}
            width={graphWidth}
            height={graphHeight}
            className="w-full h-[320px] block select-none"
            role="img"
            aria-label="Interactive D3 force-directed mesh link graph showing node connections, latency, and signal strength"
          />
          {visibleLinks.length === 0 && (
            <div className="absolute inset-0 flex items-center justify-center pointer-events-none px-4 text-center">
              <div className="px-4 py-2.5 rounded-lg bg-slate-900/95 border border-slate-700 text-xs text-slate-300">
                No active D2D mesh links match this filter — switch to &ldquo;All Links&rdquo; or restore a relay/gateway node.
              </div>
            </div>
          )}
        </div>

        {/* Selected / Hovered Link Telemetry Bar (fixed min-height prevents layout shift on hover) */}
        <div className="pt-2 min-h-[36px] border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
        {activeInspectLink ? (
          <>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-600 dark:text-slate-300">
              <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900 dark:text-white">
                {activeInspectLink.available && !activeInspectLink.manualDisabled ? (
                  <Wifi className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                ) : (
                  <WifiOff className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                )}
                <span>
                  {deviceNameMap.get(activeInspectLink.sourceId)?.displayName ?? activeInspectLink.sourceId} ↔{' '}
                  {deviceNameMap.get(activeInspectLink.destinationId)?.displayName ?? activeInspectLink.destinationId}
                </span>
              </span>
              <span className="font-mono tabular-nums text-cyan-600 dark:text-cyan-400">
                Latency: {activeInspectLink.latencyMs} ms ({classifyLatencyRating(activeInspectLink.latencyMs)})
              </span>
              <span className="font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                Signal: {activeInspectLink.linkQuality}% ({estimateSignalDbm(activeInspectLink.linkQuality)} dBm)
              </span>
              <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                Delivery: {Math.round(activeInspectLink.deliveryProbability * 100)}% · {activeInspectLink.linkType}
              </span>
            </div>

            {canControlLinks && (
              <button
                type="button"
                disabled={linkBusy}
                onClick={handleToggleInspectedLink}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md text-white transition-colors whitespace-nowrap shrink-0 ${
                  activeInspectLink.manualDisabled
                    ? 'bg-emerald-600 hover:bg-emerald-500'
                    : 'bg-rose-600 hover:bg-rose-500'
                }`}
              >
                <Radio className="w-3 h-3 shrink-0" />
                <span>{activeInspectLink.manualDisabled ? 'Restore Link' : 'Interrupt Link'}</span>
              </button>
            )}
          </>
        ) : (
          <span className="text-slate-500 dark:text-slate-400">
            Click or hover any link edge to inspect latency and signal strength; drag nodes to untangle or double-click to release.
          </span>
        )}
      </div>
      </div>
    </div>
  );
}
