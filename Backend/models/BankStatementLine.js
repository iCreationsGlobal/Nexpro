const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/database');

/** One line of a bank or mobile money statement the business imported. Money in is positive. */
const BankStatementLine = sequelize.define('BankStatementLine', {
  id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  tenantId: { type: DataTypes.UUID, allowNull: false, references: { model: 'tenants', key: 'id' } },
  accountId: { type: DataTypes.UUID, allowNull: false, references: { model: 'accounts', key: 'id' } },
  importId: { type: DataTypes.UUID, allowNull: false },
  /** Order within its import, oldest first. */
  position: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
  date: { type: DataTypes.DATEONLY, allowNull: false },
  description: { type: DataTypes.TEXT },
  reference: { type: DataTypes.STRING(150) },
  amount: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
  balance: { type: DataTypes.DECIMAL(14, 2) },
  /** The same line in another file gives the same value, so importing twice adds nothing. */
  fingerprint: { type: DataTypes.STRING(64), allowNull: false },
  excluded: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  /** What was recorded from this line, so it can be undone: { entries: [{ source, sourceId }], expenseIds: [] } */
  added: { type: DataTypes.JSONB },
  createdBy: { type: DataTypes.UUID, references: { model: 'users', key: 'id' } },
}, {
  tableName: 'bank_statement_lines',
  timestamps: true,
  indexes: [{ unique: true, fields: ['accountId', 'fingerprint'], name: 'bank_statement_lines_account_fingerprint_key' }],
});

module.exports = BankStatementLine;
