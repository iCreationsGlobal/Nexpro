const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/database');

/** A line in the books ticked off in a reconciliation. `baseline` marks lines from before the first one. */
const BankClearedLine = sequelize.define('BankClearedLine', {
  journalEntryLineId: { type: DataTypes.UUID, primaryKey: true, references: { model: 'journal_entry_lines', key: 'id' }, onDelete: 'CASCADE' },
  tenantId: { type: DataTypes.UUID, allowNull: false, references: { model: 'tenants', key: 'id' } },
  reconciliationId: { type: DataTypes.UUID, allowNull: false, references: { model: 'bank_reconciliations', key: 'id' }, onDelete: 'CASCADE' },
  baseline: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
}, { tableName: 'bank_cleared_lines', timestamps: true });

module.exports = BankClearedLine;
