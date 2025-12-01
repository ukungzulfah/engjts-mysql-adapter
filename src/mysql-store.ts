/**
 * @engjts/mysql-adapter - MySQL Session Store
 * Production-ready MySQL implementation for JTS
 */

import {
  BaseSessionStore,
  JTSSession,
  CreateSessionInput,
  SessionValidationResult,
  generateStateProof,
} from '@engjts/auth/adapter';

// Type for mysql2/promise
interface MySQLPool {
  execute<T = unknown>(
    sql: string,
    values?: unknown[]
  ): Promise<[T, unknown]>;
  query<T = unknown>(sql: string): Promise<[T, unknown]>;
  end(): Promise<void>;
}

// Row type for session queries
type SessionRow = Record<string, unknown>;

// Result type for mutations (INSERT, UPDATE, DELETE)
interface ResultSetHeader {
  affectedRows: number;
  insertId: number;
  changedRows: number;
}

export interface MySQLSessionStoreOptions {
  /** MySQL pool instance (from mysql2/promise) */
  pool: MySQLPool;
  /** Table name for sessions (default: jts_sessions) */
  tableName?: string;
  /** Database name */
  database?: string;
  /** Rotation grace window in seconds */
  rotationGraceWindow?: number;
  /** Default session lifetime in seconds */
  defaultSessionLifetime?: number;
}

/**
 * MySQL-based session store implementation
 * Requires mysql2 as a peer dependency
 */
export class MySQLSessionStore extends BaseSessionStore {
  private pool: MySQLPool;
  private tableName: string;
  private database?: string;

  constructor(options: MySQLSessionStoreOptions) {
    super({
      rotationGraceWindow: options.rotationGraceWindow,
      defaultSessionLifetime: options.defaultSessionLifetime,
    });
    this.pool = options.pool;
    this.tableName = options.tableName ?? 'jts_sessions';
    this.database = options.database;
  }

  private get table(): string {
    return this.database 
      ? `\`${this.database}\`.\`${this.tableName}\``
      : `\`${this.tableName}\``;
  }

  /**
   * Create the sessions table if it doesn't exist
   */
  async initialize(): Promise<void> {
    const createTableSQL = `
      CREATE TABLE IF NOT EXISTS ${this.table} (
        aid VARCHAR(64) PRIMARY KEY,
        prn VARCHAR(256) NOT NULL,
        current_state_proof VARCHAR(256) NOT NULL,
        previous_state_proof VARCHAR(256),
        state_proof_version INT DEFAULT 1,
        rotation_timestamp DATETIME(3),
        device_fingerprint VARCHAR(128),
        created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        expires_at DATETIME(3) NOT NULL,
        last_active DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        user_agent TEXT,
        ip_address VARCHAR(45),
        metadata JSON,
        
        INDEX idx_prn (prn),
        INDEX idx_current_sp (current_state_proof),
        INDEX idx_previous_sp (previous_state_proof),
        INDEX idx_expires (expires_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `;

    await this.pool.query(createTableSQL);
  }

  private rowToSession(row: Record<string, unknown>): JTSSession {
    return {
      aid: row.aid as string,
      prn: row.prn as string,
      currentStateProof: row.current_state_proof as string,
      previousStateProof: row.previous_state_proof as string | undefined,
      stateProofVersion: row.state_proof_version as number,
      rotationTimestamp: row.rotation_timestamp
        ? new Date(row.rotation_timestamp as string)
        : undefined,
      deviceFingerprint: row.device_fingerprint as string | undefined,
      createdAt: new Date(row.created_at as string),
      expiresAt: new Date(row.expires_at as string),
      lastActive: new Date(row.last_active as string),
      userAgent: row.user_agent as string | undefined,
      ipAddress: row.ip_address as string | undefined,
      metadata: row.metadata
        ? (typeof row.metadata === 'string'
            ? JSON.parse(row.metadata)
            : row.metadata)
        : undefined,
    };
  }

  async createSession(input: CreateSessionInput): Promise<JTSSession> {
    const sessionData = this.createSessionData(input);

    const sql = `
      INSERT INTO ${this.table} (
        aid, prn, current_state_proof, state_proof_version,
        device_fingerprint, expires_at, user_agent, ip_address, metadata
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `;

    await this.pool.execute(sql, [
      sessionData.aid,
      sessionData.prn,
      sessionData.currentStateProof,
      sessionData.stateProofVersion,
      sessionData.deviceFingerprint ?? null,
      sessionData.expiresAt,
      sessionData.userAgent ?? null,
      sessionData.ipAddress ?? null,
      sessionData.metadata ? JSON.stringify(sessionData.metadata) : null,
    ]);

    return sessionData;
  }

