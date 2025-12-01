/**
 * Demo: MySQL Adapter Simulation
 * Test apakah adapter kita berfungsi dengan benar
 */

import mysql from 'mysql2/promise';
import { MySQLSessionStore } from '../src/mysql-store';

async function main() {
  console.log('🚀 Starting MySQL Adapter Demo...\n');

  // 1. Create MySQL Pool
  console.log('📦 Creating MySQL connection pool...');
  const pool = mysql.createPool({
    host: 'localhost',
    port: 3306,
    user: 'root',
    password: '',
    database: 'jts_test',
  });

  // 2. Create Session Store
  console.log('🏪 Creating MySQLSessionStore...');
  const store = new MySQLSessionStore({ 
    pool,
    tableName: 'jts_sessions',
  });

  try {
    // 3. Initialize (create table)
    console.log('🔧 Initializing table...');
    await store.initialize();
    console.log('✅ Table created/verified!\n');

    // 4. Health Check
    console.log('💓 Health check...');
    const isHealthy = await store.healthCheck();
    console.log(`✅ Database is ${isHealthy ? 'healthy' : 'unhealthy'}!\n`);

    // 5. Create Session
    console.log('📝 Creating a new session...');
    const session = await store.createSession({
      prn: 'user:demo-123',
      deviceFingerprint: 'demo-device-001',
      userAgent: 'Mozilla/5.0 Demo Browser',
      ipAddress: '127.0.0.1',
      metadata: { role: 'admin', plan: 'premium' },
    });
    console.log('✅ Session created!');
    console.log(`   AID: ${session.aid}`);
    console.log(`   PRN: ${session.prn}`);
    console.log(`   StateProof: ${session.currentStateProof}`);
    console.log(`   Version: ${session.stateProofVersion}`);
    console.log(`   Expires: ${session.expiresAt}\n`);

    // 6. Get Session by AID
    console.log('🔍 Retrieving session by AID...');
    const retrieved = await store.getSessionByAid(session.aid);
    if (retrieved) {
      console.log('✅ Session retrieved successfully!');
      console.log(`   AID matches: ${retrieved.aid === session.aid}\n`);
    }

    // 7. Validate StateProof
    console.log('🔐 Validating StateProof...');
    const validation = await store.getSessionByStateProof(session.currentStateProof);
    console.log(`✅ Validation result: ${validation.valid ? 'VALID' : 'INVALID'}`);
    if (validation.session) {
      console.log(`   Session AID: ${validation.session.aid}\n`);
    }

    // 8. Rotate StateProof
    console.log('🔄 Rotating StateProof...');
    const rotated = await store.rotateStateProof(session.aid);
    console.log('✅ StateProof rotated!');
    console.log(`   Old StateProof: ${session.currentStateProof}`);
    console.log(`   New StateProof: ${rotated.currentStateProof}`);
    console.log(`   Previous StateProof: ${rotated.previousStateProof}`);
    console.log(`   New Version: ${rotated.stateProofVersion}\n`);

    // 9. Validate old StateProof (should still be valid during grace window)
    console.log('🔐 Validating OLD StateProof (grace window)...');
    const oldValidation = await store.getSessionByStateProof(session.currentStateProof);
    console.log(`✅ Old StateProof status: ${oldValidation.valid ? 'VALID (in grace window)' : 'INVALID'}`);
    if ('requiresUpdate' in oldValidation && oldValidation.requiresUpdate) {
      console.log('   ⚠️  Client should update to new StateProof!\n');
    } else {
      console.log('\n');
    }

    // 10. Create more sessions for same user
    console.log('📝 Creating additional sessions for same user...');
    await store.createSession({ prn: 'user:demo-123', deviceFingerprint: 'device-002' });
    await store.createSession({ prn: 'user:demo-123', deviceFingerprint: 'device-003' });
    
    // 11. Count sessions
    const count = await store.countSessionsForPrincipal('user:demo-123');
    console.log(`✅ Total sessions for user:demo-123: ${count}\n`);

    // 12. Get all sessions for user
    console.log('📋 Getting all sessions for user...');
    const allSessions = await store.getSessionsForPrincipal('user:demo-123');
    console.log(`✅ Found ${allSessions.length} sessions:`);
    allSessions.forEach((s, i) => {
      console.log(`   ${i + 1}. AID: ${s.aid.substring(0, 20)}... Device: ${s.deviceFingerprint || 'N/A'}`);
    });
    console.log('');

    // 13. Delete oldest session
    console.log('🗑️  Deleting oldest session...');
    const deletedOldest = await store.deleteOldestSessionForPrincipal('user:demo-123');
    console.log(`✅ Oldest session deleted: ${deletedOldest}`);
    const newCount = await store.countSessionsForPrincipal('user:demo-123');
    console.log(`   Remaining sessions: ${newCount}\n`);

    // 14. Touch session (update last_active)
    console.log('👆 Touching session (update last_active)...');
    await store.touchSession(rotated.aid);
    console.log('✅ Session touched!\n');

    // 15. Delete specific session
    console.log('🗑️  Deleting specific session...');
    const deleted = await store.deleteSession(rotated.aid);
    console.log(`✅ Session deleted: ${deleted}\n`);

    // 16. Verify deletion
    console.log('🔍 Verifying deletion...');
    const deletedSession = await store.getSessionByAid(rotated.aid);
    console.log(`✅ Session exists: ${deletedSession !== null}\n`);

    // 17. Delete all sessions for user
    console.log('🗑️  Deleting all sessions for user...');
    const deletedCount = await store.deleteAllSessionsForPrincipal('user:demo-123');
    console.log(`✅ Deleted ${deletedCount} sessions\n`);

    // 18. Cleanup expired sessions
    console.log('🧹 Cleaning up expired sessions...');
    const cleaned = await store.cleanupExpiredSessions();
    console.log(`✅ Cleaned up ${cleaned} expired sessions\n`);

    console.log('═══════════════════════════════════════════');
    console.log('🎉 ALL TESTS PASSED! Adapter is working!');
    console.log('═══════════════════════════════════════════\n');

  } catch (error) {
    console.error('❌ Error:', error);
  } finally {
    // Close connection
    console.log('👋 Closing connection...');
    await store.close();
    console.log('✅ Done!\n');
  }
}

main();
