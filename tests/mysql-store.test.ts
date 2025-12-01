import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import mysql from 'mysql2/promise';
import { MySQLSessionStore } from '../src/mysql-store';

describe('MySQLSessionStore', () => {
  let pool: mysql.Pool;
  let store: MySQLSessionStore;

  beforeAll(async () => {
    // Connect to the test database
    pool = mysql.createPool({
      host: process.env.MYSQL_HOST || 'localhost',
      port: parseInt(process.env.MYSQL_PORT || '3306'),
      user: process.env.MYSQL_USER || 'root',
      password: process.env.MYSQL_PASSWORD || '',
      database: process.env.MYSQL_DATABASE || 'jts_test',
    });

    store = new MySQLSessionStore({ pool });
    await store.initialize();
  });

  afterAll(async () => {
    await store.close();
  });

  beforeEach(async () => {
    // Clean up sessions before each test
    await pool.query('DELETE FROM jts_sessions');
  });

  describe('createSession', () => {
    it('should create a new session', async () => {
      const session = await store.createSession({
        prn: 'user:123',
        deviceFingerprint: 'test-device',
      });

      expect(session.aid).toBeDefined();
      expect(session.prn).toBe('user:123');
      expect(session.currentStateProof).toBeDefined();
      expect(session.stateProofVersion).toBe(1);
    });
  });

  describe('getSessionByAid', () => {
    it('should retrieve a session by aid', async () => {
      const created = await store.createSession({ prn: 'user:456' });
      const retrieved = await store.getSessionByAid(created.aid);

      expect(retrieved).not.toBeNull();
      expect(retrieved?.prn).toBe('user:456');
    });

    it('should return null for a non-existent session', async () => {
      const result = await store.getSessionByAid('non-existent');
      expect(result).toBeNull();
    });
  });

  describe('getSessionByStateProof', () => {
    it('should validate the current StateProof', async () => {
      const session = await store.createSession({ prn: 'user:789' });
      const result = await store.getSessionByStateProof(session.currentStateProof);

      expect(result.valid).toBe(true);
      expect(result.session?.aid).toBe(session.aid);
    });

    it('should return invalid for an unknown StateProof', async () => {
      const result = await store.getSessionByStateProof('unknown-sp');
      expect(result.valid).toBe(false);
      expect(result.error).toBe('JTS-401-03');
    });
  });

  describe('rotateStateProof', () => {
    it('should rotate the StateProof and keep the previous one', async () => {
      const session = await store.createSession({ prn: 'user:101' });
      const originalSP = session.currentStateProof;

      const rotated = await store.rotateStateProof(session.aid);

      expect(rotated.currentStateProof).not.toBe(originalSP);
      expect(rotated.previousStateProof).toBe(originalSP);
      expect(rotated.stateProofVersion).toBe(2);
    });
  });

  describe('deleteSession', () => {
    it('should delete a session', async () => {
      const session = await store.createSession({ prn: 'user:202' });
      const deleted = await store.deleteSession(session.aid);

      expect(deleted).toBe(true);

      const retrieved = await store.getSessionByAid(session.aid);
      expect(retrieved).toBeNull();
    });
  });

  describe('getSessionsForPrincipal', () => {
    it('should get all sessions for a principal', async () => {
      await store.createSession({ prn: 'user:multi' });
      await store.createSession({ prn: 'user:multi' });
      await store.createSession({ prn: 'user:other' });

      const sessions = await store.getSessionsForPrincipal('user:multi');
      expect(sessions).toHaveLength(2);
    });
  });

  describe('countSessionsForPrincipal', () => {
    it('should count sessions correctly', async () => {
      await store.createSession({ prn: 'user:count' });
      await store.createSession({ prn: 'user:count' });

      const count = await store.countSessionsForPrincipal('user:count');
      expect(count).toBe(2);
    });
  });

  describe('healthCheck', () => {
    it('should return true when connected', async () => {
      const healthy = await store.healthCheck();
      expect(healthy).toBe(true);
    });
  });
});
