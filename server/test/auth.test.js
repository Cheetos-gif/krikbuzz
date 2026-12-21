import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import jwt from 'jsonwebtoken';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { resetDb, testConfig, testPool } from './helpers.js';

let pool;
let app;
before(async () => {
  pool = await testPool();
  app = createApp({ pool, config: testConfig() });
});
after(() => pool.end());
beforeEach(() => resetDb(pool));

const signup = (body, a = app) => request(a).post('/api/auth/signup').send(body);
const fan = { email: 'Fan@Example.com', password: 'hunter2hunter2', name: 'Fan One' };
const admin = { email: 'admin@example.com', password: 'adminpass123', name: 'Admin' };

describe('signup', () => {
  it('creates a fan, returns a token and a user without the password', async () => {
    const res = await signup(fan).expect(201);
    assert.ok(res.body.token);
    assert.deepEqual(Object.keys(res.body.user).sort(), ['email', 'id', 'name', 'role']);
    assert.equal(res.body.user.role, 'fan');
    assert.equal(res.body.user.email, 'fan@example.com'); // stored lower-case
  });

  it('never stores the real password', async () => {
    await signup(fan).expect(201);
    const { rows } = await pool.query('SELECT password_hash FROM users');
    assert.notEqual(rows[0].password_hash, fan.password);
    assert.match(rows[0].password_hash, /^\$2[aby]\$10\$/);
  });

  it('refuses a second signup with the same email, whatever the case', async () => {
    await signup(fan).expect(201);
    await signup({ ...fan, email: 'FAN@example.COM' }).expect(409);
  });

  it('validates email, password and name', async () => {
    await signup({ ...fan, email: 'not-an-email' }).expect(400);
    await signup({ ...fan, password: 'short' }).expect(400);
    await signup({ ...fan, name: '   ' }).expect(400);
    await signup({ email: fan.email }).expect(400);
    await signup({ ...fan, password: 12345678 }).expect(400);
  });

  it('only makes admins from the server-side ADMIN_EMAILS list, never from the request', async () => {
    const sneaky = await signup({ ...fan, email: 'sneaky@example.com', role: 'admin' }).expect(201);
    assert.equal(sneaky.body.user.role, 'fan');
    const real = await signup(admin).expect(201);
    assert.equal(real.body.user.role, 'admin');
  });

  it('answers malformed JSON with 400', async () => {
    await request(app).post('/api/auth/signup').set('content-type', 'application/json').send('{oops').expect(400);
  });
});

describe('login', () => {
  it('returns a token for the right password', async () => {
    await signup(fan).expect(201);
    const res = await request(app).post('/api/auth/login').send({ email: 'FAN@example.com', password: fan.password }).expect(200);
    assert.ok(res.body.token);
    assert.equal(res.body.user.name, 'Fan One');
  });

  it('gives the same 401 for a wrong password and an unknown email', async () => {
    await signup(fan).expect(201);
    const wrong = await request(app).post('/api/auth/login').send({ email: fan.email, password: 'nope-nope-nope' }).expect(401);
    const unknown = await request(app).post('/api/auth/login').send({ email: 'ghost@example.com', password: 'nope-nope-nope' }).expect(401);
    assert.deepEqual(wrong.body, unknown.body);
  });

  it('rate limits repeated attempts', async () => {
    const limited = createApp({ pool, config: testConfig({ authRateMax: 3 }) });
    const codes = [];
    for (let i = 0; i < 5; i++) {
      codes.push((await request(limited).post('/api/auth/login').send({ email: 'a@b.co', password: 'whatever1' })).status);
    }
    assert.deepEqual(codes, [401, 401, 401, 429, 429]);
  });
});

describe('roles on POST /api/matches/:id/simulate', () => {
  it('no token: 401; garbage token: 401; token signed with another secret: 401', async () => {
    await request(app).post('/api/matches/demo/simulate').expect(401);
    await request(app).post('/api/matches/demo/simulate').set('Authorization', 'Bearer garbage').expect(401);
    const forged = jwt.sign({ sub: 1 }, 'some-other-secret');
    await request(app).post('/api/matches/demo/simulate').set('Authorization', `Bearer ${forged}`).expect(401);
  });

  it('a fan gets 403 and no ball is bowled', async () => {
    const { token } = (await signup(fan)).body;
    await request(app).post('/api/matches/demo/simulate').set('Authorization', `Bearer ${token}`).expect(403);
    const { rows } = await pool.query('SELECT count(*)::int AS n FROM balls');
    assert.equal(rows[0].n, 0);
  });

  it('an admin gets 200 and the new balls', async () => {
    const { token } = (await signup(admin)).body;
    const res = await request(app).post('/api/matches/demo/simulate').set('Authorization', `Bearer ${token}`).send({ balls: 3 }).expect(200);
    assert.deepEqual(res.body.balls.map((b) => b.seq), [1, 2, 3]);
  });

  it('validates the ball count and the match', async () => {
    const { token } = (await signup(admin)).body;
    const post = (id, body) => request(app).post(`/api/matches/${id}/simulate`).set('Authorization', `Bearer ${token}`).send(body);
    await post('demo', { balls: 0 }).expect(400);
    await post('demo', { balls: 51 }).expect(400);
    await post('demo', { balls: 'two' }).expect(400);
    await post('nope', {}).expect(404);
  });

  it('reads the role from the database on every request: demoting an admin works at once', async () => {
    const { token, user } = (await signup(admin)).body;
    const go = () => request(app).post('/api/matches/demo/simulate').set('Authorization', `Bearer ${token}`);
    await go().expect(200);
    await pool.query("UPDATE users SET role = 'fan' WHERE id = $1", [user.id]);
    await go().expect(403);
  });

  it('a token for a deleted user is rejected', async () => {
    const { token, user } = (await signup(fan)).body;
    await pool.query('DELETE FROM users WHERE id = $1', [user.id]);
    await request(app).post('/api/matches/demo/simulate').set('Authorization', `Bearer ${token}`).expect(401);
  });
});
