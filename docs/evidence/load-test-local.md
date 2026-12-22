# Load and replay test

- Target: http://localhost:3000 (ws: ws://localhost:3000/ws)
- Run at: 2026-12-22T16:05:13.031Z
- Fans: 50, listening for 25 s. Limit: 1000 ms from saved to received.
- Clock offset to the server: -0.5 ms (round trip 3 ms, so about ±1.5 ms)

## Phase 1: live delivery to every fan
- Connected: **50 of 50** in 177 ms
- Balls measured: 25 (each sent to 50 fans = 1250 deliveries)
- Fans that missed a ball they should have had: **0** deliveries missing
- Duplicate deliveries: **0**. Fans with a gap in their sequence: **0**
- Saved-to-received latency: p50 23 ms, p95 48 ms, p99 55 ms, max 76 ms
- Deliveries over 1000 ms: **0**
- Spread across fans for the same ball (first to last): median 5 ms, max 27 ms

## Phase 2: fans that lose their connection catch up
- Fans cut off: 10 for 6 s; together they missed 90 balls
- After reconnecting with `since=<last seq>`: **10 of 10** got every missed ball exactly once, in order, starting right after their last ball and matching the server's own list
- Fans that stayed connected throughout, with a gap or duplicate: **0**

**Result: PASS**
