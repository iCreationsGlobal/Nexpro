const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/database');

/**
 * A code made for an ABS POS computer (PosLicence): a yearly licence (`date` = last day it works),
 * or a one-time support code to reset the owner PIN or clear the date lock (`date` = the day made).
 */
const PosLicenceCode = sequelize.define('PosLicenceCode', {
  id: {
    type: DataTypes.UUID,
    defaultValue: DataTypes.UUIDV4,
    primaryKey: true
  },
  licenceId: {
    type: DataTypes.UUID,
    allowNull: false
  },
  /** licence | owner_reset | clock_reset */
  kind: {
    type: DataTypes.STRING(20),
    allowNull: false
  },
  code: {
    type: DataTypes.STRING(160),
    allowNull: false
  },
  date: {
    type: DataTypes.DATEONLY,
    allowNull: false
  },
  /** paystack (bought on the website) | admin (made in the control panel) */
  source: {
    type: DataTypes.STRING(20),
    allowNull: false
  },
  /** The payment it was made for, when there was one. */
  paymentId: {
    type: DataTypes.UUID,
    allowNull: true
  },
  issuedBy: {
    type: DataTypes.UUID,
    allowNull: true
  },
  note: {
    type: DataTypes.TEXT,
    allowNull: true
  }
}, {
  tableName: 'pos_licence_codes',
  timestamps: true,
  updatedAt: false
});

module.exports = PosLicenceCode;