  async getSessionByAid(aid: string): Promise<JTSSession | null> {
    const sql = `
      SELECT * FROM ${this.table}
      WHERE aid = ? AND expires_at > NOW()
    `;

    const [rows] = await this.pool.execute<SessionRow[]>(sql, [aid]);
    if (rows.length === 0) return null;

    return this.rowToSession(rows[0]);
  }

  async getSessionByStateProof(stateProof: string): Promise<SessionValidationResult> {
    const sql = `
      SELECT * FROM ${this.table}
      WHERE (current_state_proof = ? OR previous_state_proof = ?)
        AND expires_at > NOW()
    `;

    const [rows] = await this.pool.execute<SessionRow[]>(sql, [
      stateProof,
      stateProof,
    ]);

    if (rows.length === 0) {
      return {
        valid: false,
        error: 'JTS-401-03',
      };
    }

    const session = this.rowToSession(rows[0]);
    return this.validateStateProofLogic(session, stateProof);
  }

  async rotateStateProof(aid: string, newStateProof?: string): Promise<JTSSession> {
    const newSP = newStateProof ?? generateStateProof();

    const sql = `
      UPDATE ${this.table}
      SET 
        previous_state_proof = current_state_proof,
        current_state_proof = ?,
        state_proof_version = state_proof_version + 1,
        rotation_timestamp = NOW(3),
        last_active = NOW(3)
      WHERE aid = ? AND expires_at > NOW()
    `;

    await this.pool.execute(sql, [newSP, aid]);

    const session = await this.getSessionByAid(aid);
    if (!session) {
      throw new Error('Session not found');
    }

    return session;
  }

  async touchSession(aid: string): Promise<void> {
    const sql = `
      UPDATE ${this.table}
      SET last_active = NOW(3)
      WHERE aid = ?
    `;

    await this.pool.execute(sql, [aid]);
  }

  async deleteSession(aid: string): Promise<boolean> {
    const sql = `DELETE FROM ${this.table} WHERE aid = ?`;

    const [result] = await this.pool.execute<ResultSetHeader>(sql, [aid]);
    return result.affectedRows > 0;
  }

  async deleteAllSessionsForPrincipal(prn: string): Promise<number> {
    const sql = `DELETE FROM ${this.table} WHERE prn = ?`;

    const [result] = await this.pool.execute<ResultSetHeader>(sql, [prn]);
    return result.affectedRows;
  }

  async getSessionsForPrincipal(prn: string): Promise<JTSSession[]> {
    const sql = `
      SELECT * FROM ${this.table}
      WHERE prn = ? AND expires_at > NOW()
      ORDER BY last_active DESC
    `;

    const [rows] = await this.pool.execute<SessionRow[]>(sql, [prn]);
    return rows.map((row) => this.rowToSession(row));
  }

  async countSessionsForPrincipal(prn: string): Promise<number> {
    const sql = `
      SELECT COUNT(*) as count FROM ${this.table}
      WHERE prn = ? AND expires_at > NOW()
    `;

    const [rows] = await this.pool.execute<Array<{ count: number }>>(sql, [prn]);
    return rows[0].count;
  }

  async deleteOldestSessionForPrincipal(prn: string): Promise<boolean> {
    const sql = `
      DELETE FROM ${this.table}
      WHERE aid = (
        SELECT aid FROM (
          SELECT aid FROM ${this.table}
          WHERE prn = ? AND expires_at > NOW()
          ORDER BY created_at ASC
          LIMIT 1
        ) AS oldest
      )
    `;

    const [result] = await this.pool.execute<ResultSetHeader>(sql, [prn]);
    return result.affectedRows > 0;
  }

  async cleanupExpiredSessions(): Promise<number> {
    const sql = `DELETE FROM ${this.table} WHERE expires_at < NOW()`;

    const [result] = await this.pool.execute<ResultSetHeader>(sql, []);
    return result.affectedRows;
  }

  async healthCheck(): Promise<boolean> {
    try {
      await this.pool.query('SELECT 1');
      return true;
    } catch {
      return false;
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}
