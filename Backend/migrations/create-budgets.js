const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '..', '.env') });

const { sequelize } = require('../config/database');

/**
 * Budgets (models/BudgetLine.js). Only adds a table, and is safe to run again.
 * @param {{ closeConnection?: boolean }} [options]
 */
const createBudgets = async (options = {}) => {
  const { closeConnection = true } = options;
  console.log('[createBudgets] Starting...');
  try {
    await sequelize.query(`
      CREATE TABLE IF NOT EXISTS budget_lines (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        "tenantId" UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        "accountId" UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        year INTEGER NOT NULL,
        amounts JSONB NOT NULL,
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
    await sequelize.query(`CREATE UNIQUE INDEX IF NOT EXISTS budget_lines_account_year ON budget_lines ("tenantId", year, "accountId")`);
    console.log('[createBudgets] Done.');
  } catch (error) {
    console.error('[createBudgets] Failed:', error.message);
    throw error;
  } finally {
    if (closeConnection) await sequelize.close();
  }
};

if (require.main === module) {
  createBudgets().catch(() => process.exit(1));
}

module.exports = createBudgets;
