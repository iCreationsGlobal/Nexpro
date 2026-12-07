/** The shop's details for receipts, and the receipt printer. */
const { getMetaJson, setMetaJson } = require('../db');
const { UserError, text } = require('./common');

const DEFAULT_PRINTER = Object.freeze({
  /** Windows printer name; empty asks each time. */
  deviceName: '',
  paperWidth: 80,
  /** Print the receipt as soon as a sale is done. */
  autoPrint: false,
  /** Pop the cash drawer (plugged into the receipt printer) after a cash sale. */
  openDrawer: false,
});

const MAX_LOGO_CHARS = 400 * 1024;

function getSettings(db) {
  const business = getMetaJson(db, 'business', {}) || {};
  const printer = { ...DEFAULT_PRINTER, ...(getMetaJson(db, 'printer', {}) || {}) };
  return {
    business: {
      name: business.name || '',
      phone: business.phone || '',
      address: business.address || '',
      receiptFooter: business.receiptFooter ?? '',
      logo: business.logo || null,
    },
    printer,
  };
}

function saveBusiness(db, input) {
  const name = text(input?.name, 120);
  if (name.length < 2) throw new UserError("Enter your shop's name.");
  const logo = input?.logo || null;
  if (logo && (!/^data:image\/(png|jpeg|webp);base64,/.test(logo) || logo.length > MAX_LOGO_CHARS)) {
    throw new UserError('Use a smaller JPG or PNG logo.');
  }
  const business = {
    name,
    phone: text(input?.phone, 40),
    address: text(input?.address, 200),
    receiptFooter: text(input?.receiptFooter, 200),
    logo,
  };
  setMetaJson(db, 'business', business);
  return getSettings(db);
}

function savePrinter(db, input) {
  const printer = {
    deviceName: text(input?.deviceName, 200),
    paperWidth: Number(input?.paperWidth) === 58 ? 58 : 80,
    autoPrint: Boolean(input?.autoPrint),
    openDrawer: Boolean(input?.openDrawer),
  };
  setMetaJson(db, 'printer', printer);
  return getSettings(db);
}

module.exports = { getSettings, saveBusiness, savePrinter, DEFAULT_PRINTER };
