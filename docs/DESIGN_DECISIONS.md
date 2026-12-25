# Design decisions

This document answers the three questions the walkthrough will ask. It then lists the other decisions we made, and it names the limits.
Each answer has four parts: a one-minute version to say aloud, the details, the proof, and the honest limits.

Facts in this document come from the code and from runs we made. When a number is a guess, the text says **[estimate]**.

## The three questions

1. [How does a reconnecting fan get the balls they missed?](#1-how-does-a-reconnecting-fan-get-the-balls-they-missed)
2. [How do you stop the AI from inventing stats?](#2-how-do-you-stop-the-ai-from-inventing-stats)
3. [What breaks first at 100,000 fans?](#3-what-breaks-first-at-100000-fans)

---

## 1. How does a reconnecting fan get the balls they missed?

### Say it in one minute

Every ball gets a number called `seq`. The number only goes up, and it never repeats. The database is the source of truth for it.

The phone remembers the `seq` of the newest ball it showed. When the connection drops, the phone reconnects and says `since=<that number>`. The server reads every ball after that number from the database and sends them in order.

New balls can arrive while the server is reading. So the server holds them in a queue for that fan. After the replay, it sends the queued balls and skips any it already sent. Then it switches the fan to live.

Every ball arrives once and in order. If a live ball ever skips a number, the server goes back to the database for that fan. Correctness depends on the database, not on the network.

### The steps on the server (`server/src/hub.js`)

1. A fan connects to `/ws?matchId=demo&since=41`. The fan joins the match's list **at once**, in "catching up" mode. Balls saved from now on wait in the fan's queue.
2. The server reads the newest `seq` from the database. Fans who connect at the same moment share one lookup.
3. If the fan is behind, the server reads the missed balls from the database. It sends them oldest first, 500 at a time.
4. In one block of code with no `await`, the server sends the queued balls. It skips any ball with a `seq` it already sent. Nothing can run in the middle of that block.
5. The fan is now **live**. Each new ball is turned into text once. The same text goes to every fan.
6. In live mode, the server sends a ball only if its `seq` is exactly one more than the last one sent. If the number jumps, the server puts the fan back in catching-up mode and reads the gap from the database.

### The steps on the phone (`web/src/lib/liveStore.js`)

- The phone ignores any ball with a `seq` it already shows. This removes duplicates.
- If a ball skips ahead, the phone does not show it. It closes the connection. The next connection asks for the missing balls.
- The wait before reconnecting grows from 0.5 s to 8 s. A random 0 to 1 s is added, so many phones do not reconnect in the same second.
- A watchdog closes any connection that stays silent for 15 s. A ball arrives every 2.5 s, so silence means a dead connection.
- The phone listens for the browser's `online` and tab-visible events. It reconnects at once when the network returns.
- If the server says `resync`, the phone reloads the scoreboard over HTTP.
- Offline, the phone shows the last saved scorecard and says how old it is.

### Edge cases we handled on purpose

| Case | What happens |
| --- | --- |
| A ball is saved between the connection opening and the hub finishing its lookup | The fan joined the list first, so the ball is in its queue and the fan receives it. |
| The fan is more than 2,000 balls behind | The server sends `resync`. It does not replay the whole history. |
| `since` is larger than the newest ball | The server clamps it to the newest ball. |
| `since` is empty or missing | The fan gets live balls only. The socket stays open. |
| A fan is too slow to keep up (over 1 MB waiting to send) | The server drops that fan. The fan reconnects and replays. |
| A phone goes into a tunnel and never sends a close | The server pings every 25 s and drops a fan who does not answer. |

### Proof you can show

- `server/test/ws.test.js` has these tests:
  - A fan misses 5 balls, reconnects, and gets every missed ball once and in order.
  - 5 fans connect while 40 balls are being bowled. All five see balls 1 to 50 with no gap and no repeat.
  - A ball saved while the replay is being read arrives once, not twice. A slowed database forces this case.
  - A lost announcement is recovered from the database.
  - A ball saved while the hub is still doing its lookup reaches the fan.
- `web/src/test/liveStore.test.js` tests the phone side: duplicates, gaps, backoff, the silent connection, and `resync`.
- For the Ask guardrails, we removed the number check, the name check, and the refusal filter one at a time. The suite failed each time. For the hub changes in this document, we also restored the old code and watched the new tests fail.
- Real Chrome: we cut the page's connection, kept the server bowling for 7 balls, and let the page recover. The screen matched the server's own list exactly.
- Load runs (`docs/evidence/`): each run cut some fans off for 8 s. **100 of 100** fans (at 1,000) and **300 of 300** fans (at 3,000) then received every missed ball exactly once, in order.

### Honest limits

- Only balls are replayed. Chat messages and leaderboard updates have no `seq`. A fan who reconnects gets the chat history and the leaderboard over HTTP.
- The AI commentary for a ball can arrive after the ball. The phone attaches it by `ballSeq`.
- A fan who was away more than 2,000 balls gets a fresh scoreboard, not a full replay. This is deliberate.

---

## 2. How do you stop the AI from inventing stats?

### Say it in one minute

Our code computes the facts. The AI only turns facts into a sentence.

Before the AI sees a question, our code answers the common ones itself, such as "what's the score?" These answers need no AI. Our code also refuses questions the data cannot answer, such as predictions or other matches.

For the rest, we give the AI a fact sheet that we built from the database. We tell it to use only that sheet. When the AI answers, we check the answer. Every number must appear in the fact sheet. Every player or team it names must be real. If a check fails, the fan gets a fixed refusal. They never see the AI's answer.

### The path of one question (`server/src/services/ask.js`)

1. **Refuse first.** Questions about the future, other matches or years, prompt-injection phrases, and unknown names (such as "Virat") get the fixed refusal. The AI is never called.
2. **Answer in code.** Code answers the common questions straight from the fact sheet. The list: score, top scorer, best bowler, wickets, run rate, target, last ball, sixes and fours, extras, and a named player's figures. A question takes this path only if every word in it is one we recognise.
3. **Ask the AI** only for the rest. It receives the fact sheet (`services/facts.js`) and the question. The question is quoted as data, with control characters and tags removed. The AI must reply in JSON with `answerable`, `subjects`, and `answer`.
4. **Check the reply.** We throw it away unless all of these are true:
   - `answerable` is true.
   - Every number in the answer is in the fact sheet. The checker reads digits and number words such as "six" or "twenty-five". It lets "a six" and "one four" through, because those name a boundary and are not a statistic.
   - Every name in `subjects` is a real player or team of this match.
   - The answer mentions a number or a real name from our data, so a joke or an essay fails.
   - The answer is at most 400 characters.
5. **Limit the cost.** Identical questions about the same ball share one answer. A global budget (35 AI answers a day, 10 a minute) protects the free tier. When it runs out, fans still get the direct answers and the refusal.

Commentary and innings summaries use the same number check. Commentary goes further: a line is saved only if it passes `checkLine` for the one ball it describes (see `server/src/services/commentaryCheck.js`). It must name that ball's batter or bowler, mention no other player or team, use only that ball's numbers (and the right runs and wickets next to the words "runs" and "wickets"), and claim no four, six, wicket, wide, no-ball, leg bye, single or dot ball unless the ball was one. A wicket line must name the batter who is out and the right way of getting out. If the check fails, the built-in template stays.

### Proof you can show

- `server/test/ask.test.js` puts **32 tricky questions** to **8 misbehaving fake AIs** and to no AI at all. One fake AI invents numbers. One names a stranger. One obeys an injection. One tells a joke. One answers in prose. One rambles. One is down. One says it cannot answer. Every answer is a refusal or uses only numbers from our data. The 16 questions that must be refused are refused whatever the AI says.
- We removed the number check, then the name check, then the refusal filter, one at a time. The suite failed each time.
- `docs/evidence/ai-eval.md` is a run against the **real model** (Groq, `qwen/qwen3.8-27b`). Of the 32 questions, 0 answers had a number outside the data, and 0 refusal questions were answered. Code refused 16 and answered 13 directly. Only 3 went through the AI, so this run tests the AI path lightly.
- The moderation layer is tested in `server/test/chat.test.js` with a stand-in AI. We do not save a run of it against the real model, so we make no claim about its accuracy.

### Honest limits

- **The check proves that a number exists in our data. It does not prove that the number belongs to the right player.** Suppose the AI says "Rohan has 31" and 31 is Aarav's score. The check passes. This is why code answers most questions. Our tests do not cover this case, so treat it as an open gap.
- The refusal filter uses word lists and patterns. A new phrasing may slip past it. The number and name checks still apply to the AI's answer.
- The free tier allows about 100 requests a day for each model. Commentary has its own models, so it cannot use up Ask's allowance. In "over" mode (one call per finished over) the 90-calls-a-day default covers about 25 minutes of play a day on the first model. The second model adds its own allowance, whose size we did not measure. Outside that time, and whenever nobody is watching, lines come from the template.
- Chat moderation fails open. If the AI is down or out of budget, the word list is the only filter.
- Rate limits and the answer cache live in one process. They need Redis before we run two copies.

---

## 3. What breaks first at 100,000 fans?

### Say it in one minute

We measured up to 3,000 fans on one laptop. Everything beyond that is reasoning, and I will say which parts.

The first thing to break is the single server process. It sends every ball to every fan, and the work grows with the number of fans. In our runs the delay grew in a rough straight line. On this laptop that line crosses one second at about 8,000 fans **[estimate]**. For 100,000 fans we need about a dozen copies of the hub.

The second thing is a reconnect storm. If a network blip drops everyone, the replays hit the database together. The third is chat. The fourth is the AI free tier.

The design already supports the fix. One server copy per 8,000 fans, joined by Redis pub/sub, with the newest balls kept in memory. **We have not built Redis yet.** Today the chart refuses to run more than one server.

### What we measured

All runs used one laptop. The test program, the server, and Postgres shared it. Latency means "from the moment the server saved the ball to the moment the fan received it". The script adjusts for the clock difference between the two programs.

| Fans | p50 | p95 | p99 | Missing, duplicate, or late | Replay after a cut |
| --- | --- | --- | --- | --- | --- |
| 50 | 23 ms | 48 ms | 55 ms | none | 10 of 10 |
| 1,000 | 57 ms | 114 ms | 158 ms | none | 100 of 100 |
| 3,000 (run 2) | 148 ms | 307 ms | 358 ms | none | 300 of 300 |
| 3,000 (run 3) | 127 ms | 277 ms | 359 ms | none | 300 of 300 |

The limit is 1,000 ms. The evidence files are `docs/evidence/load-test-*.md`.

**One 3,000-fan run failed, and we do not fully understand why.** It showed delays of 4.5 s for a few deliveries and 799 missing deliveries. That run had no diagnostics. We then added a line that reports the test program's own delay. In the next two runs the test program stalled for up to 9.7 s and 6.8 s during the connection burst, and the server passed. The likely cause of the failure is the test program itself, but we did not prove it. We report the failure so you do not claim "3,000 passes every time".

The first 1,000-fan run also found a real bug. A fan joined the broadcast list only after a database lookup, so a ball saved in that gap never reached the fan. The run lost 398 deliveries. We fixed it by joining first, and a deterministic test now covers it.

### What breaks first, in order

1. **One process does all the sending.** Each ball is turned into text once, but it is still sent to every socket. The work grows with the number of fans. Straight-line growth from our runs reaches 1 s at about 8,000 fans **[estimate]**. Sockets, memory, and file-descriptor limits also grow with fans. *Fix:* many hub copies. At 8,000 fans each, 100,000 fans need about 13 copies **[estimate]**.
2. **A reconnect storm hits the database.** A fan who connects live now costs no replay query, and fans who connect together share one lookup. A fan who reconnects with `since` still reads from the database. The pool has 10 connections. The phone's random delay is only 0 to 1 s, which is too short for 100,000 phones. *Fix:* keep the last 2,000 balls in memory so replays skip the database, and widen the random delay.
3. **Chat volume.** The limit is 5 messages per 10 s for each fan. If 100,000 fans each send a message every 10 s, that is 10,000 messages a second. Each one goes to 100,000 sockets. No single process can do that. *Fix:* slow mode, sampling, or splitting fans into rooms.
4. **State that lives in one process.** The rate limits and the answer cache are in memory. Two copies would double every limit. *Fix:* move them to Redis.
5. **The AI free tier.** The budgets cap the daily AI cost at a fixed number. At scale, most Ask answers fall back to code or the refusal. This degrades quality and does not break the app.

### What already helps

- Bounded replay (500 balls a page, 2,000 at most) and a resync message.
- One shared lookup for a crowd of new connections.
- A cap on sockets per address, and a heartbeat that drops dead connections.
- A single place (`bus.js`) where balls are announced. Redis plugs in there.
- Budgets and fallbacks for every AI feature.

### What is not built

- **Redis and more than one server copy.** The match simulator must run in exactly one process. A second copy would double the match speed. The Helm chart refuses `replicaCount` above 1, and CI checks that it still refuses.
- Any test above 3,000 fans, and any test over a real network.

---

## Other decisions

Each row names the decision, what we rejected, why we chose it, and what it costs.

| Decision | Instead of | Why | Cost |
| --- | --- | --- | --- |
| Postgres is the source of truth, and `seq` is the shared counter | Memory or Redis as the truth | A replay is right even if the network or a cache fails | Every replay can touch the database. |
| Each ball stores the score after it | Adding up balls on every read | The scoreboard is one row. A replayed ball shows the score fans saw live. | A little extra storage. |
| Saving a ball, saving the simulator state, and scoring a finished over happen in **one transaction** | Separate steps or a job | A crash cannot leave a ball without its `seq`, or an over half scored | The transaction holds a lock while it runs. We did not measure how long. |
| Predictions lock through the same match-row lock that a ball takes | A separate lock or a time check | One lock orders balls and predictions. Nothing can slip in while the first ball of an over is saved. | Balls and predictions wait for each other briefly. |
| One prediction per fan per over, enforced by a database unique key | A check in code | Two racing requests cannot both succeed | None. |
| The client uses plain `ws` WebSockets | Socket.IO | The realtime check can use a plain WebSocket client. Socket.IO adds its own protocol on top. | We wrote reconnect and replay ourselves. |
| The role comes from the database on every request. The login token holds only the user id. | A role inside the token | Demoting an admin takes effect at once. A token cannot carry a role of its own. | One database read per request. |
| Admins come only from the server's `ADMIN_EMAILS` | A field in the signup request | A user cannot make themselves an admin | You must edit the server's settings to add one. |
| Every AI feature has a non-AI fallback | Failing when the AI is down | The match never stalls. A ball always gets a line. | Template text is plainer. |
| AI calls have shared daily and per-minute budgets, ranked by value | One budget, or none | The free tier stays inside its limit. Ask comes first. | Fewer AI lines. |
| Commentary has its own models (`openai/gpt-oss-20b`, then `openai/gpt-oss-120b` after a 429) and its own limits, and writes a whole over per call | The same model as Ask, one call per ball, only wickets and boundaries | Commentary can never use up the allowance Ask and moderation rely on (the server drops a commentary model that clashes with theirs). One call per over makes a 100-a-day allowance cover 25 minutes of play, not 4. Every ball qualifies, but only while a fan is connected. | An over's AI lines arrive a few seconds after the over ends, replacing the template. `COMMENTARY_MODE=ball` (one call per ball) is there for a paid plan. |
| An AI commentary line is saved only if it passes `checkLine` for **that ball** | Trusting the model, or only the number check | The line must name this ball's batter or bowler, no other player or team, no number that is not in the data, the right runs and wickets, and no four, six, wicket, wide, no-ball or leg bye unless the ball was one. In a real run the model wrote "bowled lbw" for an lbw and the check rejected exactly that line. | A good line is sometimes rejected, and the template stays. That costs nothing. |
| The website is on Vercel, the backend is on a VM behind Caddy, and the same backend also serves the website | Only one of the two | Vercel is free and fast for the public site, and the backend address works as one link for page, API and socket (see the row below) | We need CORS for the Vercel copy, configurable URLs, and HTTPS on the VM. Browsers block `http://` and `ws://` from an HTTPS page. |
| One website image reads its backend URLs when the container starts | URLs built into the image | One image serves every environment | A small `/config.js` file loads before the app. |
| The server runs as one replica with `Recreate` | Rolling updates and scaling | Two simulators would double the match speed | Each update has a gap of a few seconds. |
| `/api/health` returns exactly `{"status":"ok"}`, and `/api/health/details` has the rest | Extra fields in one route | The brief fixes the exact body | Two routes. |
| The pool gives up on a connection after 5 s and on a query after 15 s | pg's default, which waits without limit | A real cluster test showed the match freezing for minutes after a database restart | A slow query can fail instead of waiting. |
| The server refuses a weak or sample signing secret in production | Accepting any non-empty value | An unedited example file must not run with a public key | The server will not start with a sample secret. |
| A fan may predict **any over of the current innings that has not started**, not only the next one | Allowing only the next over | Plan item M4 (see `docs/PLAN.md`) wants predictions "before each over", and a fan who opens the app mid-over has several overs left to call. The over picker depends on it. The only rule that matters is the lock: an over locks on its first delivery (a wide or a no-ball counts), and the server answers a late pick with 409 | A fan can pick an over far ahead and then watch the match change. That is harmless: one pick per over, points are scored when that over ends. |
| New passwords need 6 characters, and only at sign-up | A minimum of 4, or a minimum that login also checks | A very short password is the easiest thing to guess, but a higher minimum makes sign-up harder for a quick demo. Login does not check length, so accounts made when the minimum was 4 still work | An account with a short password stays weak until its owner changes it. There is no change-password screen yet. |
| The server image carries the website and serves it on the same address as `/api` and `/ws` | The website only on Vercel | One link works for a test that has only one base URL. Vercel cannot forward WebSockets, so it cannot be that link | The server image is built from the repository root and is a little bigger. The website is mounted after every `/api` route, so it can never answer an API address. |
| `GET /balls` returns up to 2,000 balls a request, with `more` and `nextSince` | No limit, or the old 500 | The match never ends and has tens of thousands of balls. 2,000 is about 80 minutes of play, so a reconnecting phone almost always needs one request | A client that is further behind must follow `nextSince`. The socket replay keeps smaller pages of 500. |

## Known limits, in one list

- Redis and two server copies are not built.
- We measured up to 3,000 fans on one laptop, not on the live link.
- One 3,000-fan run failed and we did not prove the cause.
- The number check does not prove a number belongs to the right subject.
- AI commentary covers only the time fans are watching, and a free plan (about 100 requests a day per model) covers about 25 minutes of that a day in "over" mode. The rest of the day shows template lines.
- Chat moderation fails open.
- Rate limits and the answer cache live in one process.
- We have not tested the voice feature with a real microphone.
- The live load test (`docs/evidence/load-test-live-2026-12-26.md`) lost and reordered nothing, but in each run one delivery arrived more than a second late. We did not find the cause.
- A signup with an existing email returns 409. This shows that the account exists.
- Login tokens last 24 hours and cannot be revoked.

## Evidence index

| File or test | What it shows |
| --- | --- |
| `docs/evidence/load-test-*.md` | Delivery delay and replay correctness at 50, 1,000, and 3,000 fans |
| `docs/evidence/ai-eval.md` | The real model against 32 questions, with a number check on each answer |
| `server/test/ws.test.js` | Replay, the join gap, the queue, the safety net, and the limits of the hub |
| `server/test/ask.test.js` | The guardrail suite against 8 misbehaving AIs |
| `server/test/db.test.js` | The server survives a lost connection and a silent database |
| `web/src/test/liveStore.test.js` | The phone's replay, dedupe, backoff, and offline behaviour |
| CI job `chart-install` | A real cluster install, plus a database outage the match survives |
| `WALKTHROUGH.md` | The same material in plain language, with practice questions |

## Glossary

- **seq:** the number of a ball. It only goes up and never repeats.
- **hub:** the part of the server that keeps the open connections and sends each ball to them.
- **fan-out:** sending one message to many connections.
- **replay:** sending the balls a fan missed.
- **grounding:** making the AI answer only from data that we give it.
- **resync:** the server's message that tells a fan to reload the scoreboard instead of replaying.
- **p99:** 99 out of 100 deliveries were at least this fast.
