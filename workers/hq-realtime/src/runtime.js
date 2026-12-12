/**
 * Thin seam over Workers-only globals (WebSocketPair, 101 responses) so the
 * room and router run under node:test with fakes. Production uses the defaults.
 */

/** @typedef {{ send(data: string): void, close(code?: number, reason?: string): void, serializeAttachment(value: unknown): void, deserializeAttachment(): any }} RoomSocket */

const defaults = {
  /** @returns {[RoomSocket, RoomSocket]} */
  createPair() {
    // @ts-ignore WebSocketPair exists only in the Workers runtime
    const pair = new WebSocketPair();
    return [pair[0], pair[1]];
  },
  /** @param {RoomSocket} client @param {string} protocol */
  upgradeResponse(client, protocol) {
    // @ts-ignore the webSocket response init is Workers-only
    return new Response(null, { status: 101, webSocket: client, headers: { 'sec-websocket-protocol': protocol } });
  },
};

let current = { ...defaults };

export function realtimeRuntime() {
  return current;
}

/** Test-only override. @param {Partial<typeof defaults>} overrides */
export function setRealtimeRuntimeForTests(overrides) {
  current = { ...defaults, ...overrides };
}
