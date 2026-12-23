const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '..', '.env') });

const { sequelize } = require('../config/database');

/**
 * Banking (models/Bank*.js): imported statement lines, what they match in the books, and
 * reconciliations. Only adds tables, and is safe to run again.
 * @param {{ closeConnection?: boolean }} [options]
 */
const createBanking = async (options = {}) => {
  const { closeConnection = true } = options;
  console.log('[createBanking] Starting...');
  try {
    await sequelize.transaction(async (transaction) => {
      const run = (sql) => sequelize.query(sql, { transaction });
      const times = '"createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(), "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()';
      const tenant = '"tenantId" UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE';
      await run(`
        CREATE TABLE IF NOT EXISTS bank_statement_lines (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          ${tenant},
          "accountId" UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
          "importId" UUID NOT NULL,
          position INTEGER NOT NULL DEFAULT 0,
          date DATE NOT NULL,
          description TEXT NULL,
          reference VARCHAR(150) NULL,
          amount NUMERIC(14, 2) NOT NULL,
          balance NUMERIC(14, 2) NULL,
          fingerprint VARCHAR(64) NOT NULL,
          excluded BOOLEAN NOT NULL DEFAULT FALSE,
          added JSONB NULL,
          "createdBy" UUID NULL REFERENCES users(id) ON DELETE SET NULL,
          ${times}
        )`);
      await run(`
        CREATE TABLE IF NOT EXISTS bank_matches (
          "journalEntryLineId" UUID PRIMARY KEY REFERENCES journal_entry_lines(id) ON DELETE CASCADE,
          ${tenant},
          "statementLineId" UUID NOT NULL REFERENCES bank_statement_lines(id) ON DELETE CASCADE,
          ${times}
        )`);
      await run(`
        CREATE TABLE IF NOT EXISTS bank_reconciliations (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          ${tenant},
          "accountId" UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
          "statementDate" DATE NOT NULL,
          "openingBalance" NUMERIC(14, 2) NOT NULL DEFAULT 0,
          "closingBalance" NUMERIC(14, 2) NOT NULL,
          status VARCHAR(20) NOT NULL DEFAULT 'open',
          "finishedAt" TIMESTAMPTZ NULL,
          "finishedBy" UUID NULL REFERENCES users(id) ON DELETE SET NULL,
          "createdBy" UUID NULL REFERENCES users(id) ON DELETE SET NULL,
          ${times}
        )`);
      await run(`
        CREATE TABLE IF NOT EXISTS bank_cleared_lines (
          "journalEntryLineId" UUID PRIMARY KEY REFERENCES journal_entry_lines(id) ON DELETE CASCADE,
          ${tenant},
          "reconciliationId" UUID NOT NULL REFERENCES bank_reconciliations(id) ON DELETE CASCADE,
          baseline BOOLEAN NOT NULL DEFAULT FALSE,
          ${times}
        )`);
      await run(`CREATE UNIQUE INDEX IF NOT EXISTS bank_statement_lines_account_fingerprint_key ON bank_statement_lines ("accountId", fingerprint)`);
      await run(`CREATE INDEX IF NOT EXISTS bank_statement_lines_account_date ON bank_statement_lines ("accountId", date, position)`);
      await run(`CREATE INDEX IF NOT EXISTS bank_statement_lines_tenant ON bank_statement_lines ("tenantId")`);
      await run(`CREATE INDEX IF NOT EXISTS bank_matches_statement_line ON bank_matches ("statementLineId")`);
      await run(`CREATE UNIQUE INDEX IF NOT EXISTS bank_reconciliations_one_open_key ON bank_reconciliations ("accountId") WHERE status = 'open'`);
      await run(`CREATE INDEX IF NOT EXISTS bank_reconciliations_account_date ON bank_reconciliations ("accountId", "statementDate")`);
      await run(`CREATE INDEX IF NOT EXISTS bank_cleared_lines_reconciliation ON bank_cleared_lines ("reconciliationId")`);
    });
    console.log('[createBanking] Done.');
  } catch (error) {
    console.error('[createBanking] Failed:', error.message);
    throw error;
  } finally {
    if (closeConnection) await sequelize.close();
  }
};

if (require.main === module) {
  createBanking().catch(() => process.exit(1));
}

module.exports = createBanking;
