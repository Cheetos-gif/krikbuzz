# Load and replay test

- Target: http://localhost:3000 (ws: ws://localhost:3000/ws)
- Run at: 2026-12-23T16:27:53.769Z
- Fans: 3000, listening for 30 s. Limit: 1000 ms from saved to received.
- Clock offset to the server: -1.5 ms (round trip 3 ms, so about ±1.5 ms)

## Phase 1: live delivery to every fan
- Connected: **3000 of 3000** in 15594 ms
- Balls measured: 13 (each sent to 3000 fans = 39000 deliveries)
- Fans that missed a ball they should have had: **0** deliveries missing
- Duplicate deliveries: **0**. Fans with a gap in their sequence: **0**
- Saved-to-received latency: p50 127 ms, p95 277 ms, p99 359 ms, max 403 ms
- Deliveries over 1000 ms: **0**
- Spread across fans for the same ball (first to last): median 210 ms, max 375 ms
- Fans the server disconnected before the end of phase 1: **0**
- The test program's own event-loop delay: p50 15 ms, p99 48 ms, max 6824 ms. If this is large, the latencies above include the TEST machine's own lag, not only the server's.

## Phase 2: fans that lose their connection catch up
- Fans cut off: 300 for 8 s; together they missed 1500 balls
- After reconnecting with `since=<last seq>`: **300 of 300** got every missed ball exactly once, in order, starting right after their last ball and matching the server's own list
- Fans that stayed connected throughout, with a gap or duplicate: **0**

**Result: PASS**
