const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '..', '.env') });

const { sequelize } = require('../config/database');

/**
 * Supplier bills (models/SupplierBill*.js, SupplierPayment.js): what suppliers charged, what each charge
 * was for, and what has been paid. Only adds tables, and is safe to run again.
 * @param {{ closeConnection?: boolean }} [options]
 */
const createSupplierBills = async (options = {}) => {
  const { closeConnection = true } = options;
  console.log('[createSupplierBills] Starting...');
  try {
    await sequelize.transaction(async (transaction) => {
      const run = (sql) => sequelize.query(sql, { transaction });
      await run(`
        CREATE TABLE IF NOT EXISTS supplier_bills (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          "tenantId" UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
          "shopId" UUID NULL REFERENCES shops(id) ON DELETE SET NULL,
          "studioLocationId" UUID NULL REFERENCES studio_locations(id) ON DELETE SET NULL,
          "vendorId" UUID NOT NULL REFERENCES vendors(id) ON DELETE RESTRICT,
          "billNumber" VARCHAR(30) NOT NULL,
          "supplierReference" VARCHAR(100) NULL,
          "billDate" DATE NOT NULL,
          "dueDate" DATE NOT NULL,
          total NUMERIC(12, 2) NOT NULL,
          "amountPaid" NUMERIC(12, 2) NOT NULL DEFAULT 0,
          status VARCHAR(20) NOT NULL DEFAULT 'open',
          notes TEXT NULL,
          "createdBy" UUID NULL REFERENCES users(id) ON DELETE SET NULL,
          "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )`);
      await run(`
        CREATE TABLE IF NOT EXISTS supplier_bill_lines (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          "tenantId" UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
          "billId" UUID NOT NULL REFERENCES supplier_bills(id) ON DELETE CASCADE,
          position INTEGER NOT NULL DEFAULT 0,
          kind VARCHAR(20) NOT NULL,
          category VARCHAR(255) NULL,
          description TEXT NULL,
          amount NUMERIC(12, 2) NOT NULL,
          "expenseId" UUID NULL REFERENCES expenses(id) ON DELETE SET NULL,
          "deliveryReference" VARCHAR(255) NULL,
          "deliveryValue" NUMERIC(12, 2) NULL,
          "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )`);
      await run(`
        CREATE TABLE IF NOT EXISTS supplier_payments (
          id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
          "tenantId" UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
          "billId" UUID NOT NULL REFERENCES supplier_bills(id) ON DELETE CASCADE,
          "vendorId" UUID NOT NULL REFERENCES vendors(id) ON DELETE RESTRICT,
          "batchId" UUID NOT NULL,
          amount NUMERIC(12, 2) NOT NULL,
          "paymentDate" DATE NOT NULL,
          "paymentMethod" VARCHAR(30) NOT NULL DEFAULT 'cash',
          reference VARCHAR(100) NULL,
          status VARCHAR(20) NOT NULL DEFAULT 'completed',
          "createdBy" UUID NULL REFERENCES users(id) ON DELETE SET NULL,
          "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )`);
      await run(`CREATE UNIQUE INDEX IF NOT EXISTS supplier_bills_tenant_number_key ON supplier_bills ("tenantId", "billNumber")`);
      await run(`CREATE INDEX IF NOT EXISTS supplier_bills_tenant_vendor ON supplier_bills ("tenantId", "vendorId")`);
      await run(`CREATE INDEX IF NOT EXISTS supplier_bills_tenant_status_due ON supplier_bills ("tenantId", status, "dueDate")`);
      await run(`CREATE INDEX IF NOT EXISTS supplier_bill_lines_bill ON supplier_bill_lines ("billId")`);
      await run(`CREATE INDEX IF NOT EXISTS supplier_bill_lines_expense ON supplier_bill_lines ("expenseId")`);
      await run(`CREATE INDEX IF NOT EXISTS supplier_bill_lines_delivery ON supplier_bill_lines ("tenantId", "deliveryReference")`);
      await run(`CREATE INDEX IF NOT EXISTS supplier_payments_bill ON supplier_payments ("billId")`);
      await run(`CREATE INDEX IF NOT EXISTS supplier_payments_tenant_vendor_date ON supplier_payments ("tenantId", "vendorId", "paymentDate")`);
    });
    console.log('[createSupplierBills] Done.');
  } catch (error) {
    console.error('[createSupplierBills] Failed:', error.message);
    throw error;
  } finally {
    if (closeConnection) await sequelize.close();
  }
};

if (require.main === module) {
  createSupplierBills().catch(() => process.exit(1));
}

module.exports = createSupplierBills;
