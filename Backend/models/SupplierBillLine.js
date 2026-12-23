const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/database');

/**
 * One charge on a supplier bill. An `expense` line has an Expense of its own, so it shows wherever
 * expenses do; the bill posts it to the books. A `stock` line pays for goods and is not a cost yet.
 */
const SupplierBillLine = sequelize.define('SupplierBillLine', {
  id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  tenantId: { type: DataTypes.UUID, allowNull: false, references: { model: 'tenants', key: 'id' } },
  billId: { type: DataTypes.UUID, allowNull: false, references: { model: 'supplier_bills', key: 'id' } },
  position: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  kind: { type: DataTypes.STRING(20), allowNull: false },
  category: { type: DataTypes.STRING, allowNull: true },
  description: { type: DataTypes.TEXT, allowNull: true },
  amount: { type: DataTypes.DECIMAL(12, 2), allowNull: false },
  expenseId: { type: DataTypes.UUID, allowNull: true, references: { model: 'expenses', key: 'id' } },
  /** The delivery this line pays for: the reference on its stock movements, and its value in the books. */
  deliveryReference: { type: DataTypes.STRING, allowNull: true },
  deliveryValue: { type: DataTypes.DECIMAL(12, 2), allowNull: true },
}, {
  tableName: 'supplier_bill_lines',
  timestamps: true,
  indexes: [
    { fields: ['billId'], name: 'supplier_bill_lines_bill' },
    { fields: ['expenseId'], name: 'supplier_bill_lines_expense' },
    { fields: ['tenantId', 'deliveryReference'], name: 'supplier_bill_lines_delivery' },
  ],
});

module.exports = SupplierBillLine;
