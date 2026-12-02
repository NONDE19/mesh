import {
  MessageForwardingStep,
  TransactionRecord,
  VirtualDevice,
} from '../types/coopmesh';

export type AnimationPhase =
  | 'IDLE'
  | 'TRANSMITTING_REQUEST'
  | 'SERVER_SETTLING'
  | 'RETURNING_ACK'
  | 'HOP_FAILED'
  | 'COMPLETED';

export function easeInOutCubic(t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  return clamped < 0.5
    ? 4 * clamped * clamped * clamped
    : 1 - Math.pow(-2 * clamped + 2, 3) / 2;
}

export function computePacketCoordinates(
  from: { x: number; y: number },
  to: { x: number; y: number },
  rawProgress: number
): {
  x: number;
  y: number;
  trailX: number;
  trailY: number;
  easedProgress: number;
} {
  const eased = easeInOutCubic(rawProgress);
  const trailEased = easeInOutCubic(Math.max(0, rawProgress - 0.24));
  return {
    x: from.x + (to.x - from.x) * eased,
    y: from.y + (to.y - from.y) * eased,
    trailX: from.x + (to.x - from.x) * trailEased,
    trailY: from.y + (to.y - from.y) * trailEased,
    easedProgress: eased,
  };
}

export function classifyAnimationPhase(
  step: MessageForwardingStep | null,
  transaction: TransactionRecord | null
): AnimationPhase {
  if (!step) {
    return transaction ? 'COMPLETED' : 'IDLE';
  }
  if (step.status === 'FAILED') {
    return 'HOP_FAILED';
  }
  if (step.direction === 'REQUEST' && step.toNodeId === 'SRV-TXN') {
    return 'SERVER_SETTLING';
  }
  if (step.direction === 'REQUEST') {
    return 'TRANSMITTING_REQUEST';
  }
  return 'RETURNING_ACK';
}

export function resolveNodeDisplayName(
  nodeId: string,
  devices: VirtualDevice[]
): string {
  if (nodeId === 'SRV-TXN') return 'MoMo Transaction Server';
  if (nodeId === 'SRV-NMS') return 'Network Mgmt Server';
  if (nodeId === 'TOWER-1') return 'Cellular Tower';
  const match = devices.find((d) => d.id === nodeId);
  return match ? match.displayName : nodeId;
}

export function formatHopExplanation(
  step: MessageForwardingStep | null,
  stepIndex: number,
  totalSteps: number,
  devices: VirtualDevice[],
  transaction: TransactionRecord | null
): string {
  if (!step) {
    if (!transaction) {
      return 'Send a transaction or pick a scenario to watch packets travel hop-by-hop across the mesh.';
    }
    if (transaction.status === 'CONFIRMED') {
      return `Transaction ${transaction.id} settled in ${transaction.actualLatencyMs ?? transaction.estimatedLatencyMs} ms across ${transaction.hopCount} wireless hop${transaction.hopCount === 1 ? '' : 's'}.`;
    }
    if (transaction.status === 'PENDING') {
      return `Transaction ${transaction.id} processed on server, but return confirmation was interrupted — origin awaits idempotent recovery.`;
    }
    return transaction.failureReason || `Transaction ${transaction.id} ended with status ${transaction.status}.`;
  }

  const fromName = resolveNodeDisplayName(step.fromNodeId, devices);
  const toName = resolveNodeDisplayName(step.toNodeId, devices);
  const hopLabel = `Hop ${stepIndex + 1}/${totalSteps}`;

  if (step.status === 'FAILED') {
    return `${hopLabel} Blocked: ${fromName} → ${toName} failed (${step.note}).`;
  }

  if (step.direction === 'REQUEST') {
    if (step.toNodeId === 'SRV-TXN') {
      return `${hopLabel} Uplinking: ${fromName} delivers MoMo payload to Transaction Server (${step.latencyMs} ms) for atomic ledger settlement.`;
    }
    return `${hopLabel} Relaying Request: ${fromName} forwards packet via D2D mesh to ${toName} (${step.latencyMs} ms).`;
  }

  if (step.fromNodeId === 'SRV-TXN') {
    return `${hopLabel} Returning Confirmation: Server sends signed receipt to ${toName} (${step.latencyMs} ms).`;
  }
  return `${hopLabel} Returning Confirmation: ${fromName} relays confirmation back toward ${toName} (${step.latencyMs} ms).`;
}
