const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/database');

/** A statement line and a line in the books that are the same money. */
const BankMatch = sequelize.define('BankMatch', {
  journalEntryLineId: { type: DataTypes.UUID, primaryKey: true, references: { model: 'journal_entry_lines', key: 'id' }, onDelete: 'CASCADE' },
  tenantId: { type: DataTypes.UUID, allowNull: false, references: { model: 'tenants', key: 'id' } },
  statementLineId: { type: DataTypes.UUID, allowNull: false, references: { model: 'bank_statement_lines', key: 'id' }, onDelete: 'CASCADE' },
}, { tableName: 'bank_matches', timestamps: true });

module.exports = BankMatch;
