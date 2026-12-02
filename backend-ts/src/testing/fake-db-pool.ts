import type mysql from 'mysql2/promise';

/** Db 的每条 SQL 都先 getConnection 再在连接上执行，测试用同一条假连接包住驱动 mock。 */
export function fakeDbPool(driver: { query?: unknown; execute?: unknown }): mysql.Pool {
  const conn = { ...driver, release: () => undefined, destroy: () => undefined };
  return { getConnection: async () => conn } as unknown as mysql.Pool;
}
