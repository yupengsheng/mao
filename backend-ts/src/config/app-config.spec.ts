import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfig, parseJdbcUrl, resetConfigCache } from './app-config.js';

describe('app-config', () => {
  it('parses jdbc url', () => {
    const p = parseJdbcUrl('jdbc:mysql://db.example:3307/mao?useSSL=false');
    expect(p).toEqual({ host: 'db.example', port: 3307, database: 'mao' });
  });

  it('loads defaults and respects MAO_TS_PORT', () => {
    resetConfigCache();
    const prevPort = process.env.MAO_TS_PORT;
    const prevFlyway = process.env.FLYWAY_ENABLED;
    process.env.MAO_TS_PORT = '9080';
    process.env.FLYWAY_ENABLED = 'true';
    const cfg = loadConfig();
    expect(cfg.server.port).toBe(9080);
    expect(cfg.server.servlet.contextPath).toBe('/api');
    expect(cfg.spring.flyway.enabled).toBe(true);
    expect(cfg.jwt.expiration).toBe(86400000);
    expect(cfg.app.harness.skillViewsDir).toBe('./skill-views');
    if (prevPort === undefined) {
      delete process.env.MAO_TS_PORT;
    } else {
      process.env.MAO_TS_PORT = prevPort;
    }
    if (prevFlyway === undefined) {
      delete process.env.FLYWAY_ENABLED;
    } else {
      process.env.FLYWAY_ENABLED = prevFlyway;
    }
    resetConfigCache();
  });

  it('FLYWAY_ENABLED=false disables schema migrate', () => {
    resetConfigCache();
    const prev = process.env.FLYWAY_ENABLED;
    process.env.FLYWAY_ENABLED = 'false';
    const cfg = loadConfig();
    expect(cfg.spring.flyway.enabled).toBe(false);
    if (prev === undefined) {
      delete process.env.FLYWAY_ENABLED;
    } else {
      process.env.FLYWAY_ENABLED = prev;
    }
    resetConfigCache();
  });
});

describe('cloud runtime config', () => {
  const ENV_KEYS = [
    'MAO_CLOUD_RUNTIME', 'MAO_CONTAINER_IDLE_MINUTES', 'MAO_CONTAINER_IMAGE',
    'MAO_CONTAINER_CHANNEL_DIR', 'MAO_CONTAINER_DIST_DIR',
    'MAO_CONTAINER_MEMORY_MB', 'MAO_CONTAINER_CPUS',
  ];

  function withEnv(env: Record<string, string | undefined>, fn: () => void): void {
    const prev: Record<string, string | undefined> = {};
    for (const key of ENV_KEYS) {
      prev[key] = process.env[key];
      if (env[key] === undefined) delete process.env[key];
      else process.env[key] = env[key];
    }
    try {
      resetConfigCache();
      fn();
    } finally {
      for (const key of ENV_KEYS) {
        if (prev[key] === undefined) delete process.env[key];
        else process.env[key] = prev[key];
      }
      resetConfigCache();
    }
  }

  it('defaultsToHostModeWithStandardContainerLimits', () => {
    withEnv({}, () => {
      const cfg = loadConfig();
      expect(cfg.app.cloudRuntime.mode).toBe('host');
      expect(cfg.app.cloudRuntime.container.idleMinutes).toBe(60);
      expect(cfg.app.cloudRuntime.container.maxLifetimeHours).toBe(72);
      expect(cfg.app.cloudRuntime.container.memoryMb).toBe(2048);
      expect(cfg.app.cloudRuntime.container.image).toBe('mao-runtime:latest');
      expect(cfg.app.cloudRuntime.container.network).toBe('bridge');
    });
  });

  it('envOverridesEnableDockerAndPaths', () => {
    withEnv({
      MAO_CLOUD_RUNTIME: 'docker',
      MAO_CONTAINER_IDLE_MINUTES: '30',
      MAO_CONTAINER_IMAGE: 'mao-runtime:v9',
      MAO_CONTAINER_CHANNEL_DIR: '/tmp/chan',
      MAO_CONTAINER_DIST_DIR: '/tmp/dist',
    }, () => {
      const cfg = loadConfig();
      expect(cfg.app.cloudRuntime.mode).toBe('docker');
      expect(cfg.app.cloudRuntime.container.idleMinutes).toBe(30);
      expect(cfg.app.cloudRuntime.container.image).toBe('mao-runtime:v9');
      expect(cfg.app.cloudRuntime.container.channelDir).toBe('/tmp/chan');
      expect(cfg.app.cloudRuntime.container.distDir).toBe('/tmp/dist');
    });
  });
});

