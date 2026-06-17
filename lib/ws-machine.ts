import { ReorderBuffer } from "./reorder-buffer";
import type { ServerMsg, ClientMsg, ConnectionState } from "./types";

type Callbacks = {
  onStateChange: (state: ConnectionState) => void;
  onMessages: (msgs: ServerMsg[]) => void;
};

// manages the WebSocket connection lifecycle, heartbeat responses,
// exponential backoff reconnection, and seq-ordered message delivery.
// deliberately not React — the hook wraps this.
export class WsMachine {
  private ws: WebSocket | null = null;
  private buffer = new ReorderBuffer();
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempts = 0;
  private destroyed = false;

  // Track the highest seq we've fully delivered to the consumer.
  // This is what we send in RESUME after a reconnect.
  private lastDeliveredSeq = 0;

  constructor(
    private readonly url: string,
    private readonly cbs: Callbacks
  ) {}

  connect() {
    if (this.destroyed) return;
    this.cbs.onStateChange("connecting");
    this.openSocket();
  }

  send(msg: ClientMsg) {
    if (this.ws?.readyState === WebSocket.OPEN) {
      // The server resets its seq counter to 0 on every USER_MESSAGE.
      // Reset our buffer so we don't discard the new stream's events.
      if (msg.type === "USER_MESSAGE") {
        this.buffer.reset();
      }
      this.ws.send(JSON.stringify(msg));
    }
  }

  destroy() {
    this.destroyed = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.ws?.close(1000, "unmount");
    this.ws = null;
  }

  getLastProcessedSeq(): number {
    return this.buffer.getLastProcessed();
  }

  private openSocket() {
    const ws = new WebSocket(this.url);
    this.ws = ws;

    ws.onopen = () => this.handleOpen();
    ws.onclose = (e) => this.handleClose(e.wasClean);
    ws.onerror = () => {
      // onclose will fire right after, so we don't double-act here
    };
    ws.onmessage = (e: MessageEvent<string>) => this.handleRaw(e.data);
  }

  private handleOpen() {
    this.reconnectAttempts = 0;

    const lastSeq = this.buffer.getLastProcessed();
    if (lastSeq > 0) {
      // Send RESUME first — before anything else — so the server knows
      // where to replay from. We advance the buffer past already-processed
      // seqs so replayed events that arrive again get deduplicated.
      this.send({ type: "RESUME", last_seq: lastSeq });
      this.buffer.advanceTo(lastSeq);
    }

    this.cbs.onStateChange("connected");
  }

  private handleClose(wasClean: boolean) {
    if (this.destroyed) return;
    if (wasClean) {
      this.cbs.onStateChange("idle");
      return;
    }
    this.scheduleReconnect();
  }

  private handleRaw(raw: string) {
    let msg: ServerMsg;
    try {
      msg = JSON.parse(raw) as ServerMsg;
    } catch {
      return;
    }

    // PING must be handled immediately regardless of ordering.
    // We still push it through the buffer so seq tracking stays consistent,
    // but we reply to the challenge right away.
    if (msg.type === "PING") {
      // Handle corrupt heartbeat: empty challenge is valid to echo back
      this.send({ type: "PONG", echo: msg.challenge ?? "" });
    }

    const flushed = this.buffer.push(msg);
    if (flushed.length > 0) {
      this.lastDeliveredSeq = flushed[flushed.length - 1].seq;
      this.cbs.onMessages(flushed);
    }
  }

  private scheduleReconnect() {
    this.cbs.onStateChange("reconnecting");
    // Exponential backoff: 500ms, 1s, 2s, 4s … capped at 10s
    const delay = Math.min(500 * Math.pow(2, this.reconnectAttempts), 10_000);
    this.reconnectAttempts++;

    this.reconnectTimer = setTimeout(() => {
      if (!this.destroyed) {
        this.cbs.onStateChange("connecting");
        this.openSocket();
      }
    }, delay);
  }
}
