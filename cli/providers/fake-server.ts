/**
 * A fake AI server on 127.0.0.1, port 0, for the tests: it records every request (method, path,
 * headers, parsed body) and answers from a queue of canned replies, the last one repeating.
 */
import { createServer, type IncomingHttpHeaders, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

/**
 * Localhost only, enforced: every test file imports this module, and from then on a fetch to any host
 * but 127.0.0.1, localhost or ::1 is refused before it leaves, and noted. A noted one fails the test
 * file at exit, so a test can't pass by catching the refusal as a "couldn't reach" error.
 */
export const offHost: string[] = [];
const LOCAL = new Set(["127.0.0.1", "localhost", "[::1]"]);
const realFetch = globalThis.fetch;
globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(typeof input === "string" || input instanceof URL ? input : input.url);
  if (!LOCAL.has(url.hostname)) {
    offHost.push(url.origin);
    return Promise.reject(new Error(`test guard: ${url.origin} is not localhost`));
  }
  return realFetch(input, init);
}) as typeof fetch;
process.on("exit", () => {
  if (!offHost.length) return;
  process.stderr.write(`test guard: tried to reach ${offHost.join(", ")}\n`);
  process.exitCode = 1;
});

export interface Seen {
  method: string;
  path: string;
  headers: IncomingHttpHeaders;
  body: any;
}

/** A canned reply: a status and JSON (or text) body, headers, or a socket dropped / never answered. */
export type Canned = { status?: number; json?: unknown; text?: string; headers?: Record<string, string> } | "drop" | "hang";

export interface Fake {
  url: string;
  seen: Seen[];
  close(): Promise<void>;
}

export async function fakeServer(replies: Canned[] | ((seen: Seen, n: number) => Canned)): Promise<Fake> {
  const seen: Seen[] = [];
  const hanging = new Set<ServerResponse>();
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => (raw += d));
    req.on("end", () => {
      let body: unknown = raw;
      try {
        body = JSON.parse(raw);
      } catch {
        // kept as text
      }
      const one: Seen = { method: req.method ?? "", path: req.url ?? "", headers: req.headers, body };
      seen.push(one);
      const n = seen.length - 1;
      const reply = typeof replies === "function" ? replies(one, n) : (replies[Math.min(n, replies.length - 1)] ?? { status: 500 });
      if (reply === "drop") return req.socket.destroy();
      if (reply === "hang") return void hanging.add(res);
      res.writeHead(reply.status ?? 200, { "content-type": reply.json !== undefined ? "application/json" : "text/plain", ...reply.headers });
      res.end(reply.json !== undefined ? JSON.stringify(reply.json) : (reply.text ?? ""));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    seen,
    close: () =>
      new Promise<void>((resolve) => {
        for (const r of hanging) r.destroy();
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

/** A sleep that waits for nothing but notes how long it was asked to wait, and still honours a stop. */
export function noteSleeps(): { waits: number[]; sleep: (ms: number, signal?: AbortSignal) => Promise<void> } {
  const waits: number[] = [];
  return {
    waits,
    sleep: async (ms, signal) => {
      waits.push(ms);
      if (signal?.aborted) throw new Error("stopped");
    },
  };
}
