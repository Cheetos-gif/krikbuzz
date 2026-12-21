import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { checkPassword, hashPassword, publicUser, signToken } from '../auth.js';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function authRouter({ pool, config }) {
  const router = Router();
  const asyncRoute = (fn) => (req, res, next) => fn(req, res).catch(next);

  router.use(rateLimit({ windowMs: 60_000, limit: config.authRateMax, standardHeaders: true, legacyHeaders: false }));

  router.post(
    '/signup',
    asyncRoute(async (req, res) => {
      const { email, password, name } = req.body ?? {};
      if (typeof email !== 'string' || email.length > 254 || !EMAIL.test(email.trim()))
        return res.status(400).json({ error: 'a valid email is required' });
      if (typeof password !== 'string' || password.length < 8 || password.length > 72)
        return res.status(400).json({ error: 'password must be 8 to 72 characters' });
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
        res.status(201).json({ token: signToken(rows[0], config.jwtSecret), user: publicUser(rows[0]) });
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
      // Same answer for "no such user" and "wrong password", so emails cannot be probed.
      if (!user || !(await checkPassword(password, user.password_hash)))
        return res.status(401).json({ error: 'invalid email or password' });
      res.json({ token: signToken(user, config.jwtSecret), user: publicUser(user) });
    }),
  );

  return router;
}
