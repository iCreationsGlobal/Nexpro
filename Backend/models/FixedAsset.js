const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/database');

/**
 * Something the business keeps and uses for years, such as a van. Its cost becomes an expense a month at
 * a time. What has been charged so far is read from the books, not kept here.
 */
const FixedAsset = sequelize.define('FixedAsset', {
  id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
  tenantId: { type: DataTypes.UUID, allowNull: false, references: { model: 'tenants', key: 'id' } },
  /** The same item on the Equipment page, if it is there. */
  equipmentId: { type: DataTypes.UUID, references: { model: 'equipment', key: 'id' } },
  name: { type: DataTypes.STRING(150), allowNull: false },
  kind: { type: DataTypes.STRING(20), allowNull: false },
  notes: { type: DataTypes.TEXT },
  purchaseDate: { type: DataTypes.DATEONLY, allowNull: false },
  /** The first day it counts in these books: the purchase date, unless it was owned before. */
  booksDate: { type: DataTypes.DATEONLY, allowNull: false },
  /** 'money' (paid from an account), 'owned' (from before these books) or 'expense' (moved from a cost). */
  origin: { type: DataTypes.STRING(20), allowNull: false },
  cost: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
  /** What it should still be worth at the end of its life. */
  salvageValue: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0 },
  /** Null for something that does not lose value, such as land. */
  lifeMonths: { type: DataTypes.INTEGER },
  /** Value already lost before `booksDate`. */
  openingDepreciation: { type: DataTypes.DECIMAL(14, 2), allowNull: false, defaultValue: 0 },
  costAccountId: { type: DataTypes.UUID, allowNull: false, references: { model: 'accounts', key: 'id' } },
  /** 'active', 'sold' or 'scrapped'. */
  status: { type: DataTypes.STRING(20), allowNull: false, defaultValue: 'active' },
  disposalId: { type: DataTypes.UUID },
  disposalDate: { type: DataTypes.DATEONLY },
  proceeds: { type: DataTypes.DECIMAL(14, 2) },
  /** Above zero is a gain, below zero a loss. */
  disposalGain: { type: DataTypes.DECIMAL(14, 2) },
  createdBy: { type: DataTypes.UUID, references: { model: 'users', key: 'id' } },
}, { tableName: 'fixed_assets', timestamps: true });

module.exports = FixedAsset;
