// In-memory stand-in for Postgres LISTEN/NOTIFY shared by several "instances" in one test process.
import { EventEmitter } from 'node:events';

interface FakeClient extends EventEmitter {
  channels: Set<string>;
  query: (sql: string) => Promise<{ rows: unknown[] }>;
  release: (err?: unknown) => void;
}

export function createFakePgNotifyHub() {
  const clients = new Set<FakeClient>();
  const notifications: Array<{ channel: string; payload: string }> = [];

  function notify(channel: string, payload: string) {
    notifications.push({ channel, payload });
    for (const client of clients) {
      if (client.channels.has(channel)) client.emit('notification', { channel, payload });
    }
  }

  function createPool() {
    return {
      async connect(): Promise<FakeClient> {
        const client = new EventEmitter() as FakeClient;
        client.channels = new Set();
        client.query = async (sql: string) => {
          const match = sql.match(/^(UN)?LISTEN (\w+)/);
          if (match) {
            if (match[1]) client.channels.delete(match[2]);
            else client.channels.add(match[2]);
          }
          return { rows: [] };
        };
        client.release = () => {
          clients.delete(client);
        };
        clients.add(client);
        return client;
      },
      async query(sql: string, params: string[] = []) {
        if (/pg_notify/.test(sql)) setImmediate(() => notify(params[0], params[1]));
        return { rows: [] };
      },
    };
  }

  return { createPool, notifications, listenerCount: () => clients.size };
}

export function waitFor(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const tick = () => {
      if (predicate()) return resolve();
      if (Date.now() > deadline) return reject(new Error('waitFor timed out'));
      setTimeout(tick, 10);
    };
    tick();
  });
}
