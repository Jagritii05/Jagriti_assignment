# Architecture Decisions

## WebSocket seq ordering and deduplication

I used a `Map<number, ServerMsg>` inside a `ReorderBuffer` class. The buffer tracks `nextExpected` — the next seq we need before we can flush to the consumer. When a message arrives we insert it into the map and try to drain a contiguous run starting at `nextExpected`.

This gives O(1) insert and O(k) flush where k is the number of messages flushed in one go. A sorted array or heap would work too, but the map lets us dedup cheaply: if `msg.seq < nextExpected` we drop it (already processed), and if the key already exists we drop it (duplicate in flight). No extra set needed.

After reconnection I call `advanceTo(lastSeq)` which moves `nextExpected` forward and clears any buffered entries below that point. This means replayed events the DOM already shows get silently discarded — the consumer never sees them twice.

**Protocol race in TOOL_ACK:** The spec says the server waits up to 5 seconds for TOOL_ACK before sending TOOL_RESULT anyway. The race is: if the connection drops after TOOL_CALL but before we send TOOL_ACK, the server will timeout, log a violation, and send the result. On reconnect we send RESUME and the server replays both TOOL_CALL and TOOL_RESULT. Our buffer deduplicates the events we already processed, so the tool card that was showing "pending" gets the result applied on replay. The violation in the server log is unavoidable — it's a protocol gap, not a client bug.

## Preventing layout shift during tool call interruptions

Each agent message is a list of `Segment` objects rendered in order. When TOOL_CALL arrives mid-stream:

1. The last `TextSegment` gets `frozen: true` — no more tokens are appended to it.
2. A `ToolCallSegment` is pushed onto the segments array.
3. When TOOL_RESULT arrives, the segment is updated in-place (same array index, same DOM node because React keys are stable call IDs).
4. Subsequent tokens create a new unfrozen `TextSegment` below the tool card.

No existing DOM nodes move. The text that was rendered stays exactly where it was. The tool card appears below it. CSS uses `display: flex; flex-direction: column` so new children just push downward without reflowing earlier content.

## Reconnection state recovery

`WsMachine` tracks what the `ReorderBuffer` has delivered (`getLastProcessed()`). On reconnect, the first message sent is `RESUME { last_seq }`. This is done in `handleOpen()` before `onStateChange("connected")` fires, so React never sees "connected" without the resume having been sent first.

The distinction I care about is what the **DOM has consumed**, not what the socket has received. The buffer's `nextExpected - 1` is always the last seq that reached a reducer. Any seq in the buffer's pending map has been received but not delivered — so `lastProcessed` excludes it, and the server will replay it.

## 50 concurrent agent streams on one screen

The current architecture uses a single reducer for all messages. With 50 streams the bottleneck would be React reconciliation — every token dispatch re-renders the whole message list. The fix is to split state by stream: each stream owns its own React context or atom, and only the component subtree for that stream re-renders on each token. Jotai or Zustand atoms keyed by `stream_id` would work well. The `ReorderBuffer` already works per-connection, so it would need to be per-stream too, or a shared buffer that routes flushed messages to per-stream queues.

The timeline would need virtualisation (e.g. `react-virtual`) since 50 streams × ~30 events/sec = 1500 timeline rows per second.

## 100x longer responses (full document generation)

The main problem shifts from rendering throughput to memory. A 100x longer response means the `ChatMessage.segments[].text` string grows very large. Concatenating strings in a reducer on every token is O(n) in the total response length, which becomes expensive.

Two changes I'd make: (1) store the text as a `string[]` array of chunks rather than a pre-joined string, and join only for display — or better, render chunks directly as `<span>` nodes using a stable key per chunk so React doesn't reconcile the whole string. (2) Virtualise the message list so only visible segments are in the DOM. For document generation specifically you'd probably want a different rendering mode — paged or section-based — rather than a linear chat layout.
