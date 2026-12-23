const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/database');

/** Checking one account against one statement. Each one starts from the balance the last one ended on. */
const BankReconciliation = sequelize.define('BankReconciliation', {
  id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  tenantId: { type: DataTypes.UUID, allowNull: false, references: { model: 'tenants', key: 'id' } },
  accountId: { type: DataTypes.UUID, allowNull: false, references: { model: 'accounts', key: 'id' } },
  statementDate: { type: DataTypes.DATEONLY, allowNull: false },
  openingBalance: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0 },
  closingBalance: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
  status: { type: DataTypes.STRING(20), allowNull: false, defaultValue: 'open' },
  finishedAt: { type: DataTypes.DATE },
  finishedBy: { type: DataTypes.UUID, references: { model: 'users', key: 'id' } },
  createdBy: { type: DataTypes.UUID, references: { model: 'users', key: 'id' } },
}, { tableName: 'bank_reconciliations', timestamps: true });

module.exports = BankReconciliation;
