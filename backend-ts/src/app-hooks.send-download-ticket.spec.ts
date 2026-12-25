import Fastify from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import { registerAppHooks } from './app-hooks.js';
import type { JwtService } from './crypto/jwt.service.js';
import type { ApiTokenService } from './openapi/api-token.service.js';
import type { AuditLogService } from './audit/audit.service.js';
import type { MysqlUserRepository } from './user/user.repository.js';
import type { OpenApiCallLogService } from './openapi/open-api-call-log.service.js';

/**
 * 回归：`GET /api/v1/files/send-download?id=..&ticket=..` 被全局 preHandler 的
 * 「未登录 401 / code 1001」挡在路由之前，浏览器带票据下载直接失败。
 *
 * 根因：路由内已经做了票据 / JWT 二选一鉴权，但 `isPublicPath` 没放行这个路径，
 * preHandler 在票据验签前就返回 1001。这里断言带票据的匿名请求能进到路由、
 * 其它受保护路径仍被拦。
 */
function buildApp() {
  const app = Fastify();
  const jwt = {
    validateAccessToken: () => false,
    getUserIdFromToken: () => 42,
    getTokenType: () => 'access',
  } as unknown as JwtService;
  const apiTokenService = {
    resolveByToken: vi.fn(async () => ({ ok: false as const, reason: 'not_found' as const })),
  } as unknown as ApiTokenService;

  registerAppHooks({
    app,
    jwt,
    apiTokenService,
    openCallLogHolder: { current: null as OpenApiCallLogService | null },
    auditService: { record: vi.fn(async () => undefined) } as unknown as AuditLogService,
    userRepo: { findById: vi.fn(async () => null) } as unknown as MysqlUserRepository,
    ssoExchangePath: '/api/v1/auth/sso/exchange',
  });

  const handler = vi.fn(async (_request, reply) => reply.status(200).send({ code: 0, message: 'success', data: 'bytes' }));
  app.get('/v1/files/send-download', handler);
  app.get('/v1/ping', async (_request, reply) => reply.status(200).send({ code: 0, message: 'success', data: 'pong' }));

  return { app, handler };
}

describe('发送附件快照下载：票据请求不被全局鉴权拦成 1001', () => {
  it('带 ticket 的匿名 GET 放行到路由', async () => {
    const { app, handler } = buildApp();
    const res = await app.inject({
      method: 'GET',
      url: '/v1/files/send-download?id=03689866-1e80-414e-93d5-122224f9d2a5&ticket=body.sig',
    });
    expect(res.statusCode).toBe(200);
    expect(handler).toHaveBeenCalledTimes(1);
    await app.close();
  });

  it('其它受保护路径仍返回 401 / 1001', async () => {
    const { app } = buildApp();
    const res = await app.inject({ method: 'GET', url: '/v1/ping' });
    expect(res.statusCode).toBe(401);
    expect((res.json() as { code: number }).code).toBe(1001);
    await app.close();
  });
});
