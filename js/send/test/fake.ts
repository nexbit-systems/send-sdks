// A local stand-in for the Send API over real HTTP on 127.0.0.1 (no network):
// each test queues answers and reads back what the client sent.
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export interface Seen {
  method: string;
  url: string;
  headers: IncomingMessage["headers"];
  body: string;
}

export interface Answer {
  status?: number;
  json?: unknown;
  text?: string;
  headers?: Record<string, string>;
  /** Close the connection without answering. */
  drop?: boolean;
  /** Never answer (timeouts). */
  hang?: boolean;
}

export class FakeSend {
  readonly seen: Seen[] = [];
  private readonly queue: (Answer | ((s: Seen) => Answer))[] = [];
  private server!: Server;
  url = "";

  async start(): Promise<this> {
    this.server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        const s: Seen = { method: req.method ?? "", url: req.url ?? "", headers: req.headers, body: Buffer.concat(chunks).toString("utf8") };
        this.seen.push(s);
        const next = this.queue.shift() ?? { status: 404, json: { error: { type: "not_found", code: "route_not_found", message: "No answer queued" } } };
        const a = typeof next === "function" ? next(s) : next;
        if (a.hang) return;
        if (a.drop) {
          req.socket.destroy();
          return;
        }
        res.writeHead(a.status ?? 200, { "Content-Type": a.text !== undefined ? "text/plain" : "application/json", ...a.headers });
        res.end(a.text ?? (a.json === undefined ? "" : JSON.stringify(a.json)));
      });
    });
    await new Promise<void>((r) => this.server.listen(0, "127.0.0.1", r));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    return this;
  }

  answer(...a: (Answer | ((s: Seen) => Answer))[]): void {
    this.queue.push(...a);
  }

  async stop(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise<void>((r) => this.server.close(() => r()));
  }
}

export const page = <T>(data: T[], next?: string) => ({ object: "list", data, has_more: !!next, ...(next ? { next_cursor: next } : {}) });
