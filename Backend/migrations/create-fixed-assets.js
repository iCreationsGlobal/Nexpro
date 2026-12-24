const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '..', '.env') });

const { sequelize } = require('../config/database');

/**
 * Fixed assets (models/FixedAsset.js). Only adds a table, and is safe to run again.
 * @param {{ closeConnection?: boolean }} [options]
 */
const createFixedAssets = async (options = {}) => {
  const { closeConnection = true } = options;
  console.log('[createFixedAssets] Starting...');
  try {
    await sequelize.query(`
      CREATE TABLE IF NOT EXISTS fixed_assets (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        "tenantId" UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        "equipmentId" UUID NULL REFERENCES equipment(id) ON DELETE SET NULL,
        name VARCHAR(150) NOT NULL,
        kind VARCHAR(20) NOT NULL,
        notes TEXT NULL,
        "purchaseDate" DATE NOT NULL,
        "booksDate" DATE NOT NULL,
        origin VARCHAR(20) NOT NULL,
        cost NUMERIC(14, 2) NOT NULL,
        "salvageValue" NUMERIC(14, 2) NOT NULL DEFAULT 0,
        "lifeMonths" INTEGER NULL,
        "openingDepreciation" NUMERIC(14, 2) NOT NULL DEFAULT 0,
        "costAccountId" UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        status VARCHAR(20) NOT NULL DEFAULT 'active',
        "disposalId" UUID NULL,
        "disposalDate" DATE NULL,
        proceeds NUMERIC(14, 2) NULL,
        "disposalGain" NUMERIC(14, 2) NULL,
        "createdBy" UUID NULL REFERENCES users(id) ON DELETE SET NULL,
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`);
    await sequelize.query(`CREATE INDEX IF NOT EXISTS fixed_assets_tenant ON fixed_assets ("tenantId", status)`);
    await sequelize.query(`CREATE UNIQUE INDEX IF NOT EXISTS fixed_assets_equipment ON fixed_assets ("equipmentId") WHERE "equipmentId" IS NOT NULL`);
    console.log('[createFixedAssets] Done.');
  } catch (error) {
    console.error('[createFixedAssets] Failed:', error.message);
    throw error;
  } finally {
    if (closeConnection) await sequelize.close();
  }
};

if (require.main === module) {
  createFixedAssets().catch(() => process.exit(1));
}

module.exports = createFixedAssets;
