import express from 'express';
import helmet from 'helmet';
import { matchesRouter } from './routes/matches.js';

export function createApp({ pool }) {
  const app = express();
  app.use(helmet());
  app.use(express.json({ limit: '10kb' }));

  app.get('/api/health', (req, res) => res.json({ status: 'ok' }));
  app.use('/api/matches', matchesRouter({ pool }));

  app.use('/api', (req, res) => res.status(404).json({ error: 'not found' }));
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    console.error(err);
    res.status(500).json({ error: 'internal error' });
  });
  return app;
}
