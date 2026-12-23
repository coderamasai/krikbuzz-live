import { STATUS_CODES, type IncomingMessage, type Server as HttpServer } from 'node:http';
import type { Duplex } from 'node:stream';
import {
  BadRequestException,
  HttpException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  UnauthorizedException,
  type BeforeApplicationShutdown,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpAdapterHost } from '@nestjs/core';
import { LIVE_PATH, liveQuerySchema, type LiveMessage, type LiveQuery } from '@krikbuzz/shared';
import { Server as EngineServer } from 'engine.io';
import { Server as SocketIoServer, type Socket } from 'socket.io';
import { WebSocketServer, type WebSocket } from 'ws';
import { Authenticator, bearerToken } from '../auth/authenticator.service.js';
import { ChatService } from '../chat/chat.service.js';
import { CommentaryService } from '../commentary/commentary.service.js';
import { RequestValidationPipe } from '../common/request-validation.pipe.js';
import type { Env } from '../config/env.js';
import { MatchChanges, type MatchChange } from '../matches/match-changes.service.js';
import { MatchesService } from '../matches/matches.service.js';
import { PredictionsService } from '../predictions/predictions.service.js';
import { InningsSummaryReader } from '../summaries/innings-summary-reader.js';
import { PlainLink, SocketIoLink } from './client-link.js';
import { LiveHub, type Admission } from './live-hub.service.js';
import { connectToRedis } from './redis.js';

/** Finds clients that vanished, and keeps proxies from closing a quiet connection. */
const PING_INTERVAL_MS = 25_000;
const PONG_TIMEOUT_MS = 20_000;
/** Clients have nothing to send except their token. */
const LARGEST_INPUT = 4_096;
/** Closing codes of the WebSocket protocol. */
const GOING_AWAY = 1001;
const CLOSING_TIME_MS = 1_000;

interface ServerEvents {
  message: (message: LiveMessage) => void;
}
/** Between server processes. */
interface ProcessEvents {
  matchChanged: (matchId: string, change: MatchChange) => void;
}
type LiveIoServer = SocketIoServer<Record<never, never>, ServerEvents, ProcessEvents>;

/**
 * Live updates at `/ws?matchId=<id>&since=<seq>`, for plain WebSocket clients and for
 * Socket.IO clients. Both are checked in the same way and then followed by the
 * {@link LiveHub}. Whatever clients send is ignored, so there is nothing here that
 * needs a role: the simulator is controlled through the REST API only, and chat messages
 * are sent through it too, where every one of them is authenticated, limited and moderated.
 */
