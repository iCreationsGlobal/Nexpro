const { DataTypes } = require('sequelize');
const { sequelize } = require('../config/database');

/**
 * Money for an ABS POS licence: a Paystack checkout from africanbusinesssuite.com/pos (pending until
 * Paystack says it is paid), or cash/MoMo/bank/free recorded by ABS staff in the control panel.
 * The buyer's details are kept here as typed, even if the licence's details change later.
 */
const PosLicencePayment = sequelize.define('PosLicencePayment', {
  id: {
    type: DataTypes.UUID,
    defaultValue: DataTypes.UUIDV4,
    primaryKey: true
  },
  reference: {
    type: DataTypes.STRING(100),
    allowNull: false,
    unique: true
  },
  /** Set once paid (a pending checkout may be for a machine ABS has not seen yet). */
  licenceId: {
    type: DataTypes.UUID,
    allowNull: true
  },
  machineCode: {
    type: DataTypes.STRING(8),
    allowNull: false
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
  years: {
    type: DataTypes.INTEGER,
    allowNull: false,
    defaultValue: 1
  },
  amountPesewas: {
    type: DataTypes.INTEGER,
    allowNull: false
  },
  /** paystack | cash | momo | bank | free */
  method: {
    type: DataTypes.STRING(20),
    allowNull: false
  },
  /** pending | paid | failed */
  status: {
    type: DataTypes.STRING(20),
    allowNull: false,
    defaultValue: 'pending'
  },
  paidAt: {
    type: DataTypes.DATE,
    allowNull: true
  },
  /** The licence code made for it, once paid. */
  codeId: {
    type: DataTypes.UUID,
    allowNull: true
  },
  /** Staff member who recorded a payment taken outside the website. */
  recordedBy: {
    type: DataTypes.UUID,
    allowNull: true
  },
  /** Where the code was sent: { sms, email } (masked). */
  sentTo: {
    type: DataTypes.JSONB,
    allowNull: true
  },
  note: {
    type: DataTypes.TEXT,
    allowNull: true
  }
}, {
  tableName: 'pos_licence_payments',
  timestamps: true
});

module.exports = PosLicencePayment;