describe('入站合并窗口环境变量', () => {
  const ENV_KEYS = [
    'FEISHU_BOT_MERGE_WINDOW_MS',
    'DINGTALK_BOT_MERGE_WINDOW_MS',
    'WEIXIN_BOT_MERGE_WINDOW_MS',
  ];

  function withEnv(env: Record<string, string | undefined>, fn: () => void): void {
    const prev: Record<string, string | undefined> = {};
    for (const key of ENV_KEYS) {
      prev[key] = process.env[key];
      if (env[key] === undefined) delete process.env[key];
      else process.env[key] = env[key];
    }
    try {
      resetConfigCache();
      fn();
    } finally {
      for (const key of ENV_KEYS) {
        if (prev[key] === undefined) delete process.env[key];
        else process.env[key] = prev[key];
      }
      resetConfigCache();
    }
  }

  it('三端默认均为 1000ms', () => {
    withEnv({}, () => {
      const cfg = loadConfig();
      expect(cfg.feishu.bot.mergeWindowMs).toBe(1000);
      expect(cfg.dingtalk.mergeWindowMs).toBe(1000);
      expect(cfg.weixin.bot.mergeWindowMs).toBe(1000);
    });
  });

  it('WEIXIN_BOT_MERGE_WINDOW_MS 生效：0 即关闭微信合并（文档承诺的回滚开关）', () => {
    // 回归：该变量曾只写进文档没有接线，运维配 0 后微信合并照旧。
    withEnv({ WEIXIN_BOT_MERGE_WINDOW_MS: '0' }, () => {
      const cfg = loadConfig();
      expect(cfg.weixin.bot.mergeWindowMs).toBe(0);
    });
  });

  it('FEISHU/DINGTALK_BOT_MERGE_WINDOW_MS 生效（对照组）', () => {
    withEnv({ FEISHU_BOT_MERGE_WINDOW_MS: '250', DINGTALK_BOT_MERGE_WINDOW_MS: '500' }, () => {
      const cfg = loadConfig();
      expect(cfg.feishu.bot.mergeWindowMs).toBe(250);
      expect(cfg.dingtalk.mergeWindowMs).toBe(500);
    });
  });
});

describe('运行身份环境变量', () => {
  function withEnv(value: string | undefined, fn: () => void): void {
    const prev = process.env.MAO_RUNTIME_IDENTITY;
    if (value === undefined) delete process.env.MAO_RUNTIME_IDENTITY;
    else process.env.MAO_RUNTIME_IDENTITY = value;
    try {
      resetConfigCache();
      fn();
    } finally {
      if (prev === undefined) delete process.env.MAO_RUNTIME_IDENTITY;
      else process.env.MAO_RUNTIME_IDENTITY = prev;
      resetConfigCache();
    }
  }

  it('默认 execution', () => {
    withEnv(undefined, () => {
      expect(loadConfig().app.harness.runtimeIdentityMode).toBe('execution');
    });
  });

  it('owner/execution 可配，非法值回落 execution', () => {
    withEnv('owner', () => {
      expect(loadConfig().app.harness.runtimeIdentityMode).toBe('owner');
    });
    withEnv('execution', () => {
      expect(loadConfig().app.harness.runtimeIdentityMode).toBe('execution');
    });
    withEnv('shared', () => {
      expect(loadConfig().app.harness.runtimeIdentityMode).toBe('execution');
    });
  });
});

describe('自定义 HTTP 工具加密密钥环境变量', () => {
  const ENV_KEYS = ['APP_HTTP_TOOL_SECRET', 'APP_USER_TOOL_SECRET'];

  function withEnv(env: Record<string, string | undefined>, fn: () => void): void {
    const prev: Record<string, string | undefined> = {};
    for (const key of ENV_KEYS) {
      prev[key] = process.env[key];
      if (env[key] === undefined) delete process.env[key];
      else process.env[key] = env[key];
    }
    try {
      resetConfigCache();
      fn();
    } finally {
      for (const key of ENV_KEYS) {
        if (prev[key] === undefined) delete process.env[key];
        else process.env[key] = prev[key];
      }
      resetConfigCache();
    }
  }

  it('旧部署的 APP_USER_TOOL_SECRET 仍然生效（设计 §5.12 要求不改名）', () => {
    withEnv({ APP_USER_TOOL_SECRET: 'legacy-ops-secret' }, () => {
      expect(loadConfig().app.httpTool.secretKey).toBe('legacy-ops-secret');
    });
  });

  it('新名 APP_HTTP_TOOL_SECRET 优先于旧名', () => {
    withEnv({ APP_HTTP_TOOL_SECRET: 'new-secret', APP_USER_TOOL_SECRET: 'legacy-ops-secret' }, () => {
      expect(loadConfig().app.httpTool.secretKey).toBe('new-secret');
    });
  });
});

describe('flyway files', () => {
  it('contains the current migration set', () => {
    const tsDir = join(process.cwd(), 'db/migration');
    expect(existsSync(tsDir)).toBe(true);
    const tsFiles = readdirSync(tsDir).filter((f) => f.endsWith('.sql')).sort();
    expect(tsFiles.length).toBeGreaterThan(0);
    expect(tsFiles.some((f) => f.startsWith('V074'))).toBe(true);
  });
});
