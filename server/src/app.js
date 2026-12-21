import express from 'express';
import helmet from 'helmet';
import { createAuth } from './auth.js';
import { createSlidingWindowLimiter } from './ratelimit.js';
import { authRouter } from './routes/auth.js';
import { chatRouter } from './routes/chat.js';
import { matchesRouter } from './routes/matches.js';
import { predictionsRouter } from './routes/predictions.js';
import { HttpError } from './routes/util.js';
import { createModerator } from './services/moderation.js';

export const CHAT_LIMIT = 5; // messages ...
export const CHAT_WINDOW_MS = 10_000; // ... per 10 seconds per fan

// `moderator` and `limiter` can be injected (tests do); by default chat uses the word list only,
// with a fresh limiter per app.
export function createApp({
  pool,
  config,
  moderator = createModerator(),
  limiter = createSlidingWindowLimiter({ limit: CHAT_LIMIT, windowMs: CHAT_WINDOW_MS }),
}) {
  const app = express();
  app.set('trust proxy', config.trustProxy);
  app.use(helmet());
  app.use(express.json({ limit: '10kb' }));

  const auth = createAuth({ pool, jwtSecret: config.jwtSecret });

  app.get('/api/health', (req, res) => res.json({ status: 'ok' }));
  app.use('/api/auth', authRouter({ pool, config }));
  app.use('/api/matches', matchesRouter({ pool, auth }));
  app.use('/api/matches', predictionsRouter({ pool, auth }));
  app.use('/api/matches', chatRouter({ pool, auth, moderator, limiter }));

  app.use('/api', (req, res) => res.status(404).json({ error: 'not found' }));
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message, ...err.extra });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'invalid JSON body' });
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'body too large' });
    console.error(err);
    res.status(500).json({ error: 'internal error' });
  });
  return app;
}
