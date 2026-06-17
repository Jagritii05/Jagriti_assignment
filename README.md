# Agent Console

A Next.js application that connects to a WebSocket-based AI agent server, renders streaming responses with mid-stream tool call interruptions, displays a live protocol trace timeline, and recovers cleanly from connection drops.

## Architecture summary

State lives in a single `useReducer` in `use-agent-socket.ts`. A pure `WsMachine` class (no React) owns the WebSocket, handles reconnection with exponential backoff, sends heartbeat PONGs, and delivers seq-ordered messages via a `ReorderBuffer`. The reducer maps server messages to three independent state shapes: chat segments, timeline entries, and context snapshots.

## Connection state machine

```
         connect()
┌──────┐ ────────► ┌────────────┐  ws.onopen  ┌───────────┐
│ idle │           │ connecting │ ──────────► │ connected │
└──────┘           └────────────┘             └───────────┘
   ▲                     │                         │
   │ wasClean close       │ error/close             │ error/close
   │                      ▼                         ▼
   │               ┌──────────────┐         ┌──────────────┐
   └───────────────│ reconnecting │◄────────│ reconnecting │
                   └──────────────┘ backoff └──────────────┘
                         │
                    ws.onopen → send RESUME → connected
```

Streaming state is tracked inside chat message segments rather than as a separate state machine node:

```
TOKEN arrives → create or append to unfrozen TextSegment
TOOL_CALL     → freeze last TextSegment, push ToolCallSegment(pending)
TOOL_RESULT   → update ToolCallSegment in-place → (done)
TOKEN resumes → push new unfrozen TextSegment below tool card
STREAM_END    → mark message done, remove cursor
```

## Running locally

**1. Start the agent server**

```bash
cd agent-server
docker build -t agent-server .
docker run -p 4747:4747 agent-server

# chaos mode
docker run -p 4747:4747 agent-server --mode chaos
```

**2. Start the console**

```bash
npm install
npm run dev
```

Open `http://localhost:3000`. The app connects to `ws://localhost:4747/ws` automatically.

**3. Run tests**

```bash
npm test
```

## Project layout

```
lib/
  types.ts             protocol + app types
  reorder-buffer.ts    seq ordering, dedup
  json-diff.ts         recursive JSON diff for context inspector
  ws-machine.ts        WebSocket lifecycle, backoff, heartbeat
hooks/
  use-agent-socket.ts  React hook, state reducer
components/
  chat/                streaming chat, tool call cards
  timeline/            live protocol trace panel
  context/             JSON tree with diff highlighting
__tests__/             unit tests
agent-server/          mock backend (unmodified from assignment)
```
