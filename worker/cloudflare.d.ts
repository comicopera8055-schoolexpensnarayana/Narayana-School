/* Minimal Cloudflare Worker types.
 *
 * The real `@cloudflare/workers-types` package is 155 MB and thousands of
 * files, which alone pushes this workspace past its file limit. The Worker
 * only touches a handful of APIs, and wrangler compiles it with esbuild
 * (which strips types without checking), so these declarations are enough for
 * `tsc` to catch real mistakes in worker/index.ts.
 */

declare class WebSocketPair {
  0: WebSocket;
  1: WebSocket;
}

interface WebSocketEventMap {
  close: Event;
  error: Event;
  message: MessageEvent;
  open: Event;
}

interface WebSocket {
  accept(): void;
  send(data: string | ArrayBuffer | ArrayBufferView): void;
  close(code?: number, reason?: string): void;
  addEventListener<K extends keyof WebSocketEventMap>(
    type: K,
    listener: (event: WebSocketEventMap[K]) => void,
  ): void;
  removeEventListener<K extends keyof WebSocketEventMap>(
    type: K,
    listener: (event: WebSocketEventMap[K]) => void,
  ): void;
  readonly readyState: number;
}

interface SqlStorageCursor {
  toArray(): Array<Record<string, unknown>>;
  one(): Record<string, unknown>;
}

interface SqlStorage {
  exec(query: string, ...bindings: unknown[]): SqlStorageCursor;
}

interface DurableObjectState {
  storage: {
    sql: SqlStorage;
  };
  blockConcurrencyWhile(callback: () => Promise<void>): void;
}

interface DurableObjectNamespace {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(request: Request): Promise<Response> };
}

interface ScheduledEvent {
  readonly scheduledTime: number;
  readonly cron: string;
}

/* Cloudflare lets a 101 response hand back the client end of a WebSocketPair,
 * which the standard DOM ResponseInit does not describe. */
interface ResponseInit {
  webSocket?: WebSocket;
}

interface Fetcher {
  fetch(request: Request): Promise<Response>;
}

interface ExportedHandler<Env = unknown> {
  fetch(request: Request, env: Env): Promise<Response>;
  scheduled?(event: ScheduledEvent, env: Env): Promise<void>;
}
