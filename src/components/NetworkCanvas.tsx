import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  SkipForward,
} from 'lucide-react';
import {
  CommunicationMode,
  MessageForwardingStep,
  RouteCalculationResult,
  Tower,
  TransactionRecord,
  VirtualDevice,
  WirelessLink,
} from '../types/coopmesh';
import {
  classifyAnimationPhase,
  computePacketCoordinates,
  formatHopExplanation,
} from '../utils/simulationAnimation';
import {
  FREQUENCY_CHANNELS,
  FrequencyChannelId,
  FrequencyCollisionAlert,
  resolveDeviceChannel,
} from '../utils/collisionDetection';
import {
  classifyBatteryHealth,
  getBatteryColor,
  getNodeBattery,
} from '../utils/batterySimulation';
import {
  DEFAULT_TERRAIN_ZONES,
  evaluateLinkTerrainImpact,
} from '../utils/topologicalTerrain';
import { SignalTransferFrame } from '../utils/signalTransfers';
import { TopologicalMapOverlay } from './TopologicalMapOverlay';
import {
  computeTransactionDensityPoints,
  HeatmapScope,
  TransactionHeatmapOverlay,
} from './TransactionHeatmapOverlay';

interface NetworkCanvasProps {
  tower: Tower;
  devices: VirtualDevice[];
  links: WirelessLink[];
  transactions?: TransactionRecord[];
  lastTransaction?: TransactionRecord | null;
  heatmapVisible?: boolean;
  heatmapBandwidth?: number;
  heatmapOpacity?: number;
  heatmapScope?: HeatmapScope;
  selectedDeviceId: string | null;
  selectedTower: boolean;
  highlightedRoute: RouteCalculationResult | null;
  animatingSteps: MessageForwardingStep[];
  activeStepIndex?: number;
  stepProgress?: number;
  isPlayingFlow?: boolean;
  loopFlow?: boolean;
  onReplayFlow?: () => void;
  onTogglePlayFlow?: () => void;
  onStepFlow?: () => void;
  onToggleLoopFlow?: () => void;
  communicationMode?: CommunicationMode;
  simulationRunning?: boolean;
  simulationSpeed?: number;
  collisionAlerts?: FrequencyCollisionAlert[];
  showCollisionAlerts?: boolean;
  channelOverrides?: Record<string, FrequencyChannelId>;
  isHighActivity?: boolean;
  burstNodeIds?: string[];
  topologicalMapEnabled?: boolean;
  signalFrames?: SignalTransferFrame[];
  showSignalTransfers?: boolean;
  canDrag: boolean;
  onSelectDevice: (deviceId: string) => void;
  onSelectTower: () => void;
  onMoveDevice: (deviceId: string, x: number, y: number) => void;
  onMoveTower: (x: number, y: number) => void;
}

const SERVER_POS = {
  TXN: { id: 'SRV-TXN', label: 'Transaction Server', x: 925, y: 175 },
  NMS: { id: 'SRV-NMS', label: 'Network Mgmt Server', x: 925, y: 465 },
};

