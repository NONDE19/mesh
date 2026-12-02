import { useEffect, useRef } from 'react';
import cytoscape from 'cytoscape';
import type { WirelessLink, Tower, VirtualDevice } from '../types/coopmesh';

interface CytoscapeTopologyProps {
  tower: Tower;
  devices: VirtualDevice[];
  links: WirelessLink[];
  highlightedRoute: string[];
}

export function CytoscapeTopology({
  tower,
  devices,
  links,
  highlightedRoute,
}: CytoscapeTopologyProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const cyRef = useRef<cytoscape.Core | null>(null);

  useEffect(() => {
    if (!containerRef.current) return;

    const elements: cytoscape.ElementDefinition[] = [
      {
        data: { id: 'TX_SERVER', label: 'Transaction Server', type: 'server' },
        position: { x: 80, y: 180 },
      },
      {
        data: { id: 'MGMT_SERVER', label: 'Network Mgmt Server', type: 'server' },
        position: { x: 80, y: 90 },
      },
    ];

    for (const d of devices) {
      elements.push({
        data: {
          id: d.id,
          label: `${d.displayName}\n(${d.cellularState})`,
          type: !d.isActive
            ? 'inactive'
            : d.gatewayEnabled && d.cellularState !== 'NONE' && tower.isActive
              ? 'gateway'
              : d.role.toLowerCase(),
          inRoute: highlightedRoute.includes(d.id) ? 'yes' : 'no',
        },
        position: { x: d.x, y: d.y },
      });

      if (d.isActive && tower.isActive && d.cellularState !== 'NONE' && d.gatewayEnabled) {
        elements.push({
          data: {
            id: `up-${d.id}`,
            source: d.id,
            target: 'TX_SERVER',
            kind: 'upstream',
            inRoute: highlightedRoute[highlightedRoute.length - 1] === d.id ? 'yes' : 'no',
          },
        });
      }
    }

    for (const l of links) {
      let inRoute = false;
      for (let i = 0; i < highlightedRoute.length - 1; i++) {
        const a = highlightedRoute[i];
        const b = highlightedRoute[i + 1];
        if ((a === l.sourceId && b === l.destinationId) || (b === l.sourceId && a === l.destinationId)) {
          inRoute = true;
          break;
        }
      }
      elements.push({
        data: {
          id: l.id,
          source: l.sourceId,
          target: l.destinationId,
          kind: l.available && !l.manualDisabled ? 'd2d' : 'failed',
          inRoute: inRoute ? 'yes' : 'no',
          label: `${l.latencyMs}ms`,
        },
      });
    }

    if (cyRef.current) {
      cyRef.current.destroy();
    }

    const cy = cytoscape({
      container: containerRef.current,
      elements,
      layout: { name: 'preset' },
      style: [
        {
          selector: 'node',
          style: {
            'background-color': '#1e293b',
            'border-color': '#38bdf8',
            'border-width': 2,
            label: 'data(label)',
            color: '#e2e8f0',
            'font-size': '10px',
            'text-valign': 'bottom',
            'text-margin-y': 6,
            'text-wrap': 'wrap',
            width: 30,
            height: 30,
          },
        },
        {
          selector: 'node[type = "server"]',
          style: {
            shape: 'round-rectangle',
            'background-color': '#0f172a',
            'border-color': '#10b981',
            width: 44,
            height: 32,
          },
        },
        {
          selector: 'node[type = "gateway"]',
          style: {
            'background-color': '#065f46',
            'border-color': '#34d399',
          },
        },
        {
          selector: 'node[type = "inactive"]',
          style: {
            'background-color': '#334155',
            'border-color': '#64748b',
            opacity: 0.55,
          },
        },
        {
          selector: 'node[inRoute = "yes"]',
          style: {
            'border-color': '#34d399',
            'border-width': 3.5,
          },
        },
        {
          selector: 'edge',
          style: {
            width: 2,
            'line-color': '#06b6d4',
            'curve-style': 'bezier',
            label: 'data(label)',
            color: '#94a3b8',
            'font-size': '9px',
          },
        },
        {
          selector: 'edge[kind = "upstream"]',
          style: {
            'line-style': 'dashed',
            'line-color': '#38bdf8',
          },
        },
        {
          selector: 'edge[kind = "failed"]',
          style: {
            'line-style': 'dotted',
            'line-color': '#f43f5e',
          },
        },
        {
          selector: 'edge[inRoute = "yes"]',
          style: {
            width: 3.5,
            'line-color': '#34d399',
          },
        },
      ],
    });

    cy.fit(undefined, 28);
    cyRef.current = cy;

    return () => {
      cy.destroy();
      cyRef.current = null;
    };
  }, [tower, devices, links, highlightedRoute]);

  return (
    <div
      ref={containerRef}
      className="w-full h-[380px] bg-slate-950 rounded-xl border border-slate-800"
    />
  );
}
