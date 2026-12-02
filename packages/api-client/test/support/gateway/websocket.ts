type Handler<E extends Event> = ((this: WebSocket, event: E) => unknown) | null;

/**
 * Just enough of the WHATWG `WebSocket` for a client to read the plugin's
 * events: it opens on the next task, receives what the fake plugin delivers,
 * and closes on `close()` or when the plugin drops it. What the client sends is
 * ignored, as the plugin does.
 */
export class FakeWebSocket extends EventTarget {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  readonly CONNECTING = 0;
  readonly OPEN = 1;
  readonly CLOSING = 2;
  readonly CLOSED = 3;

  readonly url: string;
  readonly protocol = "";
  readonly extensions = "";
  readonly bufferedAmount = 0;
  binaryType: BinaryType = "blob";
  readyState: number = FakeWebSocket.CONNECTING;

  onopen: Handler<Event> = null;
  onmessage: Handler<MessageEvent> = null;
  onclose: Handler<CloseEvent> = null;
  onerror: Handler<Event> = null;

  constructor(url: string | URL, _protocols?: string | string[]) {
    super();
    this.url = String(url);
    setTimeout(() => {
      if (this.readyState !== FakeWebSocket.CONNECTING) return;
      this.readyState = FakeWebSocket.OPEN;
      this.fire("open", new Event("open"));
    }, 0);
  }

  send(_data: unknown): void {
    if (this.readyState === FakeWebSocket.CONNECTING) {
      throw new DOMException("WebSocket is not open", "InvalidStateError");
    }
  }

  close(code = 1000, reason = ""): void {
    this.drop(code, reason, true);
  }

  /** Called by the fake plugin: a text message from the gateway. */
  deliver(data: string): void {
    if (this.readyState !== FakeWebSocket.OPEN) return;
    this.fire("message", new MessageEvent("message", { data }));
  }

  /** Called by the fake plugin: the connection ends. */
  drop(code: number, reason: string, wasClean = false): void {
    if (this.readyState === FakeWebSocket.CLOSED) return;
    this.readyState = FakeWebSocket.CLOSED;
    const event = Object.assign(new Event("close"), { code, reason, wasClean });
    this.fire("close", event as CloseEvent);
  }

  private fire(type: "open" | "message" | "close" | "error", event: Event): void {
    const handler = this[`on${type}`] as Handler<Event>;
    handler?.call(this as unknown as WebSocket, event);
    this.dispatchEvent(event);
  }
}
