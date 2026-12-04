# CoopMesh — Technical Documentation & Hackathon Presentation Guide

**Title:** Server-Assisted Cooperative Wireless Mesh Network for Mobile Money Transactions in Rural Areas  
**Tagline:** *Connecting communities through cooperation.*  
**Notice:** **SIMULATED DATA — NOT REAL MOBILE NETWORK OR MOBILE MONEY PROVIDER DATA.**

---

## Chapter 1: Introduction

### 1.1 Background & Problem Statement
Mobile money services are a cornerstone of financial inclusion in rural Zambia. However, conventional mobile money applications assume every handset has direct cellular tower connectivity to reach the operator's transaction server. In remote communities, weak signal zones, tower outages, and out-of-coverage pockets force agents and customers to walk long distances or abandon transactions altogether.

### 1.2 Aim & Objectives
CoopMesh demonstrates a **server-assisted cooperative wireless mesh network** proof-of-concept in which disconnected mobile money devices forward encrypted-style transaction envelopes across neighbouring devices (single-hop or multi-hop D2D wireless links) to reach an active gateway device with upstream cellular connectivity.

### 1.3 Scope & Explicit Limitations
- **Included:** Virtual cellular tower coverage model, dynamic D2D wireless links, local neighbour discovery, BFS shortest-hop and Dijkstra weighted routing, dynamic route recovery, simulated ZMW mobile money wallets & agent floats, atomic SQLite double-entry ledger, idempotency protection, 14 predefined scenarios, and analytics comparisons.
- **Excluded (Limitations):** CoopMesh is a logical software simulation. It does not connect to live MTN, Airtel, or Zamtel systems, does not process real currency, does not control physical telecom towers, and models radio range using simplified Euclidean geometry rather than real RF propagation.

---

## Chapter 2: System Analysis & Design

### 2.1 Five-Layer Modular Architecture
1. **Layer 1 — Mobile Money Application (`src/pages/MobileMoneyPage.tsx`)**: Role-aware UI for Agents, Customers, Operators, and Administrators supporting cash deposits, cash withdrawals, C2C transfers, bill payments, and enquiries.
2. **Layer 2 — Cooperative Connectivity Engine (`server/network/`)**: Pairwise D2D link builder, local neighbour discovery (requiring zero central server connectivity for initial hop discovery), message queues, hop limits, loop suppression, and route recovery.
3. **Layer 3 — Network Management Server (`server/simulation/`)**: Authoritative simulation clock, device/gateway registries, and server-assisted Dijkstra weighted route coordination delivered strictly through reachable paths.
4. **Layer 4 — Mobile Money Transaction Server (`server/finance/transactionServer.ts`)**: Route-independent financial core executing SQLite `BEGIN IMMEDIATE` ACID transactions, double-entry ledger accounting, and idempotency verification.
5. **Layer 5 — Monitoring & Analytics (`server/analytics/`)**: Real-time Socket.IO topology synchronization, live request/response step traces, network event logs, and seeded trial comparison matrices.

### 2.2 User Roles & Backend RBAC
- **System Administrator (`ADMIN`):** Full user, wallet, float, device, simulation, and reset authority.
- **Mobile Money Agent (`AGENT`):** Float management, customer cash deposits/withdrawals, and mesh transaction initiation.
- **Customer (`CUSTOMER`):** Personal wallet balance, P2P transfers, withdrawal requests, and history.
- **Network Operator / Analyst (`OPERATOR`):** Topology control, tower/gateway/link fault injection, scenario execution, and analytics.

Agents and customers may permanently delete a transaction they participated in once it is at least seven days old. The transaction, ledger entries, forwarding records, and transaction-linked network events are removed; account balances are not changed, a minimal deletion audit entry is retained, and its idempotency key remains blocked from reuse. Either participant's deletion removes the record for both. Simulator signal, graph, throughput-history, and transaction-trace details start collapsed for every role.

---

## Chapter 3: Implementation

- **Full-Stack Runtime:** Node.js, Express, Socket.IO, TypeScript, React 19, Vite, Tailwind CSS v4, Recharts.
- **Relational Database:** SQLite (`better-sqlite3` in WAL mode with foreign keys enabled) storing 20+ normalized tables including `users`, `wallets`, `agent_floats`, `towers`, `devices`, `network_links`, `neighbour_tables`, `gateways`, `transactions`, `ledger_entries`, `idempotency_records`, `messages`, `message_forwarding_history`, and `network_events`.
- **Routing Algorithms:**
  - *Mode A (BFS):* Breadth-First Search minimizing wireless hop count to any viable gateway.
  - *Mode B (Dijkstra):* Non-negative composite weights factoring link quality, latency, device battery, congestion factor, and gateway reliability/load.
- **Financial & Security Safeguards:** `bcryptjs` password hashing, signed JWT Bearer authentication, Zod request validation, rate limiting, ownership enforcement, and idempotent status recovery for interrupted return confirmations (`PENDING` → `CONFIRMED`).

---

## Chapter 4: Testing & Evaluation

Automated Vitest verification (`tests/coopmesh.test.ts`) validates Euclidean cellular coverage transitions, D2D neighbour discovery, BFS & Dijkstra routing, truthful Conventional-mode failure outside coverage, single-hop & multi-hop Cooperative delivery, dynamic relay/gateway failover, lost-response `PENDING` status recovery, duplicate transaction suppression, age- and ownership-checked transaction deletion, idempotency-key tombstones, and insufficient balance/float rejections.

---

## Chapter 5: Conclusion & Future Development

CoopMesh confirms that cooperative multi-hop relaying can logically extend transaction reachability to rural devices outside direct cellular coverage without compromising financial ledger integrity. Future real-world research directions include Wi-Fi Direct / BLE peer discovery, OS background relay permissions, end-to-end authenticated encryption (X25519 + AES-GCM), battery impact trials, and telecom/central-bank regulatory sandboxing.

---

## Hackathon Presentation Demo Script (6 Steps)

1. **Conventional Failure:** Open *Network Simulator* → Click *Hackathon Demo Mode* → Run **Demo 1** (Agent A outside coverage fails truthfully in Conventional mode).
2. **Single-Hop Success:** Run **Demo 2** (Agent A relays 1 hop through Gateway E → confirmed).
3. **Multi-Hop Success:** Run **Demo 3** (Agent A → Relay C → Gateway E → Server, then confirmation returns hop-by-hop).
4. **Relay Unavailable — Alternate Route:** Run **Demo 4** (Relay C is already offline when the request starts; show route selection via Relay D → Gateway F). This demonstrates choosing an available path around an offline relay, not recovery from a failure during an in-progress transaction.
5. **Lost Confirmation & Duplicate Guard:** Run **Demo 5** (server commits, return path drops → `PENDING`; click *Recover Status* / *Resubmit ID* → confirmed with zero double-debit).
6. **Comparison Analytics:** Open *Performance Analytics* → Run seeded comparison trials (`Seed 2026`, `15 trials`) and inspect Conventional vs Cooperative success rate and coverage extension.
