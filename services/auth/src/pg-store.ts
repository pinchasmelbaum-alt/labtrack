import pg, { type Pool } from "pg";
import type { LoginCode, Session, Store, User } from "./store.ts";

// Applied in order, each once. Never edit a migration that has shipped: add a new one.
const MIGRATIONS: string[] = [
  `CREATE TABLE users (
     id uuid PRIMARY KEY,
     email text NOT NULL UNIQUE,
     is_demo boolean NOT NULL DEFAULT false,
     consent_version text,
     consented_at timestamptz,
     created_at timestamptz NOT NULL
   );
   CREATE TABLE sessions (
     id uuid PRIMARY KEY,
     user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     refresh_hash text NOT NULL,
     created_at timestamptz NOT NULL,
     expires_at timestamptz NOT NULL,
     revoked_at timestamptz
   );
   CREATE INDEX sessions_user_idx ON sessions (user_id);
   CREATE TABLE login_codes (
     id uuid PRIMARY KEY,
     email text NOT NULL,
     code_hash text NOT NULL,
     ip_hash text NOT NULL,
     created_at timestamptz NOT NULL,
     expires_at timestamptz NOT NULL,
     attempts integer NOT NULL DEFAULT 0,
     used_at timestamptz
   );
   CREATE INDEX login_codes_email_idx ON login_codes (email, created_at DESC);
   CREATE INDEX login_codes_ip_idx ON login_codes (ip_hash, created_at DESC);`,
];

interface UserRow {
  id: string;
  email: string;
  is_demo: boolean;
  consent_version: string | null;
  created_at: Date;
}

interface CodeRow {
  id: string;
  email: string;
  code_hash: string;
  ip_hash: string;
  created_at: Date;
  expires_at: Date;
  attempts: number;
  used_at: Date | null;
}

interface SessionRow {
  id: string;
  user_id: string;
  refresh_hash: string;
  created_at: Date;
  expires_at: Date;
  revoked_at: Date | null;
}

const toUser = (row: UserRow): User => ({
  id: row.id,
  email: row.email,
  isDemo: row.is_demo,
  consentVersion: row.consent_version,
  createdAt: row.created_at,
});

const toCode = (row: CodeRow): LoginCode => ({
  id: row.id,
  email: row.email,
  codeHash: row.code_hash,
  ipHash: row.ip_hash,
  createdAt: row.created_at,
  expiresAt: row.expires_at,
  attempts: row.attempts,
  usedAt: row.used_at,
});

const toSession = (row: SessionRow): Session => ({
  id: row.id,
  userId: row.user_id,
  refreshHash: row.refresh_hash,
  createdAt: row.created_at,
  expiresAt: row.expires_at,
  revokedAt: row.revoked_at,
});

/** Postgres store. The auth_svc role's search_path points at its own "auth" schema. */
export class PgStore implements Store {
  private readonly pool: Pool;

  constructor(connectionString: string) {
    this.pool = new pg.Pool({ connectionString, max: 5 });
  }

  async close(): Promise<void> {
    await this.pool.end();
  }

