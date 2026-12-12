// Fakes for the Workers runtime (not a test file): DO SQL storage on node:sqlite, sockets, namespace.
import { DatabaseSync } from 'node:sqlite';
import { WorkspaceRoom } from '../../workers/hq-realtime/src/workspaceRoom.js';
import { setRealtimeRuntimeForTests } from '../../workers/hq-realtime/src/runtime.js';

export class FakeSocket {
  sent: any[] = [];
  closed: { code?: number; reason?: string } | null = null;
  attachment: unknown = null;
  peer: FakeSocket | null = null;
  send(data: string) {
    if (this.closed) throw new Error('socket closed');
    this.sent.push(JSON.parse(data));
  }
  close(code?: number, reason?: string) {
    this.closed = { code, reason };
  }
  serializeAttachment(value: unknown) {
    this.attachment = structuredClone(value);
  }
  deserializeAttachment(): any {
    return structuredClone(this.attachment);
  }
}

export function fakeSql() {
  const db = new DatabaseSync(':memory:');
  return {
    db,
    exec(query: string, ...bindings: unknown[]) {
      const stmt = db.prepare(query);
      const rows = /^\s*(SELECT|WITH)/i.test(query) ? (stmt.all(...(bindings as any[])) as any[]) : (stmt.run(...(bindings as any[])), []);
      return { toArray: () => rows, one: () => rows[0] };
    },
  };
}

export function fakeState() {
  const sockets: Array<{ ws: FakeSocket; tags: string[] }> = [];
  return {
    storage: { sql: fakeSql() },
    sockets,
    acceptWebSocket(ws: FakeSocket, tags: string[] = []) {
      sockets.push({ ws, tags });
    },
    getWebSockets(tag?: string) {
      return sockets.filter((s) => !s.ws.closed && (!tag || s.tags.includes(tag))).map((s) => s.ws);
    },
  };
}

export function installFakeRuntime() {
  const servers: FakeSocket[] = [];
  setRealtimeRuntimeForTests({
    createPair() {
      const client = new FakeSocket();
      const server = new FakeSocket();
      client.peer = server;
      server.peer = client;
      servers.push(server);
      return [client, server] as any;
    },
    upgradeResponse(client: any, protocol: string) {
      const res = new Response(null, { status: 200, headers: { 'sec-websocket-protocol': protocol, 'x-test-upgrade': '1' } });
      (res as any).webSocket = client;
      return res;
    },
  });
  return servers;
}

/** A DurableObjectNamespace stand-in: one WorkspaceRoom per name, as in production. */
export function fakeNamespace(env: Record<string, unknown>) {
  const rooms = new Map<string, { room: WorkspaceRoom; state: ReturnType<typeof fakeState> }>();
  return {
    rooms,
    idFromName(name: string) {
      return { name };
    },
    get(id: { name: string }) {
      if (!rooms.has(id.name)) {
        const state = fakeState();
        rooms.set(id.name, { room: new WorkspaceRoom(state as any, env), state });
      }
      const { room } = rooms.get(id.name)!;
      return { fetch: (request: Request) => room.fetch(request) };
    },
  };
}
