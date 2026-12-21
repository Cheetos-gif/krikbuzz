import http from 'node:http';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { createPool, migrate } from './db/pool.js';
import { createHub } from './hub.js';
import { startSimulator } from './sim/runner.js';
import { ensureMatch } from './store.js';

const config = loadConfig();
const port = Number(process.env.PORT ?? 3000);
const overs = Number(process.env.MATCH_OVERS ?? 10);
const intervalMs = Number(process.env.BALL_INTERVAL_MS ?? 2500);

const pool = createPool(process.env.DATABASE_URL);
await migrate(pool);
await ensureMatch(pool, { id: 'demo', overs });

const server = http.createServer(createApp({ pool, config }));
const hub = createHub({ pool, server });
server.listen(port, () => console.log(`krikbuzz server on :${port}`));
const sim = startSimulator({ pool, matchId: 'demo', intervalMs });

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    sim.stop();
    hub.close();
    server.close();
    pool.end().finally(() => process.exit(0));
  });
}
