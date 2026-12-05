export interface TicketSocket {
  onopen: ((event: Event) => void) | null;
  onmessage: ((event: MessageEvent) => void) | null;
  onclose: ((event: CloseEvent) => void) | null;
  onerror: ((event: Event) => void) | null;
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}
export function createTicketSocketFactory(dependencies: {
  fetchTicket(): Promise<string | null>;
  createWebSocket(url: string): WebSocket;
}): (url: string) => TicketSocket;
