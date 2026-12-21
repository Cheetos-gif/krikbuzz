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
