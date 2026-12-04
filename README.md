# CoopMesh

CoopMesh is a full-stack simulation of a cooperative wireless mesh network for mobile-money transactions in rural areas. It demonstrates how devices could relay transaction messages across nearby nodes to reach a network gateway.

> **Simulation only:** CoopMesh does not connect to real cellular networks, mobile-money providers, or process real money. All network activity, users, wallets, and transactions are simulated.

## Features

- Interactive network simulator with coverage, device links, gateways, and mesh routes.
- Conventional and cooperative transaction flows, including multi-hop forwarding and route recovery.
- Simulated wallets, agent floats, and transaction history.
- Role-based experiences for Administrators, Agents, Customers, and Network Operators.
- Analytics, predefined scenarios, and live updates through Socket.IO.
- SQLite persistence for local development.

## Requirements

- [Bun](https://bun.sh/) with support for the committed `bun.lock` lockfile.
- On Windows, if the native `better-sqlite3` dependency fails to install, install the Visual Studio C++ Build Tools and retry.

## Run locally

```bash
git clone https://github.com/NONDE19/mesh.git
cd mesh
bun install --frozen-lockfile
bun run dev
```

Open [http://localhost:3000](http://localhost:3000). The server also exposes a health check at `http://localhost:3000/api/health`.

The development login page provides demo-role sign-in buttons. Demo login is disabled when `NODE_ENV=production`.

## Deploy online with Render

The repository includes a Render Blueprint (`render.yaml`) for deploying CoopMesh as a free web service. It builds the frontend and runs the API and Socket.IO server.

1. Push the repository to GitHub.
2. In Render, create a new **Blueprint** and connect the repository.
3. Select the Free instance plan if Render asks you to confirm it.
4. Deploy and wait for the `/api/health` check to pass. Render provides the public `onrender.com` URL.

The sign-in page is public, and anyone can register a customer account. The initial seeded accounts share the generated `DEMO_ACCOUNT_PASSCODE`; use it only for the administrator account and **never share it**. Keep the generated `JWT_SECRET` and `DEMO_ACCOUNT_PASSCODE` private in Render's environment settings.

**Free-tier limitation:** Render Free services spin down after 15 minutes without traffic, and their filesystem is temporary. CoopMesh's SQLite database—including accounts, transactions, and simulation changes—can be lost after a spin-down, restart, or redeploy. The service may also take about a minute to wake up. This setup is for a no-cost shared demo, not durable production use.

## Useful commands

```bash
bun run dev       # Start the app in development mode
bun run test      # Run the test suite
bun run lint      # Run the TypeScript check
bun run build     # Build the production frontend
bun run preview   # Preview the production frontend build
```

## Configuration

No environment file is required for local development. The server defaults to port `3000` and creates its SQLite database at `data/coopmesh.db`.

| Variable | Purpose |
| --- | --- |
| `PORT` | Server port; defaults to `3000`. |
| `DB_PATH` | SQLite database location; defaults to `./data/coopmesh.db`. |
| `JWT_SECRET` | Optional signing secret. Set a value of at least 16 characters for a stable secret across server restarts; otherwise a temporary secret is generated at startup. |
| `DEMO_ACCOUNT_PASSCODE` | Required for production database seeding; must be at least 16 characters. |

Keep secrets in a local `.env` file or your deployment's secret manager. Do not commit credentials or local database files. The repository's `.gitignore` excludes `.env` files (except `.env.example`) and the local `data/` directory.

## Project layout

```text
src/
  components/   Reusable interface and visualization components
  context/      Authentication and simulation state
  pages/        Application pages
  services/     Frontend API client
  utils/        Client-side simulation helpers
server/
  analytics/    Metrics and reporting
  db/           SQLite setup and seed data
  finance/      Simulated transaction processing
  network/      Topology, routing, and message forwarding
  routes/       HTTP API routes
  simulation/   Simulation state and scenarios
tests/          Automated tests
docs/           Technical documentation and system walkthroughs
```

The frontend and backend are served by the same development server. HTTP endpoints are under `/api`; authenticated real-time updates use Socket.IO. SQLite data is local to each installation and is not included when sharing the source.

For the architecture, transaction flows, and known limitations, see [Technical Documentation](docs/TECHNICAL_DOCUMENTATION.md). The [system walkthrough presentation](docs/CoopMesh-System-Walkthrough-with-Page-Diagrams.pptx) includes page diagrams. The [LinkForge pitch video guide](docs/LinkForge-CoopMesh-Pitch-Guide.pptx) is a timed rehearsal aid; the final recording should show the prototype only.
