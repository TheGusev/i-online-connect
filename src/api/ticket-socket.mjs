const CONNECTING = 0;
const CLOSED = 3;

/**
 * WebSocket-like object that first obtains a one-time ticket and only then opens the real socket.
 *
 * The caller passes the legacy URL (…?token=…). The token is removed from the address and replaced
 * with ?ticket=…, so the access token never reaches proxy logs. If a ticket cannot be obtained
 * the token is used once as before, so connectivity does not depend on the new endpoint.
 * The returned object exposes the subset the app relies on: readyState, onopen, onmessage,
 * onclose, onerror, send and close. Closing before the ticket arrives never opens a socket.
 */
export function createTicketSocketFactory({ fetchTicket, createWebSocket }) {
  return function createTicketSocket(rawUrl) {
    const base = new URL(rawUrl);
    const token = base.searchParams.get("token");
    base.searchParams.delete("token");
    let inner = null;
    let closed = false;
    const socket = {
      onopen: null,
      onmessage: null,
      onclose: null,
      onerror: null,
      get readyState() {
        return inner ? inner.readyState : closed ? CLOSED : CONNECTING;
      },
      send(data) {
        if (!inner) throw new Error("WebSocket is not open yet");
        inner.send(data);
      },
      close(code, reason) {
        closed = true;
        if (inner) inner.close(code, reason);
      },
    };
    async function open() {
      let ticket = null;
      try { ticket = await fetchTicket(); } catch { ticket = null; }
      if (closed) return;
      const target = new URL(base);
      if (ticket) target.searchParams.set("ticket", ticket);
      else if (token) target.searchParams.set("token", token);
      try {
        inner = createWebSocket(target.toString());
      } catch {
        closed = true;
        if (socket.onclose) socket.onclose({ code: 1006, reason: "", wasClean: false });
        return;
      }
      inner.onopen = (event) => { if (socket.onopen) socket.onopen(event); };
      inner.onmessage = (event) => { if (socket.onmessage) socket.onmessage(event); };
      inner.onerror = (event) => { if (socket.onerror) socket.onerror(event); };
      inner.onclose = (event) => { if (socket.onclose) socket.onclose(event); };
    }
    void open();
    return socket;
  };
}
