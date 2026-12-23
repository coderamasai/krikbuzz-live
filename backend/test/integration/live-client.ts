import type { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  LIVE_PATH,
  liveMessageSchema,
  type BallMessage,
  type ChatMessageEvent,
  type CommentaryEvent,
  type InningsSummaryEvent,
  type LiveMessage,
} from '@krikbuzz/shared';
import { io } from 'socket.io-client';
import { WebSocket } from 'ws';
import type { TestApp } from './test-app.js';

export interface LiveOptions {
  matchId?: string;
  since?: number | string;
  include?: string;
  chatSince?: number | string;
  commentarySince?: number | string;
  summarySince?: number | string;
  token?: unknown;
}

/** A connected client that keeps everything it receives. */
export class LiveClient {
  readonly messages: LiveMessage[] = [];
  /** When each message arrived. */
  readonly arrivals: number[] = [];
  isClosed = false;
  closeCode: number | undefined;

  constructor(readonly disconnect: () => void) {}

  receive(data: unknown): void {
    // Checks every message against the contract.
    this.messages.push(liveMessageSchema.parse(data));
    this.arrivals.push(Date.now());
  }

  get ballMessages(): BallMessage[] {
    return this.messages.filter((message) => message.type === 'ball');
  }

  get balls(): number[] {
    return this.ballMessages.map(({ seq }) => seq);
  }

  get chatMessages(): ChatMessageEvent[] {
    return this.messages.filter((message) => message.type === 'chat:message');
  }

  /** The numbers of the chat messages, in the order they arrived. */
  get chat(): number[] {
    return this.chatMessages.map(({ message }) => message.sequence);
  }

  get commentaryEvents(): CommentaryEvent[] {
    return this.messages.filter(
      (message) => message.type === 'commentary' || message.type === 'commentary:unavailable',
    );
  }

  /** The `commentarySeq` of each commentary event, in the order they arrived. */
  get commentary(): number[] {
    return this.commentaryEvents.map(({ commentarySeq }) => commentarySeq);
  }

  get summaryEvents(): InningsSummaryEvent[] {
    return this.messages.filter(
      (message) =>
        message.type === 'innings:summary' || message.type === 'innings:summary:unavailable',
    );
  }

  /** The `summarySeq` of each innings summary event, in the order they arrived. */
  get summaries(): number[] {
    return this.summaryEvents.map(({ summarySeq }) => summarySeq);
  }
}

/** The answer to a client that was not let in. */
export class RefusedError extends Error {
  constructor(readonly response: { statusCode: number; message: unknown }) {
    super(JSON.stringify(response));
  }
}

export const portOf = (app: TestApp): number => (app.getHttpServer().address() as AddressInfo).port;

function toQuery({
  matchId = 'demo',
  since,
  include,
  chatSince,
  commentarySince,
  summarySince,
}: LiveOptions): Record<string, string> {
  return {
    matchId,
    ...(since !== undefined && { since: String(since) }),
    ...(include !== undefined && { include }),
    ...(chatSince !== undefined && { chatSince: String(chatSince) }),
    ...(commentarySince !== undefined && { commentarySince: String(commentarySince) }),
    ...(summarySince !== undefined && { summarySince: String(summarySince) }),
  };
}

export type Connect = (port: number, options?: LiveOptions) => Promise<LiveClient>;

/** What any WebSocket library does: the address of the contract, and JSON text in return. */
export const connectPlain: Connect = (port, options = {}) =>
  new Promise((resolve, reject) => {
    const query = new URLSearchParams(toQuery(options)).toString();
    const socket = new WebSocket(`ws://127.0.0.1:${port}${LIVE_PATH}?${query}`, {
      headers:
        typeof options.token === 'string' ? { Authorization: `Bearer ${options.token}` } : {},
    });
    const client = new LiveClient(() => socket.terminate());
    socket.on('message', (data: Buffer, isBinary) => {
      if (isBinary) throw new Error('Unexpected binary message');
      client.receive(JSON.parse(data.toString()));
    });
    socket.on('open', () => resolve(client));
    socket.on('close', (code) => {
      client.isClosed = true;
      client.closeCode = code;
    });
    socket.on('error', reject);
    socket.on('unexpected-response', (_request, response) => {
      let body = '';
      response.on('data', (chunk: Buffer) => (body += chunk.toString()));
      response.on('end', () => {
        reject(new RefusedError(JSON.parse(body) as RefusedError['response']));
      });
    });
  });

export const connectSocketIo: Connect = (port, options = {}) =>
  new Promise((resolve, reject) => {
    const socket = io(`http://127.0.0.1:${port}`, {
      path: LIVE_PATH,
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
      query: toQuery(options),
      auth: options.token === undefined ? {} : { token: options.token },
    });
    const client = new LiveClient(() => socket.disconnect());
    socket.on('message', (data) => client.receive(data));
    socket.on('connect', () => resolve(client));
    socket.on('disconnect', () => (client.isClosed = true));
    socket.on('connect_error', (error) => {
      socket.disconnect();
      const { data } = error as { data?: RefusedError['response'] };
      reject(data ? new RefusedError(data) : error);
    });
  });

export async function until(what: string, condition: () => boolean, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
    await sleep(5);
  }
}

export const range = (first: number, last: number): number[] =>
  Array.from({ length: Math.max(0, last - first + 1) }, (_, index) => first + index);