export function NetworkCanvas({
  tower,
  devices,
  links,
  transactions = [],
  lastTransaction = null,
  heatmapVisible = false,
  heatmapBandwidth = 52,
  heatmapOpacity = 0.8,
  heatmapScope = 'ALL_PATH',
  selectedDeviceId,
  selectedTower,
  highlightedRoute,
  animatingSteps,
  activeStepIndex,
  stepProgress,
  isPlayingFlow = false,
  loopFlow = false,
  onReplayFlow,
  onTogglePlayFlow,
  onStepFlow,
  onToggleLoopFlow,
  communicationMode = 'COOPERATIVE',
  simulationRunning = false,
  simulationSpeed = 1,
  collisionAlerts = [],
  showCollisionAlerts = true,
  channelOverrides = {},
  isHighActivity = false,
  burstNodeIds = [],
  topologicalMapEnabled = false,
  signalFrames = [],
  showSignalTransfers = true,
  canDrag,
  onSelectDevice,
  onSelectTower,
  onMoveDevice,
  onMoveTower,
}: NetworkCanvasProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [draggingTarget, setDraggingTarget] = useState<{ kind: 'DEVICE'; id: string } | { kind: 'TOWER' } | null>(null);
  const [dragPos, setDragPos] = useState<{ x: number; y: number } | null>(null);
  const [internalStepIndex, setInternalStepIndex] = useState<number>(-1);
  const [internalProgress, setInternalProgress] = useState<number>(0);

  const isControlledPlayback = activeStepIndex !== undefined && stepProgress !== undefined;

  // Fallback internal progressive animation when uncontrolled
  useEffect(() => {
    if (isControlledPlayback) return;
    if (animatingSteps.length === 0) {
      setInternalStepIndex(-1);
      setInternalProgress(0);
      return;
    }

    const stepDelayMs = Math.max(180, Math.round(720 / Math.max(0.25, simulationSpeed)));
    let currentIdx = 0;
    let stepStartTime = performance.now();
    let rafId = 0;
    let cancelled = false;

    setInternalStepIndex(0);
    setInternalProgress(0);

    const tickFrame = (now: number) => {
      if (cancelled) return;
      const elapsed = now - stepStartTime;
      const t = Math.min(1, elapsed / stepDelayMs);
      setInternalProgress(t);

      if (t >= 1) {
        if (currentIdx < animatingSteps.length - 1) {
          currentIdx += 1;
          stepStartTime = now;
          setInternalStepIndex(currentIdx);
          setInternalProgress(0);
          rafId = requestAnimationFrame(tickFrame);
        } else {
          setInternalProgress(1);
        }
        return;
      }

      rafId = requestAnimationFrame(tickFrame);
    };

    rafId = requestAnimationFrame(tickFrame);
    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
    };
  }, [animatingSteps, simulationSpeed, isControlledPlayback]);

  const effectiveStepIndex = isControlledPlayback ? activeStepIndex : internalStepIndex;
  const effectiveProgress = isControlledPlayback ? stepProgress : internalProgress;

  const toSvgCoords = (clientX: number, clientY: number): { x: number; y: number } => {
    const svg = svgRef.current;
    if (!svg) return { x: 500, y: 320 };
    const rect = svg.getBoundingClientRect();
    const x = ((clientX - rect.left) / rect.width) * 1000;
    const y = ((clientY - rect.top) / rect.height) * 640;
    return {
      x: Math.round(Math.max(30, Math.min(840, x))),
      y: Math.round(Math.max(35, Math.min(605, y))),
    };
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!draggingTarget) return;
    setDragPos(toSvgCoords(e.clientX, e.clientY));
  };

  const handlePointerUp = () => {
    if (!draggingTarget || !dragPos) {
      setDraggingTarget(null);
      setDragPos(null);
      return;
    }
    if (draggingTarget.kind === 'DEVICE') {
      onMoveDevice(draggingTarget.id, dragPos.x, dragPos.y);
    } else {
      onMoveTower(dragPos.x, dragPos.y);
    }
    setDraggingTarget(null);
    setDragPos(null);
  };

  const getDeviceCoords = (d: VirtualDevice) => {
    if (draggingTarget?.kind === 'DEVICE' && draggingTarget.id === d.id && dragPos) {
      return dragPos;
    }
    return { x: d.x, y: d.y };
  };

  const towerCoords = draggingTarget?.kind === 'TOWER' && dragPos ? dragPos : { x: tower.x, y: tower.y };

  const routeEdgeSet = new Set<string>();
  if (highlightedRoute?.reachable && highlightedRoute.path.length > 1) {
    for (let i = 0; i < highlightedRoute.path.length - 1; i++) {
      const a = highlightedRoute.path[i];
      const b = highlightedRoute.path[i + 1];
      routeEdgeSet.add(`${a}::${b}`);
      routeEdgeSet.add(`${b}::${a}`);
    }
  }

  const getNodeXY = (nodeId: string): { x: number; y: number } | null => {
    if (nodeId === SERVER_POS.TXN.id) return { x: SERVER_POS.TXN.x, y: SERVER_POS.TXN.y };
    if (nodeId === SERVER_POS.NMS.id) return { x: SERVER_POS.NMS.x, y: SERVER_POS.NMS.y };
    if (nodeId === tower.id || nodeId === 'TOWER-1') return { x: towerCoords.x, y: towerCoords.y };
    const dev = devices.find((d) => d.id === nodeId);
    return dev ? getDeviceCoords(dev) : null;
  };

  const activePulseStep =
    effectiveStepIndex >= 0 && effectiveStepIndex < animatingSteps.length
      ? animatingSteps[effectiveStepIndex]
      : null;
  const pulseFrom = activePulseStep ? getNodeXY(activePulseStep.fromNodeId) : null;
  const pulseTo = activePulseStep ? getNodeXY(activePulseStep.toNodeId) : null;

  const routeFlowDuration = `${Math.max(0.32, 1.1 / Math.max(0.25, simulationSpeed)).toFixed(2)}s`;
  const beaconDuration = `${Math.max(0.8, 2.6 / Math.max(0.25, simulationSpeed)).toFixed(2)}s`;
  const heartbeatDuration = `${Math.max(0.7, 2.1 / Math.max(0.25, simulationSpeed)).toFixed(2)}s`;

  const packetCoords =
    pulseFrom && pulseTo ? computePacketCoordinates(pulseFrom, pulseTo, effectiveProgress) : null;

  const animationPhase = classifyAnimationPhase(activePulseStep, lastTransaction);
  const hopNarrative = formatHopExplanation(
    activePulseStep,
    effectiveStepIndex,
    animatingSteps.length,
    devices,
    lastTransaction
  );

  // Selected device blocked cellular vector in Conventional mode
  const selectedDevObj = selectedDeviceId ? devices.find((d) => d.id === selectedDeviceId) ?? null : null;
  const showConventionalBlockedBeam =
    communicationMode === 'CONVENTIONAL' &&
    selectedDevObj &&
    selectedDevObj.isActive &&
    (selectedDevObj.cellularState === 'NONE' || !tower.isActive);

  // Determine server processing animation state
  const isServerProcessing =
    activePulseStep &&
    ((activePulseStep.toNodeId === SERVER_POS.TXN.id && effectiveProgress >= 0.6) ||
      (activePulseStep.fromNodeId === SERVER_POS.TXN.id && effectiveProgress <= 0.45));

  return (
    <div className="relative w-full bg-slate-950 rounded-xl border border-slate-800 overflow-hidden select-none shadow-lg shadow-slate-950/30">
      <svg
        ref={svgRef}
        viewBox="0 0 1000 640"
        className="w-full h-auto block touch-none"
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={handlePointerUp}
      >
        <defs>
          <radialGradient id="coopCanvasBg" cx="52%" cy="50%" r="68%">
            <stop offset="0%" stopColor="#0f1b2e" />
            <stop offset="65%" stopColor="#070e1c" />
            <stop offset="100%" stopColor="#020617" />
          </radialGradient>
          <radialGradient id="coopStrongSignalGrad" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="rgba(16, 185, 129, 0.2)" />
            <stop offset="75%" stopColor="rgba(16, 185, 129, 0.08)" />
            <stop offset="100%" stopColor="rgba(16, 185, 129, 0.02)" />
          </radialGradient>
          <radialGradient id="coopWeakSignalGrad" cx="50%" cy="50%" r="50%">
            <stop offset="50%" stopColor="rgba(245, 158, 11, 0.02)" />
            <stop offset="85%" stopColor="rgba(245, 158, 11, 0.09)" />
            <stop offset="100%" stopColor="rgba(245, 158, 11, 0.04)" />
          </radialGradient>
          <pattern id="coopGrid" width="40" height="40" patternUnits="userSpaceOnUse">
            <path d="M 40 0 L 0 0 0 40" fill="none" stroke="rgba(148,163,184,0.08)" strokeWidth="1" />
          </pattern>
          <filter id="coopHeatmapBlur" x="-10%" y="-10%" width="120%" height="120%">
            <feGaussianBlur stdDeviation="3.5" />
          </filter>
          <filter id="coopPacketGlow" x="-60%" y="-60%" width="220%" height="220%">
            <feGaussianBlur stdDeviation="4" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* Atmospheric Background + Grid */}
        <rect x="0" y="0" width="1000" height="640" fill="url(#coopCanvasBg)" />
        <rect x="0" y="0" width="1000" height="640" fill="url(#coopGrid)" />

        {/* Topological Physical Signal Obstruction Layer (Hills & Vegetation Density) */}
        <TopologicalMapOverlay visible={topologicalMapEnabled} />

        {/* Real-Time D3 Transaction Density Heatmap Overlay */}
        <TransactionHeatmapOverlay
          visible={heatmapVisible}
          transactions={transactions}
          devices={devices}
          bandwidth={heatmapBandwidth}
          opacity={heatmapOpacity}
          scope={heatmapScope}
        />

        {/* Server Zone Separator */}
        <line x1="855" y1="20" x2="855" y2="620" stroke="rgba(148,163,184,0.22)" strokeDasharray="6 6" strokeWidth="1" />
        <text x="925" y="34" textAnchor="middle" fill="#94a3b8" fontSize="11" fontWeight="600">
          CORE INFRASTRUCTURE
        </text>

        {/* Cellular Coverage Zones */}
        {tower.isActive ? (
          <g>
            {/* Outer Weak Coverage Zone (50% to 100% R) */}
            <circle
              cx={towerCoords.x}
              cy={towerCoords.y}
              r={tower.coverageRadius}
              fill="url(#coopWeakSignalGrad)"
              stroke="rgba(245, 158, 11, 0.5)"
              strokeWidth="1.5"
              strokeDasharray="6 4"
            />
            {/* Inner Strong Coverage Zone (<= 50% R) */}
            <circle
              cx={towerCoords.x}
              cy={towerCoords.y}
              r={tower.coverageRadius * 0.5}
              fill="url(#coopStrongSignalGrad)"
              stroke="rgba(16, 185, 129, 0.68)"
              strokeWidth="1.5"
            />
            {/* Dual Expanding RF Beacon Waves */}
            <circle
              cx={towerCoords.x}
              cy={towerCoords.y}
              r={tower.coverageRadius * 0.42}
              fill="none"
              stroke="rgba(52, 211, 153, 0.52)"
              strokeWidth="1.5"
              className="animate-beacon-ring"
              style={{ ['--beacon-duration' as string]: beaconDuration }}
            />
            {simulationRunning && (
              <circle
                cx={towerCoords.x}
                cy={towerCoords.y}
                r={tower.coverageRadius * 0.34}
                fill="none"
                stroke="rgba(56, 189, 248, 0.36)"
                strokeWidth="1.2"
                className="animate-beacon-ring"
                style={{
                  ['--beacon-duration' as string]: beaconDuration,
                  animationDelay: '-1.2s',
                }}
              />
            )}
            <text x={towerCoords.x} y={towerCoords.y - tower.coverageRadius * 0.5 + 16} textAnchor="middle" fill="#34d399" fontSize="10" fontWeight="600">
              Strong Cellular (≤50% R)
            </text>
            <text x={towerCoords.x} y={towerCoords.y - tower.coverageRadius + 16} textAnchor="middle" fill="#fbbf24" fontSize="10" fontWeight="600">
              Weak Cellular (50–100% R)
            </text>
          </g>
        ) : (
          <g>
            <circle
              cx={towerCoords.x}
              cy={towerCoords.y}
              r={tower.coverageRadius}
              fill="rgba(220, 38, 38, 0.08)"
              stroke="rgba(239, 68, 68, 0.56)"
              strokeWidth="1.5"
              strokeDasharray="4 6"
            />
            <text x={towerCoords.x} y={towerCoords.y - tower.coverageRadius + 18} textAnchor="middle" fill="#f87171" fontSize="11" fontWeight="600">
              TOWER OUTAGE — NO CELLULAR COVERAGE
            </text>
          </g>
        )}

        {/* Selected Device Wireless Range Circle + Active D2D Discovery Wave */}
        {selectedDevObj && selectedDevObj.isActive && (() => {
          const pos = getDeviceCoords(selectedDevObj);
          return (
            <g>
              <circle
                cx={pos.x}
                cy={pos.y}
                r={selectedDevObj.wirelessRange}
                fill="rgba(6, 182, 212, 0.06)"
                stroke="rgba(6, 182, 212, 0.55)"
                strokeWidth="1.2"
                strokeDasharray="4 4"
              />
              {communicationMode === 'COOPERATIVE' && (
                <circle
                  cx={pos.x}
                  cy={pos.y}
                  r={selectedDevObj.wirelessRange}
                  fill="none"
                  stroke="rgba(34, 211, 238, 0.42)"
                  strokeWidth="1.5"
                  className="animate-discovery-pulse"
                  style={{ ['--beacon-duration' as string]: beaconDuration }}
                />
              )}
            </g>
          );
        })()}

        {/* RF Frequency Collision & Co-Channel Interference Zones */}
        {showCollisionAlerts &&
          collisionAlerts.map((alert) => {
            const isCritical = alert.severity === 'COLLISION';
            const zoneStroke = isCritical ? '#f43f5e' : '#f59e0b';
            const zoneFill = isCritical ? 'rgba(244, 63, 94, 0.11)' : 'rgba(245, 158, 11, 0.08)';
            const badgeBg = isCritical ? '#4c0519' : '#451a03';
            const badgeText = isCritical ? '#fda4af' : '#fde68a';
            const collidingCoords = alert.nodeIds
              .map((nid) => devices.find((d) => d.id === nid))
              .filter((d): d is VirtualDevice => Boolean(d))
              .map((d) => getDeviceCoords(d));

            const badgeY = Math.max(30, alert.epicenter.y - alert.interferenceRadius + 16);

            return (
              <g key={alert.id} className="pointer-events-none">
                <circle
                  cx={alert.epicenter.x}
                  cy={alert.epicenter.y}
                  r={alert.interferenceRadius}
                  fill={zoneFill}
                  stroke={zoneStroke}
                  strokeOpacity={isCritical ? 0.72 : 0.45}
                  strokeWidth={isCritical ? 2 : 1.4}
                  strokeDasharray={isCritical ? '6 4' : '4 6'}
                />
                {isCritical && (
                  <circle
                    cx={alert.epicenter.x}
                    cy={alert.epicenter.y}
                    r={alert.interferenceRadius}
                    fill="none"
                    stroke="#fb7185"
                    strokeWidth="2"
                    className="animate-discovery-pulse"
                    style={{ ['--beacon-duration' as string]: beaconDuration }}
                  />
                )}
                {collidingCoords.length >= 2 &&
                  collidingCoords.slice(1).map((pt, idx) => (
                    <line
                      key={`${alert.id}-arc-${idx}`}
                      x1={collidingCoords[0].x}
                      y1={collidingCoords[0].y}
                      x2={pt.x}
                      y2={pt.y}
                      stroke={zoneStroke}
                      strokeOpacity={isCritical ? 0.78 : 0.42}
                      strokeWidth={isCritical ? 1.8 : 1.2}
                      strokeDasharray="3 5"
                      className={isCritical ? 'animate-route-flow' : undefined}
                      style={isCritical ? { ['--route-flow-duration' as string]: routeFlowDuration } : undefined}
                    />
                  ))}
                <g
                  transform={`translate(${alert.epicenter.x}, ${badgeY})`}
                  className={isCritical ? 'animate-failed-flash' : undefined}
                >
                  <rect
                    x="-92"
                    y="-11"
                    width="184"
                    height="22"
                    rx="5"
                    fill={badgeBg}
                    fillOpacity="0.94"
                    stroke={zoneStroke}
                    strokeWidth="1.2"
                  />
                  <text
                    x="0"
                    y="3.5"
                    textAnchor="middle"
                    fill={badgeText}
                    fontSize="9.5"
                    fontWeight="700"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {isCritical ? '▲ COLLISION' : '⚡ CONTENTION'} · {alert.shortChannel} ({alert.frequencyMhz} MHz)
                  </text>
                </g>
              </g>
            );
          })}

        {/* Conventional Mode Blocked Direct Cellular Attempt Indicator */}
        {showConventionalBlockedBeam && selectedDevObj && (() => {
          const pos = getDeviceCoords(selectedDevObj);
          const midX = pos.x + (towerCoords.x - pos.x) * 0.56;
          const midY = pos.y + (towerCoords.y - pos.y) * 0.56;
          return (
            <g>
              <line
                x1={pos.x}
                y1={pos.y}
                x2={midX}
                y2={midY}
                stroke="#f43f5e"
                strokeWidth="2"
                strokeDasharray="5 5"
                className="animate-route-flow"
                style={{ ['--route-flow-duration' as string]: routeFlowDuration }}
              />
              <g transform={`translate(${midX}, ${midY})`} className="animate-failed-flash">
                <rect x="-56" y="-11" width="112" height="22" rx="5" fill="#4c0519" stroke="#fb7185" strokeWidth="1.2" />
                <text x="0" y="3.5" textAnchor="middle" fill="#fda4af" fontSize="9.5" fontWeight="700" fontFamily="JetBrains Mono, monospace">
                  BLOCKED · NO SIGNAL
                </text>
              </g>
            </g>
          );
        })()}

        {/* Cellular Upstream Links (Gateways & Directly Connected Devices -> Tower -> Servers) */}
        {devices.map((d) => {
          if (!d.isActive || d.cellularState === 'NONE') return null;
          if (!tower.isActive && d.manualCellularOverride === 'AUTO') return null;
          const pos = getDeviceCoords(d);
          const isSelectedGw = highlightedRoute?.targetGatewayId === d.id && highlightedRoute.reachable;

          return (
            <g key={`cell-${d.id}`}>
              <line
                x1={pos.x}
                y1={pos.y}
                x2={towerCoords.x}
                y2={towerCoords.y}
                stroke={d.cellularState === 'STRONG' ? 'rgba(16, 185, 129, 0.35)' : 'rgba(245, 158, 11, 0.35)'}
                strokeWidth={isSelectedGw ? 2.5 : 1.2}
                strokeDasharray="4 4"
              />
              {d.gatewayCapable && d.gatewayEnabled && (
                <line
                  x1={towerCoords.x}
                  y1={towerCoords.y}
                  x2={SERVER_POS.TXN.x}
                  y2={SERVER_POS.TXN.y}
                  stroke={isSelectedGw ? '#22d3ee' : 'rgba(148, 163, 184, 0.25)'}
                  strokeWidth={isSelectedGw ? 2.8 : 1.2}
                  className={isSelectedGw && simulationRunning ? 'animate-route-flow' : undefined}
                  strokeDasharray={isSelectedGw ? '8 5' : undefined}
                  style={isSelectedGw ? { ['--route-flow-duration' as string]: routeFlowDuration } : undefined}
                />
              )}
            </g>
          );
        })}

        {/* Tower to Network Management Server link */}
        {tower.isActive && (
          <line
            x1={towerCoords.x}
            y1={towerCoords.y}
            x2={SERVER_POS.NMS.x}
            y2={SERVER_POS.NMS.y}
            stroke="rgba(148, 163, 184, 0.25)"
            strokeWidth="1.2"
            strokeDasharray="5 5"
          />
        )}

        {/* D2D Wireless Mesh Links */}
        {links.map((link) => {
          const src = devices.find((d) => d.id === link.sourceId);
          const dst = devices.find((d) => d.id === link.destinationId);
          if (!src || !dst) return null;
          const p1 = getDeviceCoords(src);
          const p2 = getDeviceCoords(dst);
          const isRouteEdge =
            communicationMode === 'COOPERATIVE' &&
            routeEdgeSet.has(`${link.sourceId}::${link.destinationId}`);

          if (!link.available || link.manualDisabled) {
            return (
              <line
                key={link.id}
                x1={p1.x}
                y1={p1.y}
                x2={p2.x}
                y2={p2.y}
                stroke="rgba(244, 63, 94, 0.45)"
                strokeWidth="1.5"
                strokeDasharray="3 5"
              />
            );
          }

          const terrainImpact = topologicalMapEnabled
            ? evaluateLinkTerrainImpact(p1, p2, DEFAULT_TERRAIN_ZONES, true)
            : null;
          const isTerrainObstructed = Boolean(terrainImpact?.obstructed);

          const baseLinkColor = isTerrainObstructed
            ? 'rgba(245, 158, 11, 0.62)'
            : link.linkQuality >= 75
            ? 'rgba(56, 189, 248, 0.42)'
            : 'rgba(245, 158, 11, 0.45)';

          return (
            <g key={link.id}>
              <line
                x1={p1.x}
                y1={p1.y}
                x2={p2.x}
                y2={p2.y}
                stroke={isRouteEdge ? 'rgba(34, 211, 238, 0.35)' : baseLinkColor}
                strokeWidth={isRouteEdge ? 5 : 1.6}
                strokeDasharray={!isRouteEdge && isTerrainObstructed ? '5 3' : undefined}
              />
              {simulationRunning && !isRouteEdge && (
                <line
                  x1={p1.x}
                  y1={p1.y}
                  x2={p2.x}
                  y2={p2.y}
                  stroke={
                    isTerrainObstructed
                      ? 'rgba(251, 191, 36, 0.65)'
                      : link.linkQuality >= 75
                      ? 'rgba(56, 189, 248, 0.55)'
                      : 'rgba(245, 158, 11, 0.55)'
                  }
                  strokeWidth="1.4"
                  strokeDasharray="3 11"
                  className="animate-link-heartbeat"
                  style={{ ['--heartbeat-duration' as string]: heartbeatDuration }}
                />
              )}
              {isRouteEdge && (
                <line
                  x1={p1.x}
                  y1={p1.y}
                  x2={p2.x}
                  y2={p2.y}
                  stroke="#22d3ee"
                  strokeWidth="2.6"
                  strokeDasharray="10 6"
                  className="animate-route-flow"
                  style={{ ['--route-flow-duration' as string]: routeFlowDuration }}
                />
              )}
              {isTerrainObstructed && terrainImpact && (
                <g transform={`translate(${(p1.x + p2.x) / 2}, ${(p1.y + p2.y) / 2 + (isRouteEdge ? 10 : 0)})`}>
                  <rect
                    x="-28"
                    y="-7.5"
                    width="56"
                    height="14"
                    rx="3"
                    fill="#020617"
                    fillOpacity="0.88"
                    stroke="#f59e0b"
                    strokeOpacity="0.6"
                    strokeWidth="0.9"
                  />
                  <text
                    x="0"
                    y="2.5"
                    textAnchor="middle"
                    fill="#fcd34d"
                    fontSize="8"
                    fontWeight="600"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    +{Math.round(terrainImpact.addedLatencyMs)}ms RF
                  </text>
                </g>
              )}
              {isRouteEdge && (
                <text
                  x={(p1.x + p2.x) / 2}
                  y={(p1.y + p2.y) / 2 - 8}
                  textAnchor="middle"
                  fill="#67e8f9"
                  fontSize="10"
                  fontWeight="600"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {link.latencyMs}ms
                </text>
              )}
            </g>
          );
        })}

        {/* Live Continuous Signal Transfers Layer (D2D Beacons, Route Probes, Cellular Uplinks & Core Sync) */}
        {showSignalTransfers &&
          signalFrames
            .filter((frame) => !(activePulseStep && frame.id.startsWith('SIG-TXN-')))
            .map((frame) => {
              const pFrom = getNodeXY(frame.fromNodeId) ?? frame.fromPos;
              const pTo = getNodeXY(frame.toNodeId) ?? frame.toPos;
              const eased = frame.progress < 0.5
                ? 4 * frame.progress * frame.progress * frame.progress
                : 1 - Math.pow(-2 * frame.progress + 2, 3) / 2;
              const tailT = Math.max(0, frame.progress - 0.16);
              const tailEased = tailT < 0.5
                ? 4 * tailT * tailT * tailT
                : 1 - Math.pow(-2 * tailT + 2, 3) / 2;
              const cx = pFrom.x + (pTo.x - pFrom.x) * eased;
              const cy = pFrom.y + (pTo.y - pFrom.y) * eased;
              const tx = pFrom.x + (pTo.x - pFrom.x) * tailEased;
              const ty = pFrom.y + (pTo.y - pFrom.y) * tailEased;

              const color =
                frame.status === 'BLOCKED'
                  ? '#fb7185'
                  : frame.status === 'ATTENUATED'
                  ? '#fbbf24'
                  : frame.kind === 'ROUTE_PROBE'
                  ? '#22d3ee'
                  : frame.kind === 'CELLULAR_UPLINK'
                  ? '#34d399'
                  : frame.kind === 'NMS_SYNC'
                  ? '#818cf8'
                  : '#38bdf8';

              const isPrimaryFlow = frame.isRoutePath || frame.kind === 'ROUTE_PROBE';

              return (
                <g key={frame.id} className="pointer-events-none">
                  <line
                    x1={tx}
                    y1={ty}
                    x2={cx}
                    y2={cy}
                    stroke={color}
                    strokeOpacity={isPrimaryFlow ? 0.85 : 0.65}
                    strokeWidth={isPrimaryFlow ? 3.2 : 2.1}
                    strokeLinecap="round"
                  />
                  <circle
                    cx={cx}
                    cy={cy}
                    r={isPrimaryFlow ? 7.5 : 5.5}
                    fill={color}
                    fillOpacity={0.24}
                  />
                  <circle
                    cx={cx}
                    cy={cy}
                    r={isPrimaryFlow ? 4.2 : 3}
                    fill={color}
                    stroke="#020617"
                    strokeWidth="1.2"
                  />
                  {isPrimaryFlow && frame.status !== 'BLOCKED' && (
                    <g transform={`translate(${cx}, ${cy - 13})`}>
                      <rect
                        x="-26"
                        y="-7"
                        width="52"
                        height="13"
                        rx="3"
                        fill="#020617"
                        fillOpacity="0.86"
                        stroke={color}
                        strokeOpacity="0.6"
                        strokeWidth="0.8"
                      />
                      <text
                        x="0"
                        y="2"
                        textAnchor="middle"
                        fill={color}
                        fontSize="7.5"
                        fontWeight="700"
                        fontFamily="JetBrains Mono, monospace"
                      >
                        {frame.bitrateKbps.toFixed(0)}kbps
                      </text>
                    </g>
                  )}
                </g>
              );
            })}

        {/* Completed-Hop Breadcrumb Trail during Transaction Replay */}
        {effectiveStepIndex >= 0 &&
          animatingSteps.slice(0, effectiveStepIndex).map((step) => {
            const pFrom = getNodeXY(step.fromNodeId);
            const pTo = getNodeXY(step.toNodeId);
            if (!pFrom || !pTo) return null;
            const trailColor =
              step.status === 'FAILED'
                ? '#fb7185'
                : step.direction === 'REQUEST'
                ? '#22d3ee'
                : '#34d399';
            return (
              <line
                key={`done-${step.id}`}
                x1={pFrom.x}
                y1={pFrom.y}
                x2={pTo.x}
                y2={pTo.y}
                stroke={trailColor}
                strokeOpacity={0.62}
                strokeWidth="3.5"
                strokeLinecap="round"
              />
            );
          })}

        {/* Animated Traveling Packet Comet + Transmit/Arrival Shockwaves */}
        {activePulseStep && pulseFrom && pulseTo && packetCoords && (() => {
          const packetColor =
            activePulseStep.status === 'FAILED'
              ? '#fb7185'
              : activePulseStep.direction === 'REQUEST'
              ? '#22d3ee'
              : '#34d399';
          const packetTag =
            activePulseStep.status === 'FAILED'
              ? 'ERR ✕'
              : activePulseStep.direction === 'REQUEST'
              ? 'REQ →'
              : '← ACK';

          const departWaveRadius = 15 + 16 * Math.min(1, effectiveProgress * 2.4);
          const departWaveOpacity = Math.max(0, 0.72 * (1 - effectiveProgress * 2.4));
          const arrivePhase = Math.max(0, (effectiveProgress - 0.65) / 0.35);
          const arriveWaveRadius = 16 + 22 * arrivePhase;
          const arriveWaveOpacity = effectiveProgress >= 0.65 ? Math.max(0, 0.85 * (1 - arrivePhase)) : 0;

          return (
            <g filter="url(#coopPacketGlow)">
              {/* Active Hop Track */}
              <line
                x1={pulseFrom.x}
                y1={pulseFrom.y}
                x2={pulseTo.x}
                y2={pulseTo.y}
                stroke={packetColor}
                strokeOpacity={0.38}
                strokeWidth="4"
              />
              {/* Departing Transmit Pulse at Source Node */}
              {departWaveOpacity > 0.02 && (
                <circle
                  cx={pulseFrom.x}
                  cy={pulseFrom.y}
                  r={departWaveRadius}
                  fill="none"
                  stroke={packetColor}
                  strokeWidth="2"
                  strokeOpacity={departWaveOpacity}
                />
              )}
              {/* Comet Tail */}
              <line
                x1={packetCoords.trailX}
                y1={packetCoords.trailY}
                x2={packetCoords.x}
                y2={packetCoords.y}
                stroke={packetColor}
                strokeWidth="5"
                strokeLinecap="round"
              />
              {/* Outer Packet Aura */}
              <circle cx={packetCoords.x} cy={packetCoords.y} r="13" fill={packetColor} fillOpacity={0.22} />
              {/* Core Packet Body */}
              <circle
                cx={packetCoords.x}
                cy={packetCoords.y}
                r="7"
                fill={packetColor}
                stroke="#0f172a"
                strokeWidth="2"
              />
              {/* Floating Direction + Latency Pill */}
              <g transform={`translate(${packetCoords.x}, ${packetCoords.y - 18})`}>
                <rect
                  x="-36"
                  y="-9"
                  width="72"
                  height="16"
                  rx="4"
                  fill="#020617"
                  fillOpacity="0.92"
                  stroke={packetColor}
                  strokeWidth="1"
                />
                <text
                  x="0"
                  y="2.5"
                  textAnchor="middle"
                  fill={packetColor}
                  fontSize="8.5"
                  fontWeight="700"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {packetTag} {activePulseStep.latencyMs}ms
                </text>
              </g>
              {/* Arrival Shockwave Ripple on Target Node */}
              {arriveWaveOpacity > 0.02 && (
                <circle
                  cx={pulseTo.x}
                  cy={pulseTo.y}
                  r={arriveWaveRadius}
                  fill="none"
                  stroke={packetColor}
                  strokeWidth="2.5"
                  strokeOpacity={arriveWaveOpacity}
                />
              )}
            </g>
          );
        })()}

        {/* Server Nodes */}
        {[SERVER_POS.TXN, SERVER_POS.NMS].map((srv) => {
          const isTxnPulse = srv.id === 'SRV-TXN' && isServerProcessing;
          const serverColor =
            activePulseStep?.direction === 'RESPONSE' && srv.id === 'SRV-TXN' ? '#34d399' : '#22d3ee';
          return (
            <g key={srv.id} transform={`translate(${srv.x}, ${srv.y})`}>
              {isTxnPulse && (
                <>
                  <rect
                    x="-55"
                    y="-33"
                    width="110"
                    height="66"
                    rx="12"
                    fill="none"
                    stroke={serverColor}
                    strokeWidth="2"
                    className="animate-node-halo"
                  />
                  <text
                    x="0"
                    y="-37"
                    textAnchor="middle"
                    fill={serverColor}
                    fontSize="9.5"
                    fontWeight="700"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {activePulseStep?.direction === 'RESPONSE' ? 'LEDGER SETTLED ✓' : 'SETTLING LEDGER…'}
                  </text>
                </>
              )}
              <rect
                x="-48"
                y="-26"
                width="96"
                height="52"
                rx="8"
                fill="#0f172a"
                stroke={isTxnPulse ? serverColor : srv.id === 'SRV-TXN' ? '#0ea5e9' : '#6366f1'}
                strokeOpacity={isTxnPulse ? 1 : 0.65}
                strokeWidth={isTxnPulse ? 2.5 : 1.5}
              />
              <text x="0" y="-4" textAnchor="middle" fill="#e2e8f0" fontSize="11" fontWeight="700">
                {srv.id}
              </text>
              <text x="0" y="13" textAnchor="middle" fill="#94a3b8" fontSize="9">
                {srv.id === 'SRV-TXN' ? 'MoMo Server' : 'Mgmt Server'}
              </text>
            </g>
          );
        })}

        {/* Cellular Tower Node */}
        <g
          transform={`translate(${towerCoords.x}, ${towerCoords.y})`}
          className={canDrag ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'}
          onPointerDown={(e) => {
            e.stopPropagation();
            onSelectTower();
            if (canDrag) setDraggingTarget({ kind: 'TOWER' });
          }}
        >
          <polygon
            points="0,-20 15,14 -15,14"
            fill={tower.isActive ? '#0f172a' : '#450a0a'}
            stroke={selectedTower ? '#22d3ee' : tower.isActive ? '#10b981' : '#ef4444'}
            strokeWidth={selectedTower ? 2.5 : 2}
          />
          <circle
            cx="0"
            cy="-22"
            r="4.5"
            fill={tower.isActive ? '#34d399' : '#ef4444'}
            className={tower.isActive ? 'animate-node-halo' : undefined}
          />
          <text x="0" y="29" textAnchor="middle" fill="#f8fafc" fontSize="11" fontWeight="600">
            {tower.name}
          </text>
        </g>

        {/* Virtual Device Nodes */}
        {devices.map((dev) => {
          const pos = getDeviceCoords(dev);
          const isSelected = selectedDeviceId === dev.id;
          const isOnRoute = communicationMode === 'COOPERATIVE' && highlightedRoute?.path.includes(dev.id);
          const isOrigin = highlightedRoute?.originDeviceId === dev.id;
          const isGatewayActive = dev.isActive && dev.gatewayCapable && dev.gatewayEnabled && dev.cellularState !== 'NONE';
          const isPulseEndpoint =
            activePulseStep && (activePulseStep.fromNodeId === dev.id || activePulseStep.toNodeId === dev.id);
          const isPulseReceiving = activePulseStep && activePulseStep.toNodeId === dev.id;

          let fill = '#0f172a';
          let stroke = '#475569';
          if (!dev.isActive) {
            fill = '#1e1b24';
            stroke = '#ef4444';
          } else if (isGatewayActive) {
            stroke = '#10b981';
          } else if (dev.cellularState === 'STRONG') {
            stroke = '#10b981';
          } else if (dev.cellularState === 'WEAK') {
            stroke = '#f59e0b';
          } else if (isOnRoute) {
            stroke = '#22d3ee';
          }

          const roleBadge =
            dev.role === 'AGENT'
              ? 'AG'
              : dev.role === 'GATEWAY'
              ? 'GW'
              : dev.role === 'RELAY'
              ? 'RL'
              : 'CU';

          const roleTextColor =
            dev.role === 'AGENT'
              ? '#fbbf24'
              : dev.role === 'GATEWAY'
              ? '#34d399'
              : dev.role === 'RELAY'
              ? '#38bdf8'
              : '#c4b5fd';

          const activeEndpointColor =
            activePulseStep?.status === 'FAILED'
              ? '#fb7185'
              : activePulseStep?.direction === 'RESPONSE'
              ? '#34d399'
              : '#22d3ee';

          const deviceCollision = showCollisionAlerts
            ? collisionAlerts.find((a) => a.nodeIds.includes(dev.id))
            : undefined;
          const deviceChannelSpec = FREQUENCY_CHANNELS[resolveDeviceChannel(dev, links, channelOverrides)];
          const batteryPct = getNodeBattery(dev);
          const batteryHealth = classifyBatteryHealth(batteryPct);
          const batteryColor = dev.isActive ? getBatteryColor(batteryPct) : '#64748b';
          const batteryFillW = Math.max(0, Math.min(14.4, (batteryPct / 100) * 14.4));
          const isNodeDraining =
            dev.isActive &&
            batteryPct > 0 &&
            (isHighActivity || burstNodeIds.includes(dev.id) || isPulseEndpoint);

          return (
            <g
              key={dev.id}
              transform={`translate(${pos.x}, ${pos.y})`}
              className={`${canDrag ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'} ${
                draggingTarget ? '' : 'transition-transform duration-300 ease-out'
              }`}
              onPointerDown={(e) => {
                e.stopPropagation();
                onSelectDevice(dev.id);
                if (canDrag) setDraggingTarget({ kind: 'DEVICE', id: dev.id });
              }}
            >
              {deviceCollision && deviceCollision.severity === 'COLLISION' && (
                <circle
                  r={29}
                  fill="none"
                  stroke="#fb7185"
                  strokeWidth="2"
                  strokeDasharray="3 3"
                  className="animate-failed-flash"
                />
              )}
              {(isSelected || isOnRoute || isPulseEndpoint) && (
                <circle
                  r={isPulseEndpoint ? 26 : 24}
                  fill="none"
                  stroke={
                    isPulseEndpoint
                      ? activeEndpointColor
                      : isOrigin
                      ? '#fbbf24'
                      : '#22d3ee'
                  }
                  strokeWidth={isPulseReceiving ? 2.5 : 2}
                  strokeDasharray={isSelected || isPulseEndpoint ? undefined : '4 3'}
                  className={isPulseEndpoint || isSelected ? 'animate-node-halo' : undefined}
                />
              )}
              <circle r="17" fill={fill} stroke={stroke} strokeWidth="2.5" />
              <text x="0" y="4" textAnchor="middle" fill={dev.isActive ? roleTextColor : '#fca5a5'} fontSize="10" fontWeight="700" fontFamily="JetBrains Mono, monospace">
                {roleBadge}
              </text>

              {/* Micro Battery Indicator (top-right node shoulder) */}
              <g
                transform="translate(13, -21)"
                className={batteryHealth === 'CRITICAL' && dev.isActive ? 'animate-failed-flash' : undefined}
              >
                <title>{`${dev.displayName} Battery: ${Math.round(batteryPct)}% (${batteryHealth})`}</title>
                <rect
                  x="0"
                  y="0"
                  width="18"
                  height="9"
                  rx="2"
                  fill="#020617"
                  fillOpacity="0.92"
                  stroke={
                    batteryHealth === 'CRITICAL' || batteryHealth === 'DEPLETED'
                      ? '#fb7185'
                      : isNodeDraining
                      ? '#38bdf8'
                      : '#64748b'
                  }
                  strokeWidth="1.2"
                />
                <rect
                  x="18.4"
                  y="2.3"
                  width="2"
                  height="4.4"
                  rx="0.7"
                  fill={
                    batteryHealth === 'CRITICAL' || batteryHealth === 'DEPLETED'
                      ? '#fb7185'
                      : isNodeDraining
                      ? '#38bdf8'
                      : '#64748b'
                  }
                />
                <rect
                  x="1.8"
                  y="1.8"
                  width={batteryFillW}
                  height="5.4"
                  rx="1"
                  fill={batteryColor}
                  style={{ transition: 'width 260ms ease, fill 260ms ease' }}
                />
                {isNodeDraining && (
                  <path
                    d="M 22.5 2.5 L 25 6 L 27.5 2.5"
                    fill="none"
                    stroke="#fbbf24"
                    strokeWidth="1.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                )}
              </g>

              <text x="0" y="31" textAnchor="middle" fill="#e2e8f0" fontSize="11" fontWeight="500">
                {dev.displayName}
              </text>
              <text
                x="0"
                y="43"
                textAnchor="middle"
                fill={
                  !dev.isActive
                    ? '#fca5a5'
                    : deviceCollision?.severity === 'COLLISION' || batteryHealth === 'CRITICAL'
                    ? '#fda4af'
                    : batteryHealth === 'MODERATE'
                    ? '#fcd34d'
                    : '#94a3b8'
                }
                fontSize="9"
                fontFamily="JetBrains Mono, monospace"
              >
                {dev.isActive
                  ? `${dev.cellularState} · ${Math.round(batteryPct)}%${batteryHealth === 'CRITICAL' ? ' LOW' : ''}${
                      showCollisionAlerts ? ` · ${deviceChannelSpec.shortLabel}` : ''
                    }`
                  : batteryPct <= 0
                  ? 'DEPLETED · 0%'
                  : 'OFFLINE'}
              </text>
            </g>
          );
        })}
      </svg>

      {/* Live Hop Narrative & Playback Scrubber Bar */}
      <div className="px-4 py-2.5 bg-slate-900/95 border-t border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <Activity
            className={`w-4 h-4 shrink-0 ${
              animationPhase === 'HOP_FAILED'
                ? 'text-rose-400'
                : animationPhase === 'RETURNING_ACK' || animationPhase === 'COMPLETED'
                ? 'text-emerald-400'
                : animationPhase === 'TRANSMITTING_REQUEST' || animationPhase === 'SERVER_SETTLING'
                ? 'text-cyan-400'
                : 'text-slate-400'
            }`}
          />
          <span
            className={`text-xs font-medium leading-snug ${
              animationPhase === 'HOP_FAILED'
                ? 'text-rose-300'
                : animationPhase === 'RETURNING_ACK'
                ? 'text-emerald-300'
                : animationPhase === 'TRANSMITTING_REQUEST' || animationPhase === 'SERVER_SETTLING'
                ? 'text-cyan-200'
                : 'text-slate-300'
            }`}
          >
            {hopNarrative}
          </span>
        </div>

        {animatingSteps.length > 0 && onReplayFlow && (
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={onReplayFlow}
              title="Replay animated packet journey from Hop 1"
              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-md bg-cyan-600 hover:bg-cyan-500 text-white transition-colors whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3 h-3 shrink-0" />
              <span>Replay Flow</span>
            </button>

            {onTogglePlayFlow && (
              <button
                type="button"
                onClick={onTogglePlayFlow}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border border-slate-700 text-slate-200 hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
              >
                {isPlayingFlow ? (
                  <>
                    <Pause className="w-3 h-3 shrink-0" />
                    <span>Pause</span>
                  </>
                ) : (
                  <>
                    <Play className="w-3 h-3 shrink-0" />
                    <span>Play</span>
                  </>
                )}
              </button>
            )}

            {onStepFlow && (
              <button
                type="button"
                onClick={onStepFlow}
                title="Advance one hop at a time"
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border border-slate-700 text-slate-200 hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
              >
                <SkipForward className="w-3 h-3 shrink-0" />
                <span>Next Hop</span>
              </button>
            )}

            {onToggleLoopFlow && (
              <button
                type="button"
                onClick={onToggleLoopFlow}
                aria-pressed={loopFlow}
                title="Continuously loop packet flow animation"
                className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                  loopFlow
                    ? 'bg-emerald-600/20 border-emerald-500/50 text-emerald-300'
                    : 'border-slate-700 text-slate-400 hover:text-slate-200 hover:bg-slate-800'
                }`}
              >
                <Repeat className="w-3 h-3 shrink-0" />
                <span>Loop</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Canvas Legend */}
      <div className="px-4 py-2 bg-slate-900 border-t border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-300">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
          <span>AG Agent · CU Customer · RL Relay · GW Gateway</span>
          <span className="text-emerald-400">Green: Strong / Return ACK</span>
          <span className="text-amber-400">Amber: Weak Signal</span>
          <span className="text-cyan-400">Cyan: D2D Mesh / Request Flow</span>
          <span className="text-rose-400">Red Dashed: Blocked / Failed Link</span>
          <span className="text-slate-300">Battery: ≥50% Green · 20–49% Amber · &lt;20% Red</span>
          {showSignalTransfers && (
            <span className="text-sky-300">Pulses: Cyan = Route · Sky = D2D Beacon · Emerald = LTE Uplink</span>
          )}
          {topologicalMapEnabled && (
            <span className="text-amber-300">Terrain: Amber Contours = Hills · Green Stipple = Canopy</span>
          )}
        </div>
        {heatmapVisible && (() => {
          const summary = computeTransactionDensityPoints(transactions, devices, heatmapScope);
          return (
            <div className="flex items-center gap-2.5 text-[11px] font-mono">
              <span className="text-slate-400">Density:</span>
              <span className="text-cyan-300">Low</span>
              <span
                className="w-20 h-2 rounded-sm inline-block border border-slate-700"
                style={{
                  background: 'linear-gradient(90deg, rgba(6,182,212,0.5) 0%, rgba(245,158,11,0.8) 55%, rgba(239,68,68,0.95) 100%)',
                }}
                aria-hidden="true"
              />
              <span className="text-rose-400">High</span>
              <span className="text-slate-400">·</span>
              <span className="text-slate-200">
                {summary.totalSamples === 0
                  ? '0 txns recorded'
                  : `Hotspot: ${summary.hotspotDeviceName} (${summary.hotspotHits} hits)`}
              </span>
            </div>
          );
        })()}
      </div>
    </div>
  );
}
