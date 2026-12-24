import mysql from 'mysql2/promise';
import type { QueryOptions } from 'mysql2/promise';
import { loadConfig, parseJdbcUrl, type AppConfig } from '../config/app-config.js';
import { toCamel, toCamelList, toSnakeRow } from '../common/case.js';

let fulltextStopwordTable: string | null = null;

/** 数据库等待超时（取连接 / SQL 执行 / 事务控制），0 表示不限制。 */
export interface DbTimeouts {
  /** 从连接池获取连接的最长等待（ms）：池被占满时快速失败，而不是让请求无限排队。 */
  acquireTimeoutMs: number;
  /** 单条 SQL 的空闲超时（ms）：DB 不响应时让调用方失败，并销毁该连接。 */
  queryTimeoutMs: number;
}

export function dbTimeoutsFromConfig(cfg: AppConfig): DbTimeouts {
  return {
    acquireTimeoutMs: cfg.spring.datasource.hikari.connectionTimeout,
    queryTimeoutMs: cfg.spring.datasource.queryTimeout,
  };
}

export class DbTimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DbTimeoutError';
  }
}

/** 当前连接池对应的空停用词表（`库名/message_ft_stopword`）。未建池时为 null。 */
export function fulltextStopwordTableName(): string | null {
  return fulltextStopwordTable;
}

const READ_ONLY_ERRNOS = new Set([1290, 1792, 1836]);

function isConnectionUnusable(error: unknown): boolean {
  if (error instanceof DbTimeoutError) return true;
  const e = error as { code?: unknown; fatal?: unknown; errno?: unknown } | null;
  if (e == null || typeof e !== 'object') return false;
  return e.code === 'PROTOCOL_SEQUENCE_TIMEOUT'
    || e.fatal === true
    || (typeof e.errno === 'number' && READ_ONLY_ERRNOS.has(e.errno));
}

interface TxState {
  conn: mysql.PoolConnection;
  unusable: boolean;
}

export class Db {
  constructor(
    private readonly pool: mysql.Pool,
    private readonly timeouts: DbTimeouts = { acquireTimeoutMs: 0, queryTimeoutMs: 0 },
    private readonly tx: TxState | null = null,
  ) {}

  async query<T>(sql: string, params: unknown[] = []): Promise<T[]> {
    const [rows] = await this.withConnection((conn) => conn.query(this.queryOptions(sql, params)));
    return toCamelList<T>(rows as unknown as Record<string, unknown>[]);
  }

  async queryOne<T>(sql: string, params: unknown[] = []): Promise<T | null> {
    const rows = await this.query<T>(sql, params);
    return rows[0] ?? null;
  }

  /** 同一条连接上先执行会话设置，再跑查询。全文检索要用它把停用词表设空。 */
  async queryAfterSession<T>(
    initSql: string,
    initParams: unknown[],
    sql: string,
    params: unknown[] = [],
  ): Promise<T[]> {
    const [rows] = await this.withConnection(async (conn) => {
      await conn.query(this.queryOptions(initSql, initParams));
      return conn.query(this.queryOptions(sql, params));
    });
    return toCamelList<T>(rows as unknown as Record<string, unknown>[]);
  }

  async execute(sql: string, params: unknown[] = []): Promise<mysql.ResultSetHeader> {
    const [result] = await this.withConnection((conn) => conn.execute(this.queryOptions(sql, params) as never));
    return result as mysql.ResultSetHeader;
  }

  /**
   * 文本协议执行写语句（客户端转义 + `pool.query`）。
   *
   * 给「WHERE 里对 DATETIME 列做等值比较」的 UPDATE / DELETE 用：MySQL 8.0.22 的
   * 预处理语句在这种形态下一旦命中行就报
   * `Incorrect datetime value: '' for column '<col>' at row 1`（SELECT / INSERT /
   * 非等值比较不受影响；同样的 SQL 走文本协议正常）。
   */
  async executeText(sql: string, params: unknown[] = []): Promise<mysql.ResultSetHeader> {
    const [result] = await this.withConnection((conn) => conn.query(this.queryOptions(sql, params)));
    return result as mysql.ResultSetHeader;
  }

