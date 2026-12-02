import type { FastifyInstance } from 'fastify';
import websocket from '@fastify/websocket';
import type { StreamingWsHandler } from './streaming-ws-handler.js';
import type { WsSocket } from './streaming-ws-registry.js';
import { WS_OPEN } from './streaming-ws-registry.js';
import type { TerminalSocket, TerminalWsHandler } from '../../harness/terminal/terminal-ws-handler.js';
import { resolveIp } from '../../audit/audit.interceptor.js';
import { startWsIdleWatch } from './ws-idle-watch.js';

export interface AttachWebSocketDeps {
  handler: StreamingWsHandler;
  idleTimeoutMs?: number;
  terminalHandler: TerminalWsHandler;
  terminalIdleTimeoutMs?: number;
}

export async function attachWebSocket(app: FastifyInstance, deps: AttachWebSocketDeps): Promise<void> {
  await app.register(websocket, {
    options: {
      // 浏览器直播超清 JPEG 上限 2 MiB；二进制帧仅加 12 字节头，legacy JSON
      // 还需 base64 膨胀，故共享 WebSocket 插件统一留 4 MiB。
      maxPayload: 4 * 1024 * 1024,
    },
  });
  const idleTimeoutMs = deps.idleTimeoutMs ?? 90_000;
  const terminalIdleTimeoutMs = deps.terminalIdleTimeoutMs ?? 90_000;

  app.get('/ws/stream', { websocket: true }, (socket) => {
    const wrapped: WsSocket = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      get readyState() { return socket.readyState === socket.OPEN ? WS_OPEN : socket.readyState; },
      send(data: string | Buffer) { socket.send(data); },
      close(code?: number, reason?: string) { socket.close(code, reason); },
    };
    let lastActivity = Date.now();
    const idleTimer = setInterval(() => {
      if (Date.now() - lastActivity > idleTimeoutMs) {
        socket.close(1001, 'idle timeout');
      }
    }, 15_000);
    const idleWatch = startWsIdleWatch(socket, { idleTimeoutMs });
    socket.on('message', (raw: Buffer | string, isBinary?: boolean) => {
      lastActivity = Date.now();
      idleWatch.noteActivity();
      if (isBinary === true) {
        deps.handler.processBinaryMessage(wrapped, typeof raw === 'string' ? Buffer.from(raw, 'utf8') : raw);
        return;
      }
      const text = typeof raw === 'string' ? raw : raw.toString('utf8');
      // 处理顺序由 handler 内部按连接串行保证（首帧 auth 含异步查库），这里不 await 以免阻塞收包
      void deps.handler.handleTextMessage(wrapped, text);
    });
    socket.on('close', () => {
      idleWatch.stop();
      deps.handler.afterConnectionClosed(wrapped);
    });
    socket.on('error', () => {
      idleWatch.stop();
      deps.handler.handleTransportError(wrapped);
    });
  });

  // 云端终端通道：必须与 /ws/stream 同 scope 且在 register(websocket) 之后声明
  // （@fastify/websocket 是 fastify-plugin 包装，二次 register 会 FST_ERR_DEC_ALREADY_PRESENT）。
  app.get('/ws/terminal', { websocket: true }, (socket, request) => {
    const ip = resolveIp(request.headers as Record<string, string | string[] | undefined>, request.ip) ?? null;
    const wrapped: TerminalSocket = {
      id: `term-ws-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      get readyState() { return socket.readyState === socket.OPEN ? WS_OPEN : socket.readyState; },
      get bufferedAmount() { return socket.bufferedAmount ?? 0; },
      ip,
      send(data: string) { socket.send(data); },
      close(code?: number, reason?: string) { socket.close(code, reason); },
    };
    let lastActivity = Date.now();
    const idleTimer = setInterval(() => {
      if (Date.now() - lastActivity > terminalIdleTimeoutMs) {
        socket.close(1001, 'idle timeout');
      }
    }, 15_000);
    socket.on('message', (raw: Buffer | string) => {
      lastActivity = Date.now();
      const text = typeof raw === 'string' ? raw : raw.toString('utf8');
      void deps.terminalHandler.handleTextMessage(wrapped, text);
    });
    socket.on('close', () => {
      clearInterval(idleTimer);
      deps.terminalHandler.afterConnectionClosed(wrapped);
    });
    socket.on('error', () => {
      clearInterval(idleTimer);
      deps.terminalHandler.handleTransportError(wrapped);
    });
    socket.on('pong', () => { lastActivity = Date.now(); });
  });
}
