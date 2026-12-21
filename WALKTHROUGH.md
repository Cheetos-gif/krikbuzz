# Krikbuzz Live: walkthrough notes

Plain-language notes on how the app works, grown one day at a time. Each day ends with practice questions.

## Day 1 (Mon 21 Dec): database, simulator, balls API

### How a web server, a database and a request fit together

- The **server** (`server/src/index.js`) is a Node program that listens on a port. A phone sends it a request such as `GET /api/health`; the server answers with JSON.
- The **database** (Postgres) is where everything is remembered. The server can restart and nothing is lost, because the data is not in the server's memory.
- A **request** to `/api/matches/demo/balls?since=40` goes: phone → Express route (`routes/matches.js`) → SQL query → Postgres → JSON back.

### What `seq` is

Every delivery gets a number: 1, 2, 3, ... It only ever goes up and is never reused, even when the demo match loops into its next cycle. `seq` is how every phone and the server agree on "what have you seen so far". A phone that last saw ball 41 asks for "everything after 41". The primary key of the `balls` table is `(match_id, seq)`, so the database itself refuses a repeated seq.

### The simulator

- `sim/engine.js` is a **pure function**: give it the current state plus a random number source, it returns the next ball and the next state. No database, no timers. Because of that we can test it with a fixed random seed and get the same match every time.
- Odds per ball: roughly 34% dot, 28% single, 11% four, 6% six, 5% wicket, plus wides, no-balls and leg-byes.
- Rules it follows: wides and no-balls are stored and add a run but are **not legal balls**, so they do not count towards the six in an over. Batters swap ends on odd runs and at the end of each over. A new batter comes in on a wicket. An innings ends at 10 wickets, all overs bowled, or (second innings) the target being reached.
- When the second innings ends, a new **cycle** starts, with the other team batting first.
- `sim/runner.js` saves one ball **and** the simulator state in a single database **transaction** (all-or-nothing). A crash can never leave a ball without its seq. It also locks the match row while it saves; predictions will use the same lock tomorrow-ish so they cannot sneak in during a ball.
- Only **after** the transaction commits does it announce the ball on `bus` (an in-process announcement). Nobody can hear about a ball that is not yet in the database. The WebSocket hub will listen to this.

### Score snapshots

Each ball row stores the score **after** that ball (`score_runs`, `score_wickets`, `legal_balls`). The latest score is one row read. `scorecard.js` can also recompute the entire scoreboard from the balls alone, and a test proves both always agree.

### Things to remember

- Overs are 0-based: ball 12.3 is in over 12. Overs display as `3.2` = 3 overs and 2 legal balls.
- Run rate = runs × 6 ÷ legal balls.
- `GET /api/matches/:id/balls` has no row limit, to match the contract ("every ball after seq"). After days of uptime `since=0` becomes large. Replaying from a recent `since` is the normal case.
- Local dev: Postgres and Redis run in Docker (`docker compose up -d`). Postgres is on host port **5433** because 5432 is used by an existing local Postgres.

### Practice questions (Day 1)

1. Why does each ball row store the score after it, instead of adding up all the balls whenever someone opens the scoreboard?
2. A wide is bowled in the middle of an over. What changes in the database row and in the over count, and what does not?
3. The server crashes right after the simulator computed a ball but before it saved. What is the state of the database when it restarts, and why is that safe?
4. Why does the simulator announce a new ball on the bus only after the transaction commits?
5. What does `seq` guarantee, and what would break if two balls could share a `seq`?

## Day 2 (Tue 22 Dec): auth, roles, WebSocket hub, reconnect replay

### Tokens and hashing

- **Signup** (`routes/auth.js`) hashes the password with bcrypt (cost 10, via the pure-JS `bcryptjs` so it installs on any machine). A hash is one-way: we can check a password against it, never read it back. The real password is never stored or logged.
- **Login** returns a **JWT**: a small signed note saying "this is user 7". Anyone can read it but only the server can sign it, so a forged or edited token fails verification (401). The phone sends it as `Authorization: Bearer <token>`.
- The token holds **only the user id**, not the role. `requireAuth` (`auth.js`) loads the user from Postgres on every request, so the role is always current: demote an admin and the next request is already 403. A test proves it.
- **401 vs 403:** 401 = we do not know who you are (no/bad token). 403 = we know you, you are not allowed (a fan calling an admin route).
- **Admins** come only from the server's `ADMIN_EMAILS` setting at signup. Sending `"role": "admin"` in the body is ignored.
- Wrong password and unknown email give the same 401 message, so nobody can use login to find out which emails are registered. Signup and login are rate limited per address (`AUTH_RATE_MAX`, default 20 a minute).
- `POST /api/matches/:id/simulate` (admin only) bowls `balls` extra deliveries (1 to 50, default 1) right now.

### WebSockets vs normal requests

A normal request is a question the phone asks. A **WebSocket** stays open, so the server can speak first: the moment a ball is saved, `hub.js` pushes it to every connected fan. No polling.

- Fans connect to `/ws?matchId=demo&since=41`. `since` is the last `seq` the phone saw. If `since` is left out, the fan gets live balls only.
- When a ball is saved, the hub turns it into text **once** and sends the same text to every fan.
- Every 25 seconds the hub pings each fan; one that did not answer the previous ping (phone in a tunnel) is dropped. A fan whose connection is too slow (over 1 MB waiting to send) is dropped too and can reconnect and replay, so one slow phone cannot slow the rest.

### The reconnect replay queue (walkthrough question 1)

A fan is either **catching up** or **live**.

1. On connect the fan is added to the match's list immediately, in catching-up mode: new live balls go into that fan's private queue instead of being sent.
2. The hub reads every ball after `since` from Postgres and sends them, oldest first.
3. In one block of code with no `await` in it (so nothing else can run in the middle), the hub sends the queued balls, skipping any it already sent, and flips the fan to live.
4. **Safety net:** if a live ball ever arrives with a gap (fan has 48, ball 50 arrives), the hub puts that fan back in catching-up mode and re-reads from Postgres. Correctness never depends on the announcement channel; only on the database.

Why the queue matters: without it, a ball saved while the database read is running could be missed (gap) or sent twice.

Tests (`test/ws.test.js`):
- disconnect, miss 5 balls, reconnect with `since`: every seq exactly once, in order, then live;
- 5 fans connect while 40 balls are being bowled back to back: all see 1..50 with no gap and no repeat;
- a ball saved while the catch-up read is pending arrives once (slowed-down database to force it);
- a lost announcement is repaired from Postgres (we deliberately drop the announcement for balls 3 and 4);
- 50 fans: every ball reaches every fan well under 1 second (the test asserts under 1000 ms).

### Things to remember

- `since` ahead of the database (after a data reset, say) is clamped to the newest ball so the fan is not stuck waiting.
- The hub listens to `bus`. On Saturday, Redis will carry the same announcement between two server copies; the hub code does not change.
- The first deploy from the plan is postponed: hosting is not chosen yet.

### Practice questions (Day 2)

1. A fan's token is valid but the user was demoted from admin a second ago and calls `/simulate`. What status do they get, and why does that work without the token changing?
2. What is the difference between a 401 and a 403? Give one example of each from this app.
3. A fan reconnects with `since=41` while ball 45 is being saved. Walk through, step by step, how they end up with 42, 43, 44, 45 exactly once.
4. Why does the hub switch a fan from catching-up to live in a block with no `await`?
5. The hub sees ball 50 arrive for a fan whose last seq is 48. What does it do, and why is the database the thing to trust rather than the announcement?
