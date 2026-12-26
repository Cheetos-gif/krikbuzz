# Fixes from the live test (25 Dec 2026)

Paste the block below into omp.

---

Work on `main`'s behaviour, not the redesign, and make small commits. Ask me before you push or deploy.

**1. Make one link serve the website, `/api` and `/ws`.**
Problem: https://krikbuzz-alpha.vercel.app/api/health and /api/matches return 404, and a WebSocket to
wss://krikbuzz-alpha.vercel.app/ws fails. The API and `/ws` only work on https://api-krikbuzz.upayan.dev.
A contract test that uses the website link as its only base URL would fail every check.
- Make the Node server also serve the built React site: static files from the client's build folder, then a fallback
  to index.html for page routes.
- The fallback must never catch `/api/*` or `/ws`. Unknown `/api` paths must still return a JSON 404.
- `GET /` on the API host returns {"name":"krikbuzz","status":"ok"} today. Check whether the host's health check uses
  it. If so, point the health check at /api/health first.
- In that build, let the client use its own origin for the API and WebSocket when no API URL is set.
- Keep the Vercel site working as it does now.
- Add a test: `/` returns HTML, `/api/health` returns {"status":"ok"}, `/api/nope` returns a JSON 404,
  and `/ws?matchId=demo&since=0` connects.

**2. Decide what `GET /api/matches/:id/balls` does past 500 balls.**
The contract says "every ball after seq". The server returns the first 500 and sets `more` and `nextSince`.
A test that ignores `more` would think balls are missing if it asks from more than 500 balls back (about 20 minutes).
Do not remove the limit completely: the match has over 71,000 balls, and all of them would be about 35 MB.
Raise the limit to 2,000, keep `more` and `nextSince`, and explain it in the README next to the endpoint.

**3. Copy `load-test.mjs` into `scripts/`** and save a passing run in `docs/evidence/`.

---

# Part 2: signed-in features (tested 26 Dec 2026, just after midnight IST)

Paste this block into omp after part 1.

**4. AI commentary is not showing up (most important).**
The brief asks for one line of AI commentary for every ball. On the live site, all 29 `commentary` messages seen while a
fan was connected had `"source":"template"`. The last 400 stored balls also use only 24 fixed sentence patterns.
- Find out why before changing anything. Check the server logs, the Groq key and model name on the live host, the
  per-minute budget, the timeout, and the check for whether fans are watching. Tell me the cause.
- Chat moderation does block abuse on the live site, so compare how the two features call Groq.
- Work within Groq's limits. One call can write lines for several balls at once, such as the over just bowled.
- Never delay a ball for commentary. Keep the template as the fallback, and use only the ball's own data.
- Log how many lines came from the AI and how many from the template, so I can see it working.

**5. "Ask" mixes up the innings and the match.**
During the 2nd innings (Chennai Chargers 8/1), "Who is the top scorer in this innings?" answered with
"Rohan Iyer (Mumbai Mavericks) ... 42 runs off 23 balls", who batted in the 1st innings.
Karthik Raman was top scorer in that innings, with 6.
- "this innings" must use the current innings. "first/second innings" and team names must use that innings.
  With no innings mentioned, use the whole match and say "in the match so far".
- "What is the score and the required run rate?" gave only the chase. It must also give the score, such as 8/1.
- Add unit tests for these questions.

**6. Predictions for later overs: keep this as it is.**
The API accepts any over of the current innings that has not started. That is deliberate (see docs/PLAN.md, M4) and the
new over picker depends on it. Don't restrict it to the next over. Note the reason in the design decisions doc.

**7. Raise the minimum password length from 4 to 8** for new sign-ups only, so existing accounts can still log in.
Change the hint on the sign-up page too.
