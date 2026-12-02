/** Db 为 mysql2 传超时时使用 { sql, values, timeout }；测试断言统一取出 SQL 和参数。 */
export interface SqlCall {
  sql: string;
  values: unknown[];
}

export function sqlCall(call: readonly unknown[] | undefined): SqlCall {
  const first = call?.[0];
  if (typeof first === 'string') {
    return { sql: first, values: (call?.[1] as unknown[]) ?? [] };
  }
  const options = (first ?? {}) as { sql?: unknown; values?: unknown };
  return { sql: String(options.sql ?? ''), values: (options.values as unknown[]) ?? [] };
}

export function sqlOf(call: readonly unknown[] | undefined): string {
  return sqlCall(call).sql;
}
