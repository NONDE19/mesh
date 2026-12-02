export type UserRole = 'ADMIN' | 'AGENT' | 'CUSTOMER' | 'OPERATOR';

export type DeviceRole = 'CUSTOMER' | 'AGENT' | 'RELAY' | 'GATEWAY' | 'MONITOR';

export type CellularState = 'STRONG' | 'WEAK' | 'NONE';

export type RoutingMode = 'BFS_SHORTEST_HOP' | 'DIJKSTRA_WEIGHTED';

export type CommunicationMode = 'CONVENTIONAL' | 'COOPERATIVE';

export type TransactionType =
  | 'CASH_DEPOSIT'
  | 'CASH_WITHDRAWAL'
  | 'C2C_TRANSFER'
  | 'BALANCE_ENQUIRY'
  | 'FLOAT_ENQUIRY'
  | 'BILL_PAYMENT';

export type TransactionStatus =
  | 'CREATED'
  | 'QUEUED'
  | 'NOT_SUBMITTED'
  | 'FORWARDING'
  | 'SUBMITTED'
  | 'PROCESSING'
  | 'CONFIRMED'
  | 'DECLINED'
  | 'PENDING'
  | 'FAILED'
  | 'EXPIRED';

export type MessageType =
  | 'TRANSACTION_REQUEST'
  | 'TRANSACTION_RESPONSE'
  | 'DEVICE_STATUS_REPORT'
  | 'NEIGHBOUR_REPORT'
  | 'GATEWAY_REPORT'
  | 'ROUTING_UPDATE'
  | 'NETWORK_EVENT'
  | 'ACKNOWLEDGEMENT';

export type MessageStatus =
  | 'CREATED'
  | 'QUEUED'
  | 'FORWARDING'
  | 'DELIVERED'
  | 'ACKNOWLEDGED'
  | 'FAILED'
  | 'EXPIRED'
  | 'DROPPED_DUPLICATE';

export type EventSeverity = 'INFO' | 'SUCCESS' | 'WARNING' | 'ERROR';

export interface UserProfile {
  id: string;
  email: string;
  fullName: string;
  phoneNumber: string;
  role: UserRole;
  isActive: boolean;
  walletBalance: number;
  agentFloat: number;
  deviceId: string | null;
  createdAt: string;
}

export interface Tower {
  id: string;
  name: string;
  x: number;
  y: number;
  coverageRadius: number;
  isActive: boolean;
  updatedAt: string;
}

export interface VirtualDevice {
  id: string;
  userId: string | null;
  displayName: string;
  role: DeviceRole;
  deviceType: string;
  x: number;
  y: number;
  cellularSignalStrength: number; // 0 to 100
  cellularState: CellularState;
  manualCellularOverride: CellularState | 'AUTO';
  isActive: boolean;
  wirelessRange: number;
  battery: number; // 0 to 100
  batteryLevel: number; // 0 to 100 (legacy alias kept in sync)
  relayCapable: boolean;
  relayAvailable: boolean;
  gatewayCapable: boolean;
  gatewayEnabled: boolean;
  gatewayLatencyMs: number;
  gatewayCapacity: number;
  gatewayLoad: number;
  gatewayReliability: number; // 0 to 1
  discoveredNeighbours: string[];
  currentRoute: string[];
  currentActivity: string | null;
  status: 'ONLINE' | 'OFFLINE' | 'DEGRADED';
  lastSeenAt: string;
}

export interface WirelessLink {
  id: string;
  sourceId: string;
  destinationId: string;
  distance: number;
  effectiveRange: number;
  linkQuality: number; // 0 to 100
  available: boolean;
  manualDisabled: boolean;
  latencyMs: number;
  deliveryProbability: number; // 0 to 1
  cost: number;
  linkType: 'D2D_WIFI' | 'D2D_BLE';
  updatedAt: string;
}

export interface RouteCalculationResult {
  originDeviceId: string;
  targetGatewayId: string | null;
  path: string[]; // [origin, ..., gateway]
  hopCount: number;
  totalCost: number;
  estimatedLatencyMs: number;
  reachable: boolean;
  mode: RoutingMode;
  discoverySource: 'DIRECT_CELLULAR' | 'LOCAL_NEIGHBOUR' | 'SERVER_ASSISTED' | 'UNREACHABLE';
  reason?: string;
}

export interface MessageForwardingStep {
  id: string;
  messageId: string;
  transactionId: string;
  direction: 'REQUEST' | 'RESPONSE';
  stepOrder: number;
  fromNodeId: string;
  toNodeId: string;
  status: 'SENT' | 'DELIVERED' | 'FAILED' | 'RETRIED';
  latencyMs: number;
  note: string;
  timestamp: string;
}

