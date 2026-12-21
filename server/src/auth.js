import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

const BCRYPT_COST = 10;
const TOKEN_TTL = '7d';

export const publicUser = (u) => ({ id: u.id, email: u.email, name: u.name, role: u.role });

export const hashPassword = (password) => bcrypt.hash(password, BCRYPT_COST);
export const checkPassword = (password, hash) => bcrypt.compare(password, hash);

export const signToken = (user, secret) => jwt.sign({ sub: user.id }, secret, { expiresIn: TOKEN_TTL });

// Reads `Authorization: Bearer <token>`, then loads the user from the database. The role is read
// fresh on every request, so demoting an admin takes effect immediately and a token can never
// carry a role of its own.
export function createAuth({ pool, jwtSecret }) {
  const asyncMw = (fn) => (req, res, next) => fn(req, res, next).catch(next);

  const requireAuth = asyncMw(async (req, res, next) => {
    const header = req.get('authorization') ?? '';
    const match = /^Bearer (.+)$/i.exec(header);
    if (!match) return res.status(401).json({ error: 'missing bearer token' });
    let userId;
    try {
      userId = jwt.verify(match[1], jwtSecret).sub;
    } catch {
      return res.status(401).json({ error: 'invalid or expired token' });
    }
    const { rows } = await pool.query('SELECT id, email, name, role FROM users WHERE id = $1', [userId]);
    if (!rows[0]) return res.status(401).json({ error: 'user no longer exists' });
    req.user = rows[0];
    next();
  });

  // Use after requireAuth. Wrong role: 403 (token was fine, permission was not).
  const requireRole = (role) => (req, res, next) =>
    req.user.role === role ? next() : res.status(403).json({ error: `requires role ${role}` });

  return { requireAuth, requireRole };
}
