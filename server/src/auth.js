import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

const BCRYPT_COST = 10;
const TOKEN_TTL = '24h';
const ALGORITHMS = ['HS256']; // pinned, so a token can never ask us to verify it a weaker way

// Compared against when the email is unknown, so login takes the same time either way and
// cannot be used to find out which emails are registered.
const DUMMY_HASH = bcrypt.hashSync('a password that is never used', BCRYPT_COST);

export const publicUser = (u) => ({ id: u.id, email: u.email, name: u.name, role: u.role });

export const hashPassword = (password) => bcrypt.hash(password, BCRYPT_COST);
export const checkPassword = (password, hash) => bcrypt.compare(password, hash ?? DUMMY_HASH);

export const signToken = (user, secret) => jwt.sign({ sub: user.id }, secret, { expiresIn: TOKEN_TTL });

// Reads `Authorization: Bearer <token>`, then loads the user from the database. The role is read
// fresh on every request, so demoting an admin takes effect immediately and a token can never
// carry a role of its own.
export function createAuth({ pool, jwtSecret }) {
  const asyncMw = (fn) => (req, res, next) => fn(req, res, next).catch(next);

  async function loadUser(req) {
    const header = req.get('authorization') ?? '';
    const match = /^Bearer (.+)$/i.exec(header);
    if (!match) return { error: 'missing bearer token' };
    let userId;
    try {
      userId = jwt.verify(match[1], jwtSecret, { algorithms: ALGORITHMS }).sub;
    } catch {
      return { error: 'invalid or expired token' };
    }
    const { rows } = await pool.query('SELECT id, email, name, role FROM users WHERE id = $1', [userId]);
    return rows[0] ? { user: rows[0] } : { error: 'user no longer exists' };
  }

  const requireAuth = asyncMw(async (req, res, next) => {
    const { user, error } = await loadUser(req);
    if (error) return res.status(401).json({ error });
    req.user = user;
    next();
  });

  // For routes that work signed out but personalise when a valid token is sent.
  const optionalAuth = asyncMw(async (req, res, next) => {
    const { user } = await loadUser(req);
    if (user) req.user = user;
    next();
  });

  // Use after requireAuth. Wrong role: 403 (token was fine, permission was not).
  const requireRole = (role) => (req, res, next) =>
    req.user.role === role ? next() : res.status(403).json({ error: `requires role ${role}` });

  return { requireAuth, optionalAuth, requireRole };
}
