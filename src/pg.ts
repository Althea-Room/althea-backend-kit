import pg from 'pg';

export interface CreatePoolOptions {
  url: string;
  appName: string;
  statementTimeoutMs?: number;
  idleInTxTimeoutMs?: number;
  connectionTimeoutMs?: number;
  idleTimeoutMs?: number;
  max?: number;
  ssl?: boolean | { rejectUnauthorized: boolean };
}

export function createPool(options: CreatePoolOptions): pg.Pool {
  return new pg.Pool({
    connectionString: options.url,
    application_name: options.appName,
    max: options.max ?? 15,
    connectionTimeoutMillis: options.connectionTimeoutMs ?? 5_000,
    idleTimeoutMillis: options.idleTimeoutMs ?? 30_000,
    statement_timeout: options.statementTimeoutMs ?? 5_000,
    idle_in_transaction_session_timeout: options.idleInTxTimeoutMs ?? 15_000,
    ssl: options.ssl,
  });
}

export async function pingPool(pool: pg.Pool): Promise<boolean> {
  try {
    const res = await pool.query('SELECT 1 AS alive');
    return res.rows[0]?.alive === 1;
  } catch {
    return false;
  }
}
