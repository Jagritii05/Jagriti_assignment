import http from "node:http";
import { randomUUID } from "node:crypto";
import { WebSocketServer, WebSocket, RawData } from "ws";
import {
  ServerMessage,
  ClientMessage,
  ClientLogEntry,
  ServerMode,
  ChaosConfig,
} from "./types.js";
import { selectScript } from "./scripts.js";
import { ChaosEngine, generateChaosConfig } from "./chaos.js";

// single-session server: one active client at a time.
// we keep full event history so clients can RESUME after a reconnect.


export class AgentServer {
  private mode: ServerMode;
  private httpServer: http.Server;
  private wss: WebSocketServer;
  private activeWs: WebSocket | null = null;

  // sequence counter + history for replay
  private seq: number = 0;
  private eventHistory: ServerMessage[] = [];

  //Client event log (for /log endpoint)
  private clientLog: ClientLogEntry[] = [];

  // heartbeat state
  private heartbeatInterval: ReturnType<typeof setInterval> | null = null;
  private pendingPing: { challenge: string; sentAt: number } | null = null;
  private missedPongs: number = 0;
  private readonly HEARTBEAT_INTERVAL_MS = 12_000;
  private readonly PONG_TIMEOUT_MS = 3_000;
  private pongTimeoutHandle: ReturnType<typeof setTimeout> | null = null;

  // tracks pending TOOL_ACKs so we can unblock the script when the client confirms
  private pendingAcks: Map<string, { resolve: () => void; timeout: ReturnType<typeof setTimeout> }> = new Map();

  // streaming state
  private isStreaming: boolean = false;
  private streamAbortController: AbortController | null = null;

  // chaos engine (null in normal mode)
  private chaosEngine: ChaosEngine | null = null;
  private chaosConfig: ChaosConfig | null = null;

  constructor(mode: ServerMode) {
    this.mode = mode;

    this.httpServer = http.createServer((req, res) => {
      this.handleHttp(req, res);
    });

    this.wss = new WebSocketServer({ server: this.httpServer, path: "/ws" });
    this.wss.on("connection", (ws) => this.handleConnection(ws));
  }

  listen(port: number): void {
    this.httpServer.listen(port, () => {
      console.log(`[agent-server] mode=${this.mode} port=${port}`);
      console.log(`[agent-server] WebSocket: ws://localhost:${port}/ws`);
      console.log(`[agent-server] Health:    http://localhost:${port}/health`);
      console.log(`[agent-server] Logs:      http://localhost:${port}/log`);
    });
  }


