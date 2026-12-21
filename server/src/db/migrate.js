import { createPool, migrate } from './pool.js';

const pool = createPool(process.env.DATABASE_URL);
await migrate(pool);
await pool.end();
console.log('schema is up to date');