@Injectable()
export class LiveServer implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger(LiveServer.name);
  private readonly validation = new RequestValidationPipe();
  private readonly plain = new WebSocketServer({ noServer: true, maxPayload: LARGEST_INPUT });
  private readonly engine = new EngineServer({
    // Without long polling, a client needs no more than one connection, so a load
    // balancer may send it to any server process.
    transports: ['websocket'],
    maxHttpBufferSize: LARGEST_INPUT,
    pingInterval: PING_INTERVAL_MS,
    pingTimeout: PONG_TIMEOUT_MS,
  });
  private readonly io: LiveIoServer = new SocketIoServer({ connectTimeout: 10_000 });
  /** Plain clients that have not answered the latest ping. */
  private readonly silent = new WeakSet<WebSocket>();
  private pingTimer: NodeJS.Timeout | undefined;
  private closeRedis: (() => void) | undefined;
  private isClosing = false;

  constructor(
    private readonly adapterHost: HttpAdapterHost,
    private readonly authenticator: Authenticator,
    private readonly matches: MatchesService,
    private readonly predictions: PredictionsService,
    private readonly chat: ChatService,
    private readonly commentary: CommentaryService,
    private readonly summaries: InningsSummaryReader,
    private readonly changes: MatchChanges,
    private readonly hub: LiveHub,
    private readonly config: ConfigService<Env, true>,
  ) {}

  onApplicationBootstrap(): void {
    const redisUrl = this.config.get('REDIS_URL', { infer: true });
    if (redisUrl) {
      const redis = connectToRedis(redisUrl, this.logger);
      this.closeRedis = redis.close;
      this.io.adapter(redis.adapter);
      this.io.on('matchChanged', (matchId, change) => this.hub.changed(matchId, change));
    }
    this.changes.subscribe((matchId, change) => {
      this.hub.changed(matchId, change);
      if (redisUrl) this.io.serverSideEmit('matchChanged', matchId, change);
    });

    this.io.bind(this.engine);
    this.io.use((socket, next) => {
      this.admitSocketIo(socket).then(
        () => next(),
        (error: unknown) => {
          const exception = this.toHttpException(error);
          next(Object.assign(new Error(exception.message), { data: exception.getResponse() }));
        },
      );
    });
    this.io.on('connection', (socket) => {
      const admission = socket.data as Admission;
      socket.on('disconnect', this.hub.connect(new SocketIoLink(socket), admission));
    });

    const server = this.adapterHost.httpAdapter.getHttpServer() as HttpServer;
    server.on('upgrade', (request: IncomingMessage, socket: Duplex, head: Buffer) => {
      void this.upgrade(request, socket, head);
    });
    this.pingTimer = setInterval(() => this.pingPlainClients(), PING_INTERVAL_MS).unref();
  }

  /** Disconnected clients come back by themselves, to another process or after the restart. */
  async beforeApplicationShutdown(): Promise<void> {
    this.isClosing = true;
    clearInterval(this.pingTimer);
    for (const socket of this.plain.clients) socket.close(GOING_AWAY, 'Server is restarting');
    await this.io.close();
    this.closeRedis?.();
    const deadline = Date.now() + CLOSING_TIME_MS;
    while (this.plain.clients.size > 0 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    for (const socket of this.plain.clients) socket.terminate();
  }

  private async upgrade(request: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
    // The HTTP server has let go of the socket, and an error without a listener is fatal.
    socket.on('error', () => socket.destroy());
    try {
      const { pathname, searchParams } = this.parseUrl(request);
      if (this.isClosing) throw new ServiceUnavailableException('The server is restarting');
      if (pathname !== LIVE_PATH && pathname !== `${LIVE_PATH}/`) {
        throw new NotFoundException(`Live updates are at ${LIVE_PATH}`);
      }
      if (searchParams.has('EIO')) {
        // Socket.IO clients hear about a refusal after the handshake, in a form they understand.
        this.engine.handleUpgrade(request, socket, head);
        return;
      }
      const admission = await this.admit(searchParams, bearerToken(request.headers.authorization));
      this.plain.handleUpgrade(request, socket, head, (client) => {
        this.followPlain(client, new PlainLink(client, socket), admission);
      });
    } catch (error) {
      this.refuse(socket, this.toHttpException(error));
    }
  }

  private async admitSocketIo(socket: Socket): Promise<void> {
    const { auth, headers } = socket.handshake;
    const token: unknown = auth['token'] ?? bearerToken(headers.authorization);
    if (token !== undefined && token !== null && typeof token !== 'string') {
      throw new UnauthorizedException('Invalid or expired token');
    }
    const { searchParams } = this.parseUrl(socket.request);
    socket.data = await this.admit(searchParams, token ?? undefined);
  }

  /**
   * Everybody may follow a match, and nobody has to log in for it. A client that does
   * present a token has to present a valid one.
   */
  private async admit(params: URLSearchParams, token: string | undefined): Promise<Admission> {
    const names = [...params.keys()];
    const repeated = Object.keys(liveQuerySchema.shape).find(
      (name) => names.filter((each) => each === name).length > 1,
    );
    if (repeated) throw new BadRequestException([`${repeated}: must be given once`]);
    const query = (await this.validation.transform<unknown>(Object.fromEntries(params), {
      type: 'query',
      schema: liveQuerySchema,
    })) as LiveQuery;
    const identity = token === undefined ? null : await this.authenticator.identify(token);
    const { matchId, include } = query;
    const [match] = await this.matches.versions([matchId]);
    if (!match) throw new NotFoundException('Match not found');
    // Asked before the client knows that it is connected. Whatever it reads from the REST
    // API after that is at least as new, so there is no gap between that and the events.
    const lastEvents = include.includes('predictions')
      ? await this.predictions.lastEvents([matchId])
      : null;
    // A client cannot have seen messages that do not exist, for example after the database
    // was restored from a backup. It would wait for them forever.
    const lastMessage = include.includes('chat')
      ? ((await this.chat.lastSequences([matchId])).get(matchId) ?? 0)
      : 0;
    const lastLine = include.includes('commentary')
      ? ((await this.commentary.lastSequences([matchId])).get(matchId) ?? 0)
      : 0;
    const lastSummary = include.includes('summaries')
      ? ((await this.summaries.lastSequences([matchId])).get(matchId) ?? 0)
      : 0;
    return {
      query,
      identity,
      lastPredictionEvent: lastEvents?.get(matchId) ?? 0,
      chatCursor: Math.min(query.chatSince ?? lastMessage, lastMessage),
      commentaryCursor: Math.min(query.commentarySince ?? lastLine, lastLine),
      summaryCursor: Math.min(query.summarySince ?? lastSummary, lastSummary),
    };
  }

  private followPlain(client: WebSocket, link: PlainLink, admission: Admission): void {
    // Errors are followed by "close", which is where a client is dealt with.
    client.on('error', () => undefined);
    client.on('pong', () => this.silent.delete(client));
    client.on('close', this.hub.connect(link, admission));
  }

  private pingPlainClients(): void {
    for (const client of this.plain.clients) {
      if (this.silent.has(client)) client.terminate();
      else {
        this.silent.add(client);
        client.ping();
      }
    }
  }

  private parseUrl(request: IncomingMessage): URL {
    // Only the path and the query matter. A host is needed to parse them.
    const url = URL.parse(request.url ?? '', 'http://localhost');
    if (!url) throw new BadRequestException('Malformed address');
    return url;
  }

  private toHttpException(error: unknown): HttpException {
    if (error instanceof HttpException) return error;
    this.logger.error(
      'A live connection could not be opened',
      error instanceof Error ? error.stack : error,
    );
    return new InternalServerErrorException();
  }

  /** Answers like the REST API does, before a WebSocket exists. */
  private refuse(socket: Duplex, exception: HttpException): void {
    const status = exception.getStatus();
    const body = JSON.stringify(exception.getResponse());
    socket.end(
      [
        `HTTP/1.1 ${status} ${STATUS_CODES[status] ?? ''}`,
        'Connection: close',
        'Content-Type: application/json; charset=utf-8',
        `Content-Length: ${Buffer.byteLength(body)}`,
        '',
        body,
      ].join('\r\n'),
    );
  }
}