export interface NetworkMessage {
  id: string;
  transactionId: string;
  originDeviceId: string;
  destinationId: string;
  messageType: MessageType;
  direction: 'REQUEST' | 'RESPONSE';
  hopLimit: number;
  currentHop: number;
  routePath: string[];
  visitedNodes: string[];
  status: MessageStatus;
  retryCount: number;
  createdAt: string;
  expiresAt: string;
}

export interface TransactionRecord {
  id: string;
  idempotencyKey: string;
  type: TransactionType;
  mode: CommunicationMode;
  routingMode: RoutingMode;
  originDeviceId: string;
  originUserId: string;
  counterpartyUserId: string | null;
  counterpartyAccount: string | null;
  amount: number;
  status: TransactionStatus;
  routePath: string[];
  responsePath: string[];
  hopCount: number;
  gatewayId: string | null;
  estimatedLatencyMs: number;
  actualLatencyMs: number | null;
  serverProcessingMs: number | null;
  retryCount: number;
  duplicateAttempts: number;
  failureReason: string | null;
  responseInterrupted: boolean;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export interface LedgerEntry {
  id: string;
  transactionId: string;
  accountType: 'CUSTOMER_WALLET' | 'AGENT_FLOAT' | 'BILLER';
  userId: string;
  entryType: 'DEBIT' | 'CREDIT';
  amount: number;
  balanceAfter: number;
  description: string;
  createdAt: string;
}

export interface NetworkEvent {
  id: string;
  eventType: string;
  severity: EventSeverity;
  deviceId: string | null;
  transactionId: string | null;
  description: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export type SimulationSpeed = 0.5 | 1 | 2 | 5 | 10 | 20;

export interface SimulationConfig {
  speed: SimulationSpeed;
  routingMode: RoutingMode;
  communicationMode: CommunicationMode;
  hopLimit: number;
  messageRetryLimit: number;
  messageExpiryMs: number;
  congestionFactor: number; // 0 to 1
  seed: number;
  dropNextResponse: boolean; // Used for Scenario 14 / Demo 5 lost confirmation
  topologicalMapEnabled: boolean; // Simulates hills & vegetation signal obstructions
}

export interface SimulationState {
  running: boolean;
  paused: boolean;
  tickCount: number;
  activeScenarioId: string | null;
  config: SimulationConfig;
  tower: Tower;
  devices: VirtualDevice[];
  links: WirelessLink[];
  activeTransmissions: Array<{
    transactionId: string;
    direction: 'REQUEST' | 'RESPONSE';
    path: string[];
    currentIndex: number;
    status: TransactionStatus;
    startedAt: string;
  }>;
}

export interface ScenarioDefinition {
  id: string;
  number: number;
  title: string;
  category: string;
  description: string;
  expectedOutcome: string;
  recommendedMode: CommunicationMode;
}

export interface CalculatedMetrics {
  simulatedNotice: string;
  transactions: {
    totalInitiated: number;
    confirmed: number;
    declined: number;
    pending: number;
    failed: number;
    notSubmitted: number;
    successRate: number;
    avgCompletionMs: number;
    medianCompletionMs: number;
    deliveryRate: number;
  };
  network: {
    totalDevices: number;
    activeDevices: number;
    connectedDirectly: number;
    disconnectedFromTower: number;
    relayCapableDevices: number;
    activeGateways: number;
    activeLinks: number;
    failedLinks: number;
    reachableCooperatively: number;
    networkAvailabilityPct: number;
    messageDeliveryRatio: number;
  };
  routing: {
    avgHopCount: number;
    maxHopCount: number;
    routeFailureCount: number;
    routeRecoverySuccessCount: number;
    routeRecoveryRate: number;
  };
  coverageExtension: {
    directReachableCount: number;
    beyondDirectCount: number;
    cooperativeReachableCount: number;
    extensionGainPct: number;
  };
  relayLoad: Array<{
    deviceId: string;
    displayName: string;
    forwardedMessages: number;
    batteryLevel: number;
    dependentDevices: number;
  }>;
  modeComparison: {
    conventional: ModeMetricsSummary;
    cooperative: ModeMetricsSummary;
  };
}

export interface ModeMetricsSummary {
  initiated: number;
  confirmed: number;
  pending: number;
  failedOrNotSubmitted: number;
  successRate: number;
  avgCompletionMs: number;
  avgHopCount: number;
  messageDeliveryRatio: number;
}

export interface TrialComparisonRow {
  id: string;
  scenarioId: string;
  scenarioTitle: string;
  seed: number;
  trialsCount: number;
  conventional: ModeMetricsSummary & { coverageExtensionPct: number; routeRecoveryRate: number };
  cooperative: ModeMetricsSummary & { coverageExtensionPct: number; routeRecoveryRate: number };
  createdAt: string;
}
