import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import { Server as SocketIOServer } from 'socket.io';
import { createServer as createViteServer } from 'vite';
import { calculateMetrics } from './server/analytics/analyticsService.ts';
import { getDb } from './server/db/database.ts';
import { seedDatabase } from './server/db/seed.ts';
import { verifyAuthToken } from './server/middleware/auth.ts';
import { RealtimeEmitter } from './server/network/forwardingEngine.ts';
import { analyticsRouter } from './server/routes/analyticsRoutes.ts';
import { authRouter } from './server/routes/authRoutes.ts';
import { createNetworkRouter } from './server/routes/networkRoutes.ts';
import { simulationRouter } from './server/routes/simulationRoutes.ts';
import { createTransactionRouter } from './server/routes/transactionRoutes.ts';
import { simulationCoordinator } from './server/simulation/simulationEngine.ts';

async function bootstrap() {
  const db = getDb();
  seedDatabase(db);

  const app = express();
  app.use(express.json({ limit: '1mb' }));

  const httpServer = http.createServer(app);
  const io = new SocketIOServer(httpServer, {
    cors: {
      origin: true,
      methods: ['GET', 'POST', 'PATCH', 'DELETE'],
    },
  });

  const emit: RealtimeEmitter = (event, payload) => {
    io.emit(event, payload);
  };

  simulationCoordinator.attach(db, emit);

  io.use((socket, next) => {
    const token = socket.handshake.auth?.token;
    if (typeof token !== 'string' || !verifyAuthToken(token)) {
      next(new Error('Unauthorized socket connection'));
      return;
    }
    next();
  });

  io.on('connection', (socket) => {
    socket.emit('topology:updated', simulationCoordinator.getState(db));
    socket.emit('metrics:updated', calculateMetrics(db));
  });

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'CoopMesh Simulation Server' });
  });

  app.use('/api', authRouter);
  app.use('/api', createNetworkRouter(emit));
  app.use('/api', simulationRouter);
  app.use('/api', createTransactionRouter(emit));
  app.use('/api', analyticsRouter);

  // Centralized safe API error handler
  app.use('/api', (err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const message = err instanceof Error ? err.message : 'Unexpected server error';
    res.status(500).json({ error: message });
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const port = Number(process.env.PORT) || 3000;
  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`CoopMesh server listening on http://0.0.0.0:${port}`);
  });
}

bootstrap().catch((err) => {
  console.error('Failed to start CoopMesh server:', err);
  process.exit(1);
});
