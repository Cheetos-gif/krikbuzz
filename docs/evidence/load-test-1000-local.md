# Load and replay test

- Target: http://localhost:3000 (ws: ws://localhost:3000/ws)
- Run at: 2026-12-23T16:23:30.615Z
- Fans: 1000, listening for 30 s. Limit: 1000 ms from saved to received.
- Clock offset to the server: 0.0 ms (round trip 4 ms, so about ±2.0 ms)

## Phase 1: live delivery to every fan
- Connected: **1000 of 1000** in 3942 ms
- Balls measured: 12 (each sent to 1000 fans = 12000 deliveries)
- Fans that missed a ball they should have had: **0** deliveries missing
- Duplicate deliveries: **0**. Fans with a gap in their sequence: **0**
- Saved-to-received latency: p50 57 ms, p95 114 ms, p99 158 ms, max 165 ms
- Deliveries over 1000 ms: **0**
- Spread across fans for the same ball (first to last): median 79 ms, max 134 ms

## Phase 2: fans that lose their connection catch up
- Fans cut off: 100 for 8 s; together they missed 500 balls
- After reconnecting with `since=<last seq>`: **100 of 100** got every missed ball exactly once, in order, starting right after their last ball and matching the server's own list
- Fans that stayed connected throughout, with a gap or duplicate: **0**

**Result: PASS**
