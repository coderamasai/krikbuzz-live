import type { Duplex } from 'node:stream';
import type { LiveMessage } from '@krikbuzz/shared';
import type { Socket } from 'socket.io';
import { WebSocket } from 'ws';

/** The way to one client, whichever protocol it speaks. */
export interface ClientLink {
  /** Queues a message. Does nothing once the connection is closed. */
  send(message: LiveMessage): void;
  /**
   * Resolves when the client has room for more, or is gone. Waiting for this before
   * sending on keeps a slow client from filling the memory of the server.
   */
  ready(): Promise<void>;
}

/** Most messages go to many clients, and are turned into text only once. */
const texts = new WeakMap<LiveMessage, string>();

function toText(message: LiveMessage): string {
  let text = texts.get(message);
  if (text === undefined) {
    text = JSON.stringify(message);
    texts.set(message, text);
  }
  return text;
}

abstract class BufferedLink implements ClientLink {
  private waiting: (() => void)[] = [];

  abstract send(message: LiveMessage): void;
  /** Whether messages are waiting for the network to take them. */
  protected abstract isFull(): boolean;

  ready(): Promise<void> {
    if (!this.isFull()) return Promise.resolve();
    return new Promise((resolve) => this.waiting.push(resolve));
  }

  protected release(): void {
    for (const resolve of this.waiting.splice(0)) resolve();
  }
}

/**
 * A plain WebSocket. Every message is one JSON text frame, and frames that are sent in
 * one go reach the network in one write. For a long replay that takes a small part of
 * the time that one write for each ball would.
 */
export class PlainLink extends BufferedLink {
  private unsent = 0;
  private isGrouping = false;

  constructor(
    private readonly socket: WebSocket,
    /** The network connection below the WebSocket. */
    private readonly connection: Duplex,
  ) {
    super();
    socket.on('close', () => this.release());
  }

  send(message: LiveMessage): void {
    if (!this.isOpen()) return;
    this.group();
    this.unsent += 1;
    this.socket.send(toText(message), () => {
      this.unsent -= 1;
      if (this.unsent === 0) this.release();
    });
  }

  protected isFull(): boolean {
    return this.unsent > 0 && this.isOpen();
  }

  private group(): void {
    if (this.isGrouping) return;
    this.isGrouping = true;
    this.connection.cork();
    process.nextTick(() => {
      this.isGrouping = false;
      this.connection.uncork();
    });
  }

  private isOpen(): boolean {
    return this.socket.readyState === WebSocket.OPEN;
  }
}

/**
 * A Socket.IO client. Every message is a `message` event with one object. Socket.IO
 * collects them by itself, and here too they reach the network in one write.
 */
export class SocketIoLink extends BufferedLink {
  /** Socket.IO empties its buffer only when the network has taken what came before. */
  private isBuffering = false;

  constructor(private readonly socket: Socket) {
    super();
    socket.conn.on('packetCreate', () => {
      this.isBuffering = true;
    });
    const connection = socket.conn.request.socket;
    socket.conn.on('flush', () => connection.cork());
    socket.conn.on('drain', () => {
      connection.uncork();
      this.isBuffering = false;
      this.release();
    });
    socket.on('disconnect', () => this.release());
  }

  send(message: LiveMessage): void {
    if (this.socket.connected) this.socket.send(message);
  }

  protected isFull(): boolean {
    return this.isBuffering && this.socket.connected;
  }
}
