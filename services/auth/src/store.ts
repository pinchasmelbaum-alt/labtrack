export interface User {
  id: string;
  email: string;
  isDemo: boolean;
  consentVersion: string | null;
  createdAt: Date;
}

export interface LoginCode {
  id: string;
  email: string;
  codeHash: string;
  ipHash: string;
  createdAt: Date;
  expiresAt: Date;
  attempts: number;
  usedAt: Date | null;
}

export interface Session {
  id: string;
  userId: string;
  refreshHash: string;
  createdAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
}

/** Everything auth-service keeps. PgStore is the real one; MemoryStore backs the tests. */
export interface Store {
  countCodesForEmail(email: string, since: Date): Promise<number>;
  countCodesForIp(ipHash: string, since: Date): Promise<number>;
  /** Saves a new code and retires any earlier unused code for the same address. */
  insertCode(code: LoginCode): Promise<void>;
  latestActiveCode(email: string, now: Date): Promise<LoginCode | null>;
  /** Adds one failed attempt and returns the new count. */
  addAttempt(codeId: string): Promise<number>;
  markCodeUsed(codeId: string, now: Date): Promise<void>;

  findOrCreateUser(email: string, isDemo: boolean, id: string, now: Date): Promise<User>;
  getUser(id: string): Promise<User | null>;
  setConsent(userId: string, version: string, now: Date): Promise<void>;
  deleteUser(userId: string): Promise<void>;

  createSession(session: Session): Promise<void>;
  getSession(id: string): Promise<Session | null>;
  rotateSession(id: string, refreshHash: string, expiresAt: Date): Promise<void>;
  revokeSession(id: string, now: Date): Promise<void>;
  revokeUserSessions(userId: string, now: Date): Promise<void>;

  /** Removes old codes and dead sessions. */
  purge(now: Date): Promise<void>;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export class MemoryStore implements Store {
  readonly codes: LoginCode[] = [];
  readonly users = new Map<string, User>();
  readonly sessions = new Map<string, Session>();

  async countCodesForEmail(email: string, since: Date): Promise<number> {
    return this.codes.filter((c) => c.email === email && c.createdAt >= since).length;
  }

  async countCodesForIp(ipHash: string, since: Date): Promise<number> {
    return this.codes.filter((c) => c.ipHash === ipHash && c.createdAt >= since).length;
  }

  async insertCode(code: LoginCode): Promise<void> {
    for (const earlier of this.codes) {
      if (earlier.email === code.email && earlier.usedAt === null) earlier.usedAt = code.createdAt;
    }
    this.codes.push({ ...code });
  }

  async latestActiveCode(email: string, now: Date): Promise<LoginCode | null> {
    const active = this.codes
      .filter((c) => c.email === email && c.usedAt === null && c.expiresAt > now)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    return active[0] ?? null;
  }

  async addAttempt(codeId: string): Promise<number> {
    const code = this.codes.find((c) => c.id === codeId);
    if (!code) return 0;
    code.attempts += 1;
    return code.attempts;
  }

  async markCodeUsed(codeId: string, now: Date): Promise<void> {
    const code = this.codes.find((c) => c.id === codeId);
    if (code) code.usedAt = now;
  }

  async findOrCreateUser(email: string, isDemo: boolean, id: string, now: Date): Promise<User> {
    for (const user of this.users.values()) if (user.email === email) return user;
    const user: User = { id, email, isDemo, consentVersion: null, createdAt: now };
    this.users.set(id, user);
    return user;
  }

  async getUser(id: string): Promise<User | null> {
    return this.users.get(id) ?? null;
  }

  async setConsent(userId: string, version: string): Promise<void> {
    const user = this.users.get(userId);
    if (user) user.consentVersion = version;
  }

  async deleteUser(userId: string): Promise<void> {
    this.users.delete(userId);
    for (const [id, session] of this.sessions) {
      if (session.userId === userId) this.sessions.delete(id);
    }
  }

  async createSession(session: Session): Promise<void> {
    this.sessions.set(session.id, { ...session });
  }

  async getSession(id: string): Promise<Session | null> {
    const session = this.sessions.get(id);
    return session ? { ...session } : null;
  }

  async rotateSession(id: string, refreshHash: string, expiresAt: Date): Promise<void> {
    const session = this.sessions.get(id);
    if (session) Object.assign(session, { refreshHash, expiresAt });
  }

  async revokeSession(id: string, now: Date): Promise<void> {
    const session = this.sessions.get(id);
    if (session && session.revokedAt === null) session.revokedAt = now;
  }

  async revokeUserSessions(userId: string, now: Date): Promise<void> {
    for (const session of this.sessions.values()) {
      if (session.userId === userId && session.revokedAt === null) session.revokedAt = now;
    }
  }

  async purge(now: Date): Promise<void> {
    const cutoff = new Date(now.getTime() - DAY_MS);
    for (let i = this.codes.length - 1; i >= 0; i--) {
      if ((this.codes[i] as LoginCode).createdAt < cutoff) this.codes.splice(i, 1);
    }
    for (const [id, session] of this.sessions) {
      if (session.expiresAt < now || (session.revokedAt && session.revokedAt < cutoff)) {
        this.sessions.delete(id);
      }
    }
  }
}
