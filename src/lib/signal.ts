export interface GuestPreview {
  caps?: Record<string, boolean>;
  device?: {
    name?: string;
    platform?: string;
    browser?: string;
    screen?: string;
    language?: string;
    timezone?: string;
  };
}

export type ServerMessage =
  | { t: 'room'; token: string; expiresAt: number }
  | { t: 'joined'; role: 'guest' }
  | { t: 'peer-joined'; guest?: GuestPreview }
  | { t: 'peer-left' }
  | { t: 'approved'; caps?: Record<string, boolean> }
  | { t: 'denied'; reason?: string }
  | { t: 'signal'; data: unknown }
  | { t: 'error'; code: string; message: string }
  | { t: 'expired' }
  | { t: 'pong' };

export function signalUrl(): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws`;
}

export class SignalClient {
  private readonly socket: WebSocket;
  private handler: ((message: ServerMessage) => void) | null = null;
  private buffer: ServerMessage[] = [];
  private closedByUser = false;

  onClose: () => void = () => {};

  private constructor(url: string) {
    this.socket = new WebSocket(url);
    this.socket.addEventListener('message', (event) => {
      let message: ServerMessage;
      try {
        message = JSON.parse(String(event.data)) as ServerMessage;
      } catch {
        return;
      }
      if (this.handler) this.handler(message);
      else this.buffer.push(message);
    });
    this.socket.addEventListener('close', () => {
      if (!this.closedByUser) this.onClose();
    });
  }

  static open(timeoutMs = 10_000): Promise<SignalClient> {
    const client = new SignalClient(signalUrl());
    return new Promise((resolve, reject) => {
      const timer = window.setTimeout(() => {
        client.close();
        reject(new Error('Signaling connection timed out'));
      }, timeoutMs);
      client.socket.addEventListener(
        'open',
        () => {
          window.clearTimeout(timer);
          resolve(client);
        },
        { once: true },
      );
      client.socket.addEventListener(
        'error',
        () => {
          window.clearTimeout(timer);
          reject(new Error('Signaling connection failed'));
        },
        { once: true },
      );
    });
  }

  setHandler(handler: (message: ServerMessage) => void): void {
    this.handler = handler;
    for (const message of this.buffer.splice(0)) handler(message);
  }

  send(message: Record<string, unknown>): void {
    if (this.socket.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message));
  }

  close(): void {
    this.closedByUser = true;
    try {
      this.socket.close();
    } catch {
      // already closed
    }
  }
}
