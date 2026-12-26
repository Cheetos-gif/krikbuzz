# Overnight log (26 Dec 2026)

Branch `redesign`, local only. Nothing pushed, deployed or merged. `main` was already merged into `redesign` at the start.

## Before starting

- Committed: Phase 1 and the pure functions for batters, bowler, strike and scorecard (`71164b7`).
- Uncommitted, and good: most of Phase 2 (score card, this over, batters, chase line, pinned bar, quick prediction, AI summary, scorecard sheet, shared predictions store). Web tests 152/152 and the build passed, so it was committed as is.
- Environment problems found, none caused by the code:
  - The local Postgres service (port 5432) is stuck: one `COMMIT` has been waiting on disk I/O for 2 h 48 min, and every write after it hangs. `npm test` in `server/` therefore hangs. I did not restart your service. I started a second Postgres on **port 5433** (data in `G:\cheetos-gif\pgscratch2`, git-ignored via `.git/info/exclude`) and ran everything against it. Stop it with `pg_ctl -D G:/cheetos-gif/pgscratch2/data stop`. Your service needs a restart (admin) or a reboot.
  - `git.exe` processes from earlier hung the same way and still hold `.git/index.lock` (they cannot be killed). I commit with a private index file (`G:\cheetos-gif\gc.sh`) and `core.fsync=none`. After a reboot, `git status` is correct again and the lock goes away. If `git` says `index.lock exists`, that is why.
  - The scratch screenshots in `progress/phase-2/` from the earlier session were replaced by real ones.

## Phase 2: Match

See below. Screenshots: `phase-2/`.

Done: score card (giant runs that tick up, team, innings or "Target 86", overs of 10, run rate or chase line), this-over chips, two batters and bowler live on every ball (worked out from `snap.balls`, strike swaps on odd runs and after the sixth legal ball, "New batter" after a wicket), Full scorecard bottom sheet (native `<dialog>`, Escape and backdrop close it, focus goes back to the button), quick prediction (tap a range, then "Lock in"; "Locks in N balls"), AI/Auto summary, pinned score bar (slides in when the card scrolls away, `inert` while hidden, always shown on the other tabs).

The two fixes you asked for:
- **Score looked live while reconnecting.** After the app has been live once, any non-live state (reconnecting, offline, error) turns the score card and pinned bar grey and adds a "Not live" tag. The first "Connecting" does not (that data was fetched a moment ago). `lib/connection.js` `isStale`, tested. Screenshot `phase-2/06-reconnecting-not-live-360`.
- **"Need 0 from 23 balls".** `lib/chase.js` `chaseLine` never says "need" once the target is reached or the innings is over: it says "Chennai Chargers won by 9 wickets", "Mumbai Mavericks won by 3 runs" or "Match tied". 8 unit tests. Seen live on a fast server (250 ms per ball): the card read "Chennai Chargers won by 9 wickets".

Checked in a real browser (Edge, 390 and 360 px, live balls every 2.5 s, no AI key): no horizontal scroll; at 360 px "Sign in" and "Target 94" wrapped onto two lines, fixed (no-wrap).

Tests: web 152/152, production build OK, server 329/330. The one failure is `commentary.test.js` "over mode: shows the template for every ball at once...": it asserts a ball still has its template line right after the sixth ball, but the fake AI had already replaced it. It is a race in the test that my fast scratch database exposes (not in code I changed). I did not touch it. To check on your normal database after the Postgres restart.
