# Live load test, 26 Dec 2026

Three runs against the live backend with 50 fans, made from one laptop on an ordinary home internet connection. The
live address sits behind an HTTPS proxy. All three runs are shown, in the order they happened. None was left out.

## What held in every run

| Check | Run 1 | Run 2 | Run 3 |
| --- | --- | --- | --- |
| Fans connected | 50 of 50 | 50 of 50 | 50 of 50 |
| Balls measured | 24 | 24 | 15 |
| Missed deliveries | **0** | **0** | **0** |
| Out of order or repeated | **0** | **0** | **0** |
| Connections dropped by the server | **0** | **0** | **0** |
| Reconnect after being away (replay in order, none missing) | **PASS** (8 balls) | **PASS** (7 balls) | **PASS** (5 of 5 fans, 35 balls) |

## What did not hold: the one-second target

The brief wants every ball at every fan within one second. Each run had **one slow delivery**, while the other 49 fans
had the same ball within about 70 ms.

| Measure | Run 1 | Run 2 | Run 3 |
| --- | --- | --- | --- |
| Script | `server/scripts/load-test.mjs` | `server/scripts/load-test.mjs` | `server/scripts/load-test.js` |
| Typical delay (median) | 737 ms (upper bound) | 772 ms (upper bound) | **p50 145 ms**, p95 167 ms, p99 214 ms |
| Spread from the first fan to the last, median | 66 ms | 95 ms | 71 ms |
| Spread, worst ball | **7,633 ms** | 417 ms | **1,691 ms** |
| Worst delay | **8,138 ms** (upper bound) | 1,616 ms (upper bound) | **1,828 ms** |
| Deliveries over 1,000 ms | not counted | not counted | **1 of 750** |
| The script's own verdict | no verdict printed | no verdict printed | **FAIL** (its rule: every delivery under 1 s) |

How to read the numbers:

- `load-test.mjs` measures delay on one clock and can only give an **upper bound** ("slowest possible delay"). The true
  delay is smaller. `load-test.js` corrects for the clock difference between the laptop and the server (offset
  -557.5 ms, round trip 267 ms, so about 133 ms of uncertainty).
- A spread of 7.6 s means one fan received a ball 7.6 s after another fan did. The server sends a ball to all fans in
  one pass, and the other 49 fans were served in about 70 ms. So the late delivery was **one connection stalling**,
  or the network path to it, and not the hub being slow. **This is a reading of the numbers, not a proven cause.** It
  was not checked on the server (logs, CPU) or from a second network.
- The laptop was not the bottleneck in run 3: its own event-loop delay was p99 32 ms, max 71 ms.

## What this means

- Safe to say: nothing is lost, repeated or reordered, replay after a gap is exact, and a typical ball reaches a fan in
  about 70 to 150 ms.
- Not safe to say: "every ball reaches every fan within one second". About one delivery in 750 was later than that, in
  all three runs.
- To investigate: on the VM, watch `docker stats` and `docker compose logs app` during a run, and repeat from a
  different network. Run the same commands again after the new image is deployed.

## Commands

```sh
node server/scripts/load-test.mjs https://YOUR-HOSTNAME 50 60
node server/scripts/load-test.js --api https://YOUR-HOSTNAME --clients 50 --seconds 40 --reconnect 5 --offline-seconds 8
```

## Raw output

Run 1 (`load-test.mjs`):

```
50 fans connected. Measuring for 60 s...
balls: 24, missed deliveries: 0, out of order: 0, dropped connections: 0
spread first to last fan (ms): median 66, worst 7633
slowest possible delay to the last fan (ms): median 737, worst 8138
Reconnect test: away for 10 s...
reconnect: 8 balls after seq 72187, PASS, in order with none missing
```

Run 2 (`load-test.mjs`):

```
50 fans connected. Measuring for 60 s...
balls: 24, missed deliveries: 0, out of order: 0, dropped connections: 0
spread first to last fan (ms): median 95, worst 417
slowest possible delay to the last fan (ms): median 772, worst 1616
Reconnect test: away for 10 s...
reconnect: 7 balls after seq 72227, PASS, in order with none missing
```

Run 3 (`load-test.js`, the lines that matter):

```
- Clock offset to the server: -557.5 ms (round trip 267 ms, so about ±133.5 ms)
- Connected: 50 of 50 in 5347 ms
- Balls measured: 15 (each sent to 50 fans = 750 deliveries)
- Fans that missed a ball they should have had: 0 deliveries missing
- Duplicate deliveries: 0. Fans with a gap in their sequence: 0
- Saved-to-received latency: p50 145 ms, p95 167 ms, p99 214 ms, max 1828 ms
- Deliveries over 1000 ms: 1
- Spread across fans for the same ball (first to last): median 71 ms, max 1691 ms
- Fans the server disconnected before the end of phase 1: 0
- The test program's own event-loop delay: p50 16 ms, p99 32 ms, max 71 ms.
- Fans cut off: 5 for 8 s; together they missed 35 balls
- After reconnecting with since=<last seq>: 5 of 5 got every missed ball exactly once, in order
Result: FAIL
```

For comparison, the same fan counts on a laptop with no network in between are in `load-test-local.md`,
`load-test-1000-local.md` and `load-test-3000-local.md`: zero late deliveries, max 165 ms at 1,000 fans.
