import http from 'node:http';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { createPool, migrate, waitForDatabase } from './db/pool.js';
import { createHub } from './hub.js';
import { createAsker } from './services/ask.js';
import { createCommentary } from './services/commentary.js';
import { createLlm } from './services/llm.js';
import { createModerator } from './services/moderation.js';
import { createSummaries } from './services/summary.js';
import { startSimulator } from './sim/runner.js';
import { ensureMatch } from './store.js';

const config = loadConfig();
const port = Number(process.env.PORT ?? 3000);
const overs = Number(process.env.MATCH_OVERS ?? 10);
const intervalMs = Number(process.env.BALL_INTERVAL_MS ?? 2500);
// Exactly one process may bowl the demo match. Until Redis + an advisory lock land (G1), a second
// instance must start with RUN_SIMULATOR=0, or both would bowl and the match would run double speed.
const runSimulator = (process.env.RUN_SIMULATOR ?? '1') !== '0';

const pool = createPool(process.env.DATABASE_URL);
await waitForDatabase(pool);
await migrate(pool);
await ensureMatch(pool, { id: 'demo', overs });

const llm = config.llm && createLlm(config.llm);
if (!llm) console.warn('LLM_API_KEY not set: commentary, moderation, Ask and summaries use their non-AI fallbacks');
const moderator = createModerator({ llm, model: config.llm?.fastModel, perMinute: config.moderationPerMinute, perDay: config.moderationPerDay });
const asker = createAsker({ pool, llm, model: config.llm?.smartModel, perMinute: config.askPerMinute, perDay: config.askPerDay });

let commentary; // created below, once the hub exists; the health route asks it for its counts
const server = http.createServer(createApp({ pool, config, moderator, asker, commentaryStats: () => commentary?.stats() ?? null }));
// The hub starts listening for balls first, so every ball is pushed before commentary or summaries start.
const hub = createHub({ pool, server, maxPerIp: config.maxWsPerIp, trustProxy: config.trustProxy, clientIpHeader: config.clientIpHeader });
commentary = createCommentary({
  pool,
  llm,
  models: config.commentaryModels,
  mode: config.commentaryMode,
  hasFans: (matchId) => hub.fanCount(matchId) > 0,
  perMinute: config.commentaryPerMinute,
  perDay: config.commentaryPerDay,
});
for (const warning of config.warnings) console.warn(`config: ${warning}`);
console.log(
  llm && config.commentaryModels.length
    ? `commentary: ${config.commentaryMode} mode, models ${config.commentaryModels.join(' then ')}, at most ${config.commentaryPerDay} AI calls a day and ${config.commentaryPerMinute} a minute per model, only while a fan is connected`
    : 'commentary: template lines only (no AI key, or no commentary model is allowed to run)',
);
const summaries = createSummaries({ pool, llm, model: config.llm?.smartModel, perDay: config.summaryPerDay });
commentary.start();
summaries.start();

server.listen(port, () => console.log(`krikbuzz server on :${port} (ai: ${llm ? 'enabled' : 'fallback'})`));
const sim = runSimulator ? startSimulator({ pool, matchId: 'demo', intervalMs }) : { stop() {} };
if (!runSimulator) console.log('RUN_SIMULATOR=0: this instance serves fans but does not bowl');

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    sim.stop();
    commentary.stop();
    summaries.stop();
    hub.close();
    server.close();
    pool.end().finally(() => process.exit(0));
  });
}