  private handleHttp(req: http.IncomingMessage, res: http.ServerResponse): void {
    // CORS headers for local dev
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");

    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.url === "/health") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        status: "ok",
        mode: this.mode,
        connected: this.activeWs !== null && this.activeWs.readyState === WebSocket.OPEN,
        seq: this.seq,
        historyLength: this.eventHistory.length,
      }));
      return;
    }

    if (req.url === "/log") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(this.clientLog, null, 2));
      return;
    }

    if (req.url === "/reset") {
      this.resetSession();
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: "reset" }));
      return;
    }

    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "not_found" }));
  }



  private handleConnection(ws: WebSocket): void {
    console.log("[agent-server] New WebSocket connection");

    // Replace previous connection
    if (this.activeWs && this.activeWs.readyState === WebSocket.OPEN) {
      console.log("[agent-server] Closing previous connection");
      this.activeWs.close(1000, "replaced");
    }

    this.stopHeartbeat();
    this.abortStream();
    this.activeWs = ws;
    this.missedPongs = 0;

    // Generate new chaos config per connection
    if (this.mode === "chaos") {
      this.chaosConfig = generateChaosConfig();
      this.chaosEngine = new ChaosEngine(this.chaosConfig);
      console.log("[agent-server] Chaos config:", JSON.stringify(this.chaosConfig));
    }

    ws.on("message", (data) => this.handleMessage(ws, data));
    ws.on("close", (code, reason) => {
      console.log(`[agent-server] Connection closed: ${code} ${reason.toString()}`);
      if (this.activeWs === ws) {
        this.stopHeartbeat();
        this.activeWs = null;
      }
    });
    ws.on("error", (err) => {
      console.error("[agent-server] WebSocket error:", err.message);
    });

    // Start heartbeat after a short delay (let client settle)
    setTimeout(() => {
      if (this.activeWs === ws && ws.readyState === WebSocket.OPEN) {
        this.startHeartbeat(ws);
      }
    }, 2000);
  }


  private handleMessage(ws: WebSocket, raw: RawData): void {
    let msg: ClientMessage;
    try {
      msg = JSON.parse(raw.toString()) as ClientMessage;
    } catch {
      this.logClient("PARSE_ERROR", { raw: raw.toString().slice(0, 200) }, "error");
      return;
    }

    switch (msg.type) {
      case "USER_MESSAGE":
        this.logClient("USER_MESSAGE", { content: msg.content }, "ok");
        this.handleUserMessage(ws, msg.content);
        break;

      case "PONG":
        this.handlePong(msg.echo);
        break;

      case "RESUME":
        this.logClient("RESUME", { last_seq: msg.last_seq }, "ok");
        this.handleResume(ws, msg.last_seq);
        break;

      case "TOOL_ACK":
        this.handleToolAck(msg.call_id);
        break;

      default:
        this.logClient("UNKNOWN_MESSAGE", { msg }, "error");
    }
  }

  // USER_MESSAGE → pick and run a script

  private handleUserMessage(ws: WebSocket, content: string): void {
    // Abort any in-progress stream
    this.abortStream();

    // Reset sequence and history for a new conversation turn
    this.seq = 0;
    this.eventHistory = [];

    if (this.chaosEngine) {
      this.chaosEngine.reset();
    }

    const script = selectScript(content);
    console.log(`[agent-server] Selected script: ${script.name} (${script.id})`);

    this.runScript(ws, script).catch((err) => {
      if (err.name !== "AbortError") {
        console.error("[agent-server] Script error:", err);
      }
    });
  }

  // RESUME → replay any events the client missed after last_seq

  private handleResume(ws: WebSocket, lastSeq: number): void {
    console.log(`[agent-server] Resume from seq=${lastSeq}, history has ${this.eventHistory.length} events`);

    const toReplay = this.eventHistory.filter((m) => m.seq > lastSeq);
    console.log(`[agent-server] Replaying ${toReplay.length} events`);

    for (const msg of toReplay) {
      this.rawSend(ws, msg);
    }

    // if stream was in progress when connection dropped, resume it
    // the abortStream() was called on disconnect, so the script
    // stopped. We don't auto-resume the script — the replayed events
    // give the client everything that was sent before the drop.
    // for a real system you'd resume the script, but for this test
    // server the replay is sufficient.
  }


  private handlePong(echo: string): void {
    if (!this.pendingPing) {
      this.logClient("PONG", { echo, expected: null }, "unexpected");
      return;
    }

    const latency = Date.now() - this.pendingPing.sentAt;

    if (echo === this.pendingPing.challenge) {
      this.logClient("PONG", { echo, latency_ms: latency }, "ok");
      this.missedPongs = 0;
    } else {
      this.logClient("PONG", {
        echo,
        expected: this.pendingPing.challenge,
        latency_ms: latency,
      }, "wrong_challenge");
    }

    this.pendingPing = null;
    if (this.pongTimeoutHandle) {
      clearTimeout(this.pongTimeoutHandle);
      this.pongTimeoutHandle = null;
    }
  }


  private handleToolAck(callId: string): void {
    const pending = this.pendingAcks.get(callId);
    if (pending) {
      this.logClient("TOOL_ACK", { call_id: callId }, "ok");
      clearTimeout(pending.timeout);
      this.pendingAcks.delete(callId);
      pending.resolve();
    } else {
      this.logClient("TOOL_ACK", { call_id: callId }, "unexpected");
    }
  }


  private async runScript(ws: WebSocket, script: typeof import("./scripts.js").RESPONSE_SCRIPTS[number]): Promise<void> {
    const streamId = `s_${randomUUID().slice(0, 8)}`;
    const abort = new AbortController();
    this.streamAbortController = abort;
    this.isStreaming = true;

    try {
      for (const event of script.events) {
        if (abort.signal.aborted) return;
        if (ws.readyState !== WebSocket.OPEN) return;

        switch (event.kind) {
          case "context": {
            const msg: ServerMessage = {
              type: "CONTEXT_SNAPSHOT",
              seq: this.nextSeq(),
              context_id: event.context_id,
              data: event.data,
            };
            await this.sendMessage(ws, msg);
            break;
          }

          case "token": {
            const msg: ServerMessage = {
              type: "TOKEN",
              seq: this.nextSeq(),
              text: event.text,
              stream_id: streamId,
            };
            await this.sendMessage(ws, msg);
            // Token delay: 30–80ms in normal, variable in chaos
            const baseDelay = 30 + Math.random() * 50;
            await this.delay(baseDelay, abort.signal);
            break;
          }

          case "tool_call": {
            const callId = `tc_${randomUUID().slice(0, 8)}`;

            // send the tool call event first
            const callMsg: ServerMessage = {
              type: "TOOL_CALL",
              seq: this.nextSeq(),
              call_id: callId,
              tool_name: event.tool_name,
              args: event.args,
              stream_id: streamId,
            };
            await this.sendMessage(ws, callMsg);

            // wait for the client to ACK (5s timeout before we give up and move on)
            await this.waitForAck(callId);

            // simulate tool execution taking some time
            await this.delay(800 + Math.random() * 1200, abort.signal);

            if (abort.signal.aborted) return;
            if (ws.readyState !== WebSocket.OPEN) return;

            // then send the result
            const resultMsg: ServerMessage = {
              type: "TOOL_RESULT",
              seq: this.nextSeq(),
              call_id: callId,
              result: event.result,
              stream_id: streamId,
            };
            await this.sendMessage(ws, resultMsg);

            // short pause before continuing with tokens
            await this.delay(200, abort.signal);
            break;
          }
        }
      }

      // stream finished — flush any buffered chaos messages then send STREAM_END
      if (!abort.signal.aborted && ws.readyState === WebSocket.OPEN) {
        // flush anything still sitting in the chaos reorder buffer
        if (this.chaosEngine) {
          const remaining = this.chaosEngine.flush();
          for (const msg of remaining) {
            this.rawSend(ws, msg);
          }
        }

        const endMsg: ServerMessage = {
          type: "STREAM_END",
          seq: this.nextSeq(),
          stream_id: streamId,
        };
        await this.sendMessage(ws, endMsg);
      }
    } finally {
      this.isStreaming = false;
      this.streamAbortController = null;
    }
  }


  private async sendMessage(ws: WebSocket, message: ServerMessage): Promise<void> {
    if (ws.readyState !== WebSocket.OPEN) return;

    // always store the clean version in history, not the chaos-mutated one
    this.eventHistory.push(message);

    if (this.chaosEngine) {
      // check if it's time to drop the connection
      if (this.chaosEngine.shouldDropConnection()) {
        console.log("[chaos] Dropping connection");
        ws.terminate();
        return;
      }

      // run through the chaos pipeline (may add delay, reorder, or duplicate)
      const { messages, delayMs } = this.chaosEngine.process(message);

      if (delayMs > 0) {
        console.log(`[chaos] Latency spike: ${Math.round(delayMs)}ms`);
        await new Promise<void>((resolve) => setTimeout(resolve, delayMs));
      }

      for (const msg of messages) {
        this.rawSend(ws, msg);
      }
    } else {
      this.rawSend(ws, message);
    }
  }

  private rawSend(ws: WebSocket, message: ServerMessage): void {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(message));
    }
  }


  private startHeartbeat(ws: WebSocket): void {
    this.stopHeartbeat();

    this.heartbeatInterval = setInterval(() => {
      if (ws.readyState !== WebSocket.OPEN) {
        this.stopHeartbeat();
        return;
      }

      // if we still have a pending ping, the client missed it
      if (this.pendingPing) {
        this.missedPongs++;
        this.logClient("PONG_TIMEOUT", {
          challenge: this.pendingPing.challenge,
          missed_count: this.missedPongs,
        }, "violation");

        if (this.missedPongs >= 3) {
          console.log("[agent-server] 3 missed PONGs — terminating connection");
          this.logClient("CONNECTION_TERMINATED", { reason: "missed_pongs" }, "violation");
          ws.terminate();
          this.stopHeartbeat();
          return;
        }
      }

      // generate a random challenge string for the PING
      let challenge = randomUUID().slice(0, 8);

      // in chaos mode, sometimes send an empty challenge to test client handling
      if (this.chaosEngine && this.chaosEngine.shouldCorruptPing()) {
        console.log("[chaos] Sending corrupt PING (empty challenge)");
        challenge = "";
      }

      const pingMsg: ServerMessage = {
        type: "PING",
        seq: this.nextSeq(),
        challenge,
      };

      this.pendingPing = { challenge, sentAt: Date.now() };

      // ping needs to be in history too so it can be replayed on RESUME
      this.eventHistory.push(pingMsg);
      this.rawSend(ws, pingMsg);

      // set a timeout — if pong doesn't come in time, the next heartbeat tick will count it as missed
      this.pongTimeoutHandle = setTimeout(() => {
        if (this.pendingPing && this.pendingPing.challenge === challenge) {
          // will be caught on next heartbeat tick
        }
      }, this.PONG_TIMEOUT_MS);
    }, this.HEARTBEAT_INTERVAL_MS);
  }

  private stopHeartbeat(): void {
    if (this.heartbeatInterval) {
      clearInterval(this.heartbeatInterval);
      this.heartbeatInterval = null;
    }
    if (this.pongTimeoutHandle) {
      clearTimeout(this.pongTimeoutHandle);
      this.pongTimeoutHandle = null;
    }
    this.pendingPing = null;
  }


  private waitForAck(callId: string): Promise<void> {
    return new Promise<void>((resolve) => {
      const timeout = setTimeout(() => {
        if (this.pendingAcks.has(callId)) {
          console.log(`[agent-server] TOOL_ACK timeout for ${callId}`);
          this.logClient("TOOL_ACK_TIMEOUT", { call_id: callId }, "violation");
          this.pendingAcks.delete(callId);
          resolve();
        }
      }, 5000);

      this.pendingAcks.set(callId, { resolve, timeout });
    });
  }


  private nextSeq(): number {
    return ++this.seq;
  }

  private delay(ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(resolve, ms);
      if (signal) {
        const onAbort = () => {
          clearTimeout(timer);
          reject(new DOMException("Aborted", "AbortError"));
        };
        if (signal.aborted) {
          clearTimeout(timer);
          reject(new DOMException("Aborted", "AbortError"));
          return;
        }
        signal.addEventListener("abort", onAbort, { once: true });
      }
    });
  }

  private abortStream(): void {
    if (this.streamAbortController) {
      this.streamAbortController.abort();
      this.streamAbortController = null;
    }
    this.isStreaming = false;

    // clear pending ACKs so the script loop doesn't get stuck waiting
    for (const [, entry] of this.pendingAcks) {
      clearTimeout(entry.timeout);
      entry.resolve();
    }
    this.pendingAcks.clear();
  }

  private resetSession(): void {
    this.abortStream();
    this.stopHeartbeat();
    this.seq = 0;
    this.eventHistory = [];
    this.clientLog = [];
    this.missedPongs = 0;
    if (this.chaosEngine) {
      this.chaosEngine.reset();
    }
    console.log("[agent-server] Session reset");
  }

  private logClient(type: string, data: Record<string, unknown>, verdict: string): void {
    this.clientLog.push({
      timestamp: Date.now(),
      type,
      data,
      verdict,
    });
  }
}
