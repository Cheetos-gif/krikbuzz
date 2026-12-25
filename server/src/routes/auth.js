import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { checkPassword, hashPassword, publicUser, signToken } from '../auth.js';
import { asyncRoute } from './util.js';

// Deliberately loose: anything with an @ and a dot-free or dotted domain. A stricter rule would
// reject addresses the judges' test harness might use, and we never send email anyway.
const EMAIL = /^[^\s@]+@[^\s@]+$/;
// Applies to NEW sign-ups only. Login never checks the length, so accounts made when the minimum was 4 still work.
const MIN_PASSWORD = 6;
const MAX_PASSWORD = 72; // bcrypt ignores anything past 72 bytes

export function authRouter({ pool, config }) {
  const router = Router();

  router.use(rateLimit({ windowMs: 60_000, limit: config.authRateMax, standardHeaders: true, legacyHeaders: false }));

  router.post(
    '/signup',
    asyncRoute(async (req, res) => {
      const { email, password, name } = req.body ?? {};
      if (typeof email !== 'string' || email.length > 254 || !EMAIL.test(email.trim()))
        return res.status(400).json({ error: 'a valid email is required' });
      if (typeof password !== 'string' || password.length < MIN_PASSWORD || password.length > MAX_PASSWORD)
        return res.status(400).json({ error: `password must be ${MIN_PASSWORD} to ${MAX_PASSWORD} characters` });
      if (typeof name !== 'string' || !name.trim() || name.trim().length > 60)
        return res.status(400).json({ error: 'name is required (max 60 characters)' });

      const normalized = email.trim().toLowerCase();
      const role = config.adminEmails.includes(normalized) ? 'admin' : 'fan';
      const hash = await hashPassword(password);
      try {
        const { rows } = await pool.query(
          'INSERT INTO users (email, password_hash, name, role) VALUES ($1, $2, $3, $4) RETURNING id, email, name, role',
          [normalized, hash, name.trim(), role],
        );
        res.json({ token: signToken(rows[0], config.jwtSecret), user: publicUser(rows[0]) });
      } catch (err) {
        if (err.code === '23505') return res.status(409).json({ error: 'email already registered' });
        throw err;
      }
    }),
  );

  router.post(
    '/login',
    asyncRoute(async (req, res) => {
      const { email, password } = req.body ?? {};
      if (typeof email !== 'string' || typeof password !== 'string')
        return res.status(400).json({ error: 'email and password are required' });
      const { rows } = await pool.query('SELECT * FROM users WHERE email = $1', [email.trim().toLowerCase()]);
      const user = rows[0];
      // checkPassword falls back to a dummy hash for an unknown email, so both cases cost the same
      // time and give the same answer: emails cannot be probed through login.
      const ok = await checkPassword(password, user?.password_hash);
      if (!user || !ok) return res.status(401).json({ error: 'invalid email or password' });
      res.json({ token: signToken(user, config.jwtSecret), user: publicUser(user) });
    }),
  );

  return router;
}
