const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/database');

/**
 * One thing someone did to a record that affects the money. Only ever added to, never changed.
 * The name is kept as it was, so the history still reads right after a user or record is gone.
 */
const AuditEvent = sequelize.define('AuditEvent', {
  id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  tenantId: { type: DataTypes.UUID, allowNull: false, references: { model: 'tenants', key: 'id' } },
  /** Null when the app did it by itself. Not a foreign key, so removing a user changes nothing here. */
  userId: { type: DataTypes.UUID },
  userName: { type: DataTypes.STRING(150) },
  isSupport: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
  action: { type: DataTypes.STRING(20), allowNull: false },
  entityType: { type: DataTypes.STRING(40), allowNull: false },
  entityId: { type: DataTypes.UUID },
  label: { type: DataTypes.STRING(200) },
  amount: { type: DataTypes.DECIMAL(14, 2) },
  /** { field: { from, to } } */
  changes: { type: DataTypes.JSONB },
  note: { type: DataTypes.TEXT },
}, { tableName: 'audit_events', timestamps: true, updatedAt: false });

module.exports = AuditEvent;
