import express from 'express';
import helmet from 'helmet';
import { createAuth } from './auth.js';
import { authRouter } from './routes/auth.js';
import { matchesRouter } from './routes/matches.js';

export function createApp({ pool, config }) {
  const app = express();
  app.set('trust proxy', config.trustProxy);
  app.use(helmet());
  app.use(express.json({ limit: '10kb' }));

  const auth = createAuth({ pool, jwtSecret: config.jwtSecret });

  app.get('/api/health', (req, res) => res.json({ status: 'ok' }));
  app.use('/api/auth', authRouter({ pool, config }));
  app.use('/api/matches', matchesRouter({ pool, auth }));

  app.use('/api', (req, res) => res.status(404).json({ error: 'not found' }));
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'invalid JSON body' });
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'body too large' });
    console.error(err);
    res.status(500).json({ error: 'internal error' });
  });
  return app;
}