  async insert(table: string, data: object): Promise<number> {
    const row = toSnakeRow(data as Record<string, unknown>);
    const keys = Object.keys(row);
    const sql = `INSERT INTO \`${table}\` (${keys.map((k) => `\`${k}\``).join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`;
    const result = await this.execute(sql, Object.values(row));
    return Number(result.insertId);
  }

  /** 多行批量插入（按 chunkSize 分条语句，事务内同样生效）；空数组直接跳过。 */
  async insertMany(table: string, rows: object[], chunkSize = 200): Promise<void> {
    if (rows.length === 0) return;
    const size = Math.max(1, chunkSize);
    for (let start = 0; start < rows.length; start += size) {
      const chunk = rows.slice(start, start + size).map((row) => toSnakeRow(row as Record<string, unknown>));
      const keys = Object.keys(chunk[0]);
      const sql = `INSERT INTO \`${table}\` (${keys.map((k) => `\`${k}\``).join(', ')}) VALUES ${chunk
        .map(() => `(${keys.map(() => '?').join(', ')})`)
        .join(', ')}`;
      const params = chunk.flatMap((row) => keys.map((k) => row[k]));
      await this.execute(sql, params);
    }
  }

  async updateById(table: string, id: number, data: object): Promise<void> {
    const row = toSnakeRow(data as Record<string, unknown>);
    const keys = Object.keys(row);
    if (keys.length === 0) {
      return;
    }
    const sql = `UPDATE \`${table}\` SET ${keys.map((k) => `\`${k}\` = ?`).join(', ')} WHERE id = ?`;
    await this.execute(sql, [...Object.values(row), id]);
  }

  async transaction<T>(fn: (db: Db) => Promise<T>): Promise<T> {
    if (this.tx != null) {
      return fn(this);
    }
    const conn = await this.acquireConnection();
    const state: TxState = { conn, unusable: false };
    const tx = new Db(this.pool, this.timeouts, state);
    try {
      await this.txControl(state, () => conn.beginTransaction(), '开启事务');
      const result = await fn(tx);
      try {
        await this.txControl(state, () => conn.commit(), '提交事务');
      } catch (e) {
        if (state.unusable) {
          throw new DbTimeoutError(`数据库提交事务失败且结果未知（可能已提交）：${errorMessage(e)}`);
        }
        throw e;
      }
      return result;
    } catch (e) {
      if (!state.unusable) {
        try {
          await this.txControl(state, () => conn.rollback(), '回滚事务');
        } catch {
          state.unusable = true;
        }
      }
      throw e;
    } finally {
      if (state.unusable) {
        conn.destroy();
      } else {
        conn.release();
      }
    }
  }

  async ping(): Promise<void> {
    await this.withConnection((conn) => conn.query(this.queryOptions('SELECT 1', [])));
  }

  async close(): Promise<void> {
    await this.pool.end();
  }

  private queryOptions(sql: string, params: unknown[]): QueryOptions {
    const options: QueryOptions = { sql, values: params };
    if (this.timeouts.queryTimeoutMs > 0) {
      options.timeout = this.timeouts.queryTimeoutMs;
    }
    return options;
  }

  private async withConnection<R>(run: (conn: mysql.PoolConnection) => Promise<R>): Promise<R> {
    if (this.tx != null) {
      const state = this.tx;
      if (state.unusable) {
        throw new DbTimeoutError('事务连接已因超时或断连失效，后续语句不再执行');
      }
      try {
        return await run(state.conn);
      } catch (e) {
        if (isConnectionUnusable(e)) state.unusable = true;
        throw e;
      }
    }
    const conn = await this.acquireConnection();
    let unusable = false;
    try {
      return await run(conn);
    } catch (e) {
      unusable = isConnectionUnusable(e);
      throw e;
    } finally {
      if (unusable) {
        conn.destroy();
      } else {
        conn.release();
      }
    }
  }

  private async txControl(state: TxState, run: () => Promise<void>, action: string): Promise<void> {
    try {
      await this.withTimeout(run(), action);
    } catch (e) {
      if (isConnectionUnusable(e)) state.unusable = true;
      throw e;
    }
  }

  private acquireConnection(): Promise<mysql.PoolConnection> {
    const pending = this.pool.getConnection();
    const ms = this.timeouts.acquireTimeoutMs;
    if (ms <= 0) {
      return pending;
    }
    return new Promise<mysql.PoolConnection>((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        void pending.then((conn) => conn.release()).catch(() => undefined);
        reject(new DbTimeoutError(`获取数据库连接超时（${ms}ms），连接池可能已被慢查询占满`));
      }, ms);
      timer.unref?.();
      void pending.then(
        (conn) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(conn);
        },
        (err) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          reject(err);
        },
      );
    });
  }

  private async withTimeout<T>(operation: Promise<T>, action: string): Promise<T> {
    const ms = this.timeouts.queryTimeoutMs;
    if (ms <= 0) {
      return operation;
    }
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        operation,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new DbTimeoutError(`数据库${action}超时（${ms}ms）`)), ms);
          timer.unref?.();
        }),
      ]);
    } finally {
      if (timer != null) clearTimeout(timer);
    }
  }
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export function createPool(cfg: AppConfig = loadConfig()): mysql.Pool {
  const jdbc = parseJdbcUrl(cfg.spring.datasource.url);
  const safeDb = jdbc.database.replace(/[^A-Za-z0-9_]/g, '');
  fulltextStopwordTable = safeDb.length > 0 ? `${safeDb}/message_ft_stopword` : null;
  const { maximumPoolSize, minimumIdle, connectionTimeout, idleTimeout } = cfg.spring.datasource.hikari;
  const maxIdle = Math.max(1, Math.min(minimumIdle, maximumPoolSize - 1));
  const pool = mysql.createPool({
    host: jdbc.host,
    port: jdbc.port,
    user: cfg.spring.datasource.username,
    password: cfg.spring.datasource.password,
    database: jdbc.database,
    waitForConnections: true,
    connectionLimit: maximumPoolSize,
    maxIdle,
    idleTimeout,
    queueLimit: 0,
    connectTimeout: connectionTimeout,
    enableKeepAlive: true,
    keepAliveInitialDelay: 10000,
    dateStrings: true,
    // Keep MySQL JSON columns as strings so parsers match Java/MyBatis.
    jsonStrings: true,
    supportBigNumbers: true,
    bigNumberStrings: false,
    decimalNumbers: true,
    charset: 'utf8mb4',
    timezone: '+08:00',
  });
  if (fulltextStopwordTable != null) {
    const table = fulltextStopwordTable;
    pool.pool.on('connection', (connection) => {
      connection.on('error', (error) => {
        console.error('[db] 连接级错误（连接将被回收，进程继续运行）', error);
      });
      connection.promise()
        .query('SET SESSION innodb_ft_user_stopword_table = ?', [table])
        .catch((error: unknown) => {
          console.error('[db] 设置全文停用词表失败（保留连接，进程继续运行）', error);
        });
    });
  }
  let lastQueueWarnAt = 0;
  pool.on('enqueue', () => {
    const now = Date.now();
    if (now - lastQueueWarnAt < 10000) return;
    lastQueueWarnAt = now;
    console.warn('[db] 连接池已满，请求正在排队等待连接（检查慢查询 / DB 连通性）');
  });
  return pool;
}

export function notDeleted(alias?: string): string {
  return alias ? `${alias}.deleted = 0` : 'deleted = 0';
}
