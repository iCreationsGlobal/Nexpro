const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '..', '.env') });

const { sequelize } = require('../config/database');

/**
 * Audit trail (models/AuditEvent.js). Only adds a table, and is safe to run again.
 * @param {{ closeConnection?: boolean }} [options]
 */
const createAuditEvents = async (options = {}) => {
  const { closeConnection = true } = options;
  console.log('[createAuditEvents] Starting...');
  try {
    await sequelize.query(`
      CREATE TABLE IF NOT EXISTS audit_events (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        "tenantId" UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        "userId" UUID NULL,
        "userName" VARCHAR(150) NULL,
        "isSupport" BOOLEAN NOT NULL DEFAULT FALSE,
        action VARCHAR(20) NOT NULL,
        "entityType" VARCHAR(40) NOT NULL,
        "entityId" UUID NULL,
        label VARCHAR(200) NULL,
        amount NUMERIC(14, 2) NULL,
        changes JSONB NULL,
        note TEXT NULL,
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
    await sequelize.query(`CREATE INDEX IF NOT EXISTS audit_events_tenant_time ON audit_events ("tenantId", "createdAt" DESC)`);
    await sequelize.query(`CREATE INDEX IF NOT EXISTS audit_events_entity ON audit_events ("tenantId", "entityId")`);
    console.log('[createAuditEvents] Done.');
  } catch (error) {
    console.error('[createAuditEvents] Failed:', error.message);
    throw error;
  } finally {
    if (closeConnection) await sequelize.close();
  }
};

if (require.main === module) {
  createAuditEvents().catch(() => process.exit(1));
}

module.exports = createAuditEvents;
