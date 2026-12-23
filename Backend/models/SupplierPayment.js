const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/database');

/** Money paid towards one supplier bill. Paying several at once makes one row each, sharing a batchId. */
const SupplierPayment = sequelize.define('SupplierPayment', {
  id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  tenantId: { type: DataTypes.UUID, allowNull: false, references: { model: 'tenants', key: 'id' } },
  billId: { type: DataTypes.UUID, allowNull: false, references: { model: 'supplier_bills', key: 'id' } },
  vendorId: { type: DataTypes.UUID, allowNull: false, references: { model: 'vendors', key: 'id' } },
  batchId: { type: DataTypes.UUID, allowNull: false },
  amount: { type: DataTypes.DECIMAL(12, 2), allowNull: false },
  paymentDate: { type: DataTypes.DATEONLY, allowNull: false },
  paymentMethod: { type: DataTypes.STRING(30), allowNull: false, defaultValue: 'cash' },
  reference: { type: DataTypes.STRING(100), allowNull: true },
  /** completed or void */
  status: { type: DataTypes.STRING(20), allowNull: false, defaultValue: 'completed' },
  createdBy: { type: DataTypes.UUID, allowNull: true, references: { model: 'users', key: 'id' } },
}, {
  tableName: 'supplier_payments',
  timestamps: true,
  indexes: [
    { fields: ['billId'], name: 'supplier_payments_bill' },
    { fields: ['tenantId', 'vendorId', 'paymentDate'], name: 'supplier_payments_tenant_vendor_date' },
  ],
});

module.exports = SupplierPayment;