  /** Applies pending migrations, retrying while the database is still starting. */
  async migrate(log: (msg: string) => void, attempts = 30): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      try {
        await this.applyMigrations(log);
        return;
      } catch (error) {
        if (attempt >= attempts) throw error;
        log(`database not ready (${error instanceof Error ? error.message : error}), retrying`);
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
    }
  }

  private async applyMigrations(log: (msg: string) => void): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        "CREATE TABLE IF NOT EXISTS schema_migrations (version integer PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())",
      );
      // One migrator at a time, even if two containers start together.
      await client.query("LOCK TABLE schema_migrations IN EXCLUSIVE MODE");
      const done = await client.query<{ version: number }>("SELECT version FROM schema_migrations");
      const applied = new Set(done.rows.map((row) => row.version));
      for (const [index, sql] of MIGRATIONS.entries()) {
        const version = index + 1;
        if (applied.has(version)) continue;
        await client.query(sql);
        await client.query("INSERT INTO schema_migrations (version) VALUES ($1)", [version]);
        log(`applied migration ${version}`);
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  async countCodesForEmail(email: string, since: Date): Promise<number> {
    const result = await this.pool.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM login_codes WHERE email = $1 AND created_at >= $2",
      [email, since],
    );
    return result.rows[0]?.n ?? 0;
  }

  async countCodesForIp(ipHash: string, since: Date): Promise<number> {
    const result = await this.pool.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM login_codes WHERE ip_hash = $1 AND created_at >= $2",
      [ipHash, since],
    );
    return result.rows[0]?.n ?? 0;
  }

  async insertCode(code: LoginCode): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        "UPDATE login_codes SET used_at = $2 WHERE email = $1 AND used_at IS NULL",
        [code.email, code.createdAt],
      );
      await client.query(
        `INSERT INTO login_codes (id, email, code_hash, ip_hash, created_at, expires_at, attempts, used_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          code.id,
          code.email,
          code.codeHash,
          code.ipHash,
          code.createdAt,
          code.expiresAt,
          code.attempts,
          code.usedAt,
        ],
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  async latestActiveCode(email: string, now: Date): Promise<LoginCode | null> {
    const result = await this.pool.query<CodeRow>(
      `SELECT * FROM login_codes WHERE email = $1 AND used_at IS NULL AND expires_at > $2
       ORDER BY created_at DESC LIMIT 1`,
      [email, now],
    );
    const row = result.rows[0];
    return row ? toCode(row) : null;
  }

  async addAttempt(codeId: string): Promise<number> {
    const result = await this.pool.query<{ attempts: number }>(
      "UPDATE login_codes SET attempts = attempts + 1 WHERE id = $1 RETURNING attempts",
      [codeId],
    );
    return result.rows[0]?.attempts ?? 0;
  }

  async markCodeUsed(codeId: string, now: Date): Promise<void> {
    await this.pool.query("UPDATE login_codes SET used_at = $2 WHERE id = $1", [codeId, now]);
  }

  async findOrCreateUser(email: string, isDemo: boolean, id: string, now: Date): Promise<User> {
    await this.pool.query(
      `INSERT INTO users (id, email, is_demo, created_at) VALUES ($1, $2, $3, $4)
       ON CONFLICT (email) DO NOTHING`,
      [id, email, isDemo, now],
    );
    const result = await this.pool.query<UserRow>("SELECT * FROM users WHERE email = $1", [email]);
    const row = result.rows[0];
    if (!row) throw new Error("user row missing after insert");
    return toUser(row);
  }

  async getUser(id: string): Promise<User | null> {
    const result = await this.pool.query<UserRow>("SELECT * FROM users WHERE id = $1", [id]);
    const row = result.rows[0];
    return row ? toUser(row) : null;
  }

  async setConsent(userId: string, version: string, now: Date): Promise<void> {
    await this.pool.query(
      "UPDATE users SET consent_version = $2, consented_at = $3 WHERE id = $1",
      [userId, version, now],
    );
  }

  async deleteUser(userId: string): Promise<void> {
    await this.pool.query("DELETE FROM users WHERE id = $1", [userId]);
  }

  async createSession(session: Session): Promise<void> {
    await this.pool.query(
      `INSERT INTO sessions (id, user_id, refresh_hash, created_at, expires_at, revoked_at)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        session.id,
        session.userId,
        session.refreshHash,
        session.createdAt,
        session.expiresAt,
        session.revokedAt,
      ],
    );
  }

  async getSession(id: string): Promise<Session | null> {
    if (!UUID_PATTERN.test(id)) return null;
    const result = await this.pool.query<SessionRow>("SELECT * FROM sessions WHERE id = $1", [id]);
    const row = result.rows[0];
    return row ? toSession(row) : null;
  }

  async rotateSession(id: string, refreshHash: string, expiresAt: Date): Promise<void> {
    await this.pool.query(
      "UPDATE sessions SET refresh_hash = $2, expires_at = $3 WHERE id = $1",
      [id, refreshHash, expiresAt],
    );
  }

  async revokeSession(id: string, now: Date): Promise<void> {
    if (!UUID_PATTERN.test(id)) return;
    await this.pool.query(
      "UPDATE sessions SET revoked_at = $2 WHERE id = $1 AND revoked_at IS NULL",
      [id, now],
    );
  }

  async revokeUserSessions(userId: string, now: Date): Promise<void> {
    await this.pool.query(
      "UPDATE sessions SET revoked_at = $2 WHERE user_id = $1 AND revoked_at IS NULL",
      [userId, now],
    );
  }

  async purge(now: Date): Promise<void> {
    const dayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    await this.pool.query("DELETE FROM login_codes WHERE created_at < $1", [dayAgo]);
    await this.pool.query(
      "DELETE FROM sessions WHERE expires_at < $1 OR (revoked_at IS NOT NULL AND revoked_at < $2)",
      [now, dayAgo],
    );
  }
}

// Cookie values are attacker-controlled; anything that is not a UUID never reaches a uuid column.
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
