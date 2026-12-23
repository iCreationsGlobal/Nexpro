const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/database');

/** What a supplier has charged the business. The supplier is a Vendor. */
const SupplierBill = sequelize.define('SupplierBill', {
  id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  tenantId: { type: DataTypes.UUID, allowNull: false, references: { model: 'tenants', key: 'id' } },
  shopId: { type: DataTypes.UUID, allowNull: true, references: { model: 'shops', key: 'id' } },
  studioLocationId: { type: DataTypes.UUID, allowNull: true, references: { model: 'studio_locations', key: 'id' } },
  vendorId: { type: DataTypes.UUID, allowNull: false, references: { model: 'vendors', key: 'id' } },
  billNumber: { type: DataTypes.STRING(30), allowNull: false },
  /** The number printed on the supplier's own invoice. */
  supplierReference: { type: DataTypes.STRING(100), allowNull: true },
  billDate: { type: DataTypes.DATEONLY, allowNull: false },
  dueDate: { type: DataTypes.DATEONLY, allowNull: false },
  total: { type: DataTypes.DECIMAL(12, 2), allowNull: false },
  amountPaid: { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0 },
  /** open, partial, paid or void */
  status: { type: DataTypes.STRING(20), allowNull: false, defaultValue: 'open' },
  notes: { type: DataTypes.TEXT, allowNull: true },
  createdBy: { type: DataTypes.UUID, allowNull: true, references: { model: 'users', key: 'id' } },
}, {
  tableName: 'supplier_bills',
  timestamps: true,
  indexes: [
    { unique: true, fields: ['tenantId', 'billNumber'], name: 'supplier_bills_tenant_number_key' },
    { fields: ['tenantId', 'vendorId'], name: 'supplier_bills_tenant_vendor' },
    { fields: ['tenantId', 'status', 'dueDate'], name: 'supplier_bills_tenant_status_due' },
  ],
});

module.exports = SupplierBill;
