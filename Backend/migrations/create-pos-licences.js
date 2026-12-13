const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '..', '.env') });

const { sequelize } = require('../config/database');

/**
 * ABS POS licences (models/PosLicence*.js): one row per computer running the offline Windows POS,
 * the codes made for it, and the payments for them (Paystack from the website, or recorded by staff).
 * @param {{ closeConnection?: boolean }} [options]
 */
const createPosLicences = async (options = {}) => {
  const { closeConnection = true } = options;
  console.log('[createPosLicences] Starting...');

  try {
    await sequelize.query(`
      CREATE TABLE IF NOT EXISTS pos_licences (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        "machineCode" VARCHAR(8) NOT NULL UNIQUE,
        name VARCHAR(120) NULL,
        "businessName" VARCHAR(160) NULL,
        phone VARCHAR(30) NULL,
        email VARCHAR(160) NULL,
        "licensedUntil" DATE NULL,
        notes TEXT NULL,
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await sequelize.query(`
      CREATE TABLE IF NOT EXISTS pos_licence_payments (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        reference VARCHAR(100) NOT NULL UNIQUE,
        "licenceId" UUID NULL REFERENCES pos_licences(id) ON DELETE SET NULL,
        "machineCode" VARCHAR(8) NOT NULL,
        name VARCHAR(120) NULL,
        "businessName" VARCHAR(160) NULL,
        phone VARCHAR(30) NULL,
        email VARCHAR(160) NULL,
        years INTEGER NOT NULL DEFAULT 1,
        "amountPesewas" INTEGER NOT NULL,
        method VARCHAR(20) NOT NULL,
        status VARCHAR(20) NOT NULL DEFAULT 'pending',
        "paidAt" TIMESTAMPTZ NULL,
        "codeId" UUID NULL,
        "recordedBy" UUID NULL REFERENCES users(id) ON DELETE SET NULL,
        "sentTo" JSONB NULL,
        note TEXT NULL,
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await sequelize.query(`
      CREATE TABLE IF NOT EXISTS pos_licence_codes (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        "licenceId" UUID NOT NULL REFERENCES pos_licences(id) ON DELETE CASCADE,
        kind VARCHAR(20) NOT NULL,
        code VARCHAR(160) NOT NULL,
        date DATE NOT NULL,
        source VARCHAR(20) NOT NULL,
        "paymentId" UUID NULL REFERENCES pos_licence_payments(id) ON DELETE SET NULL,
        "issuedBy" UUID NULL REFERENCES users(id) ON DELETE SET NULL,
        note TEXT NULL,
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await sequelize.query(`
      CREATE INDEX IF NOT EXISTS pos_licence_codes_licence_created ON pos_licence_codes ("licenceId", "createdAt");
    `);
    await sequelize.query(`
      CREATE INDEX IF NOT EXISTS pos_licence_payments_machine_created ON pos_licence_payments ("machineCode", "createdAt");
    `);
    await sequelize.query(`
      CREATE INDEX IF NOT EXISTS pos_licence_payments_status_created ON pos_licence_payments (status, "createdAt");
    `);
    console.log('[createPosLicences] Done.');
  } catch (error) {
    console.error('[createPosLicences] Failed:', error.message);
    throw error;
  } finally {
    if (closeConnection) {
      await sequelize.close();
    }
  }
};

if (require.main === module) {
  createPosLicences().catch(() => process.exit(1));
}

module.exports = createPosLicences;
