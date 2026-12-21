import { EventEmitter } from 'node:events';

// In-process announcements. The simulator emits 'ball' after a ball is committed to Postgres;
// the WebSocket hub (built next) listens. With two server copies this is where Redis comes in.
export const bus = new EventEmitter();
