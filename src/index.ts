/**
 * @engjts/mysql-adapter
 * MySQL session store adapter for @engjts/auth
 */

export { MySQLSessionStore, MySQLSessionStoreOptions } from './mysql-store';

// Re-export types that users might need
export type {
  JTSSession,
  CreateSessionInput,
  SessionValidationResult,
  SessionStore,
} from '@engjts/auth/adapter';
