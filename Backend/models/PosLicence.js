const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/database');

/**
 * One computer running ABS POS, the offline Windows point of sale (pos-desktop/), and who it belongs
 * to. Licence codes only work on the computer they were made for, so there is one row per machine
 * code; buying again extends `licensedUntil` instead of adding a second licence.
 * Its codes are in PosLicenceCode and its payments in PosLicencePayment (services/posLicenceService.js).
 */
const PosLicence = sequelize.define('PosLicence', {
  id: {
    type: DataTypes.UUID,
    defaultValue: DataTypes.UUIDV4,
    primaryKey: true
  },
  /** The 8 characters the app shows, without the dash (e.g. 7K3D9QWX). */
  machineCode: {
    type: DataTypes.STRING(8),
    allowNull: false,
    unique: true
  },
  name: {
    type: DataTypes.STRING(120),
    allowNull: true
  },
  businessName: {
    type: DataTypes.STRING(160),
    allowNull: true
  },
  phone: {
    type: DataTypes.STRING(30),
    allowNull: true
  },
  email: {
    type: DataTypes.STRING(160),
    allowNull: true
  },
  /** Last day the newest licence code works; null if it only ever had support codes. */
  licensedUntil: {
    type: DataTypes.DATEONLY,
    allowNull: true
  },
  notes: {
    type: DataTypes.TEXT,
    allowNull: true
  }
}, {
  tableName: 'pos_licences',
  timestamps: true
});

module.exports = PosLicence;
