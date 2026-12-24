const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/database');

/** What a business plans to earn or spend on one account in one year, month by month. */
const BudgetLine = sequelize.define('BudgetLine', {
  id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  tenantId: { type: DataTypes.UUID, allowNull: false, references: { model: 'tenants', key: 'id' } },
  accountId: { type: DataTypes.UUID, allowNull: false, references: { model: 'accounts', key: 'id' } },
  year: { type: DataTypes.INTEGER, allowNull: false },
  /** Twelve amounts, January first, in the account's normal direction. */
  amounts: { type: DataTypes.JSONB, allowNull: false },
}, { tableName: 'budget_lines', timestamps: true, indexes: [{ unique: true, fields: ['tenantId', 'year', 'accountId'], name: 'budget_lines_account_year' }] });

module.exports = BudgetLine;
