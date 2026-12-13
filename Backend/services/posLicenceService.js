/**
 * ABS POS licences: selling the offline Windows point of sale (pos-desktop/) and making its codes.
 *
 * - A shop buys on africanbusinesssuite.com/pos with its machine code: a Paystack checkout
 *   (PosLicencePayment, pending) that, once Paystack says it is paid (verify or webhook, whichever
 *   comes first), extends the computer's licence by a year and makes its code, once.
 * - ABS staff can also record cash/MoMo/bank/free payments, renew, and make one-time support codes
 *   in the control panel (/admin/pos-licences).
 * - One PosLicence per computer: codes only work on the machine they were made for, so buying again
 *   extends the end date rather than adding a licence.
 * - The installer is served from this server (ABS_POS_DOWNLOAD_DIR, uploaded with
 *   scripts/upload-abs-pos.sh), so downloads come from ABS's own domain.
 */
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Op } = require('sequelize');
const { sequelize } = require('../config/database');
const { PosLicence, PosLicenceCode, PosLicencePayment, User } = require('../models');
const codes = require('./posLicenceCodes');

const TRIAL_DAYS = 14;
const EXPIRING_DAYS = 30;
const SUPPORT_PHONE = '055 515 5972';
const PAYMENT_METHODS = ['paystack', 'cash', 'momo', 'bank', 'free'];

class PosLicenceError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

const priceGhs = () => {
  const value = Number(process.env.ABS_POS_PRICE_GHS);
  return Number.isFinite(value) && value > 0 ? value : 1000;
};
const siteUrl = () => (process.env.ABS_POS_SITE_URL || 'https://africanbusinesssuite.com').replace(/\/$/, '');
const apiUrl = () => (process.env.API_PUBLIC_URL || process.env.API_URL || 'https://api.africanbusinesssuite.com').replace(/\/$/, '');
const downloadDir = () => process.env.ABS_POS_DOWNLOAD_DIR || path.join(os.homedir(), 'abs-pos-downloads');

/** Today in Ghana (UTC, no daylight saving), as the shop's computer sees it. */
const today = (now = new Date()) => now.toISOString().slice(0, 10);

/** Same day `years` later; 29 February becomes 28 February (as the website and control panel show it). */
function addYears(date, years) {
  const [y, m, d] = String(date).split('-').map(Number);
  const lastDay = new Date(Date.UTC(y + years, m, 0)).getUTCDate();
  return new Date(Date.UTC(y + years, m - 1, Math.min(d, lastDay))).toISOString().slice(0, 10);
}

function addDays(date, days) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** The end date after paying for `years` more: from the current end if it is still running, else from today. */
function nextUntil(currentUntil, years, now = new Date()) {
  const start = currentUntil && currentUntil >= today(now) ? currentUntil : today(now);
  return addYears(start, years);
}

function licenceStatus(licensedUntil, now = new Date()) {
  if (!licensedUntil) return 'none';
  const day = today(now);
  if (licensedUntil < day) return 'expired';
  if (licensedUntil < addDays(day, EXPIRING_DAYS)) return 'expiring';
  return 'active';
}

function maskPhone(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length < 6) return null;
  const local = digits.startsWith('233') ? `0${digits.slice(3)}` : digits;
  return `${local.slice(0, 3)}•••${local.slice(-3)}`;
}

function maskEmail(email) {
  const [user, domain] = String(email || '').split('@');
  if (!user || !domain) return null;
  return `${user.charAt(0)}•••@${domain}`;
}

const cleanText = (value, max) => {
  const text = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
  return text ? text.slice(0, max) : null;
};

function cleanEmail(value) {
  const email = cleanText(value, 160);
  if (!email) return null;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new PosLicenceError('That email address does not look right.');
  return email.toLowerCase();
}

function cleanPhone(value, { required = false } = {}) {
  const phone = cleanText(value, 30);
  if (!phone) {
    if (required) throw new PosLicenceError('Enter a phone number, so we can send you the code by SMS.');
    return null;
  }
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 9 || digits.length > 15) throw new PosLicenceError('That phone number does not look right.');
  return phone;
}

/** 'XXXX-XXXX' → 'XXXXXXXX', or a user-facing error. */
function cleanMachineCode(value) {
  const formatted = codes.formatMachineCode(value);
  if (!formatted) {
    throw new PosLicenceError('The machine code has 8 letters and numbers, like 7K3D-9QWX. Find it in ABS POS: Settings > Licence.');
  }
  return formatted.replace('-', '');
}

const showMachine = (machineCode) => codes.formatMachineCode(machineCode);

function formatDay(date) {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}

/** The .txt a shop can carry to its computer on a USB stick and open in ABS POS. */
function licenceFile({ machineCode, kind, date, code, businessName }) {
  const machine = showMachine(machineCode);
  const what = {
    licence: `Works until: ${formatDay(date)}`,
    owner_reset: `Owner PIN reset. Works once, within 2 days of ${formatDay(date)}.`,
    clock_reset: 'Computer date reset. Works once.',
  }[kind];
  const lines = [
    kind === 'licence' ? 'ABS POS licence' : 'ABS POS support code',
    '',
    ...(businessName ? [`Business: ${businessName}`] : []),
    `Machine code: ${machine}`,
    what,
    '',
    kind === 'licence' ? 'Licence code:' : 'Code:',
    ...codes.codeRows(code),
    '',
    kind === 'licence'
      ? 'In ABS POS: Settings > Licence > Open licence file. Or type the code there.'
      : 'Type this code in ABS POS where it asks for the code from ABS.',
    `This code only works on the computer with machine code ${machine}.`,
    `Help: call or WhatsApp ABS on ${SUPPORT_PHONE}.`,
    '',
  ];
  const prefix = kind === 'licence' ? 'ABS-POS-licence' : 'ABS-POS-support-code';
  return { name: `${prefix}-${machine}.txt`, text: lines.join('\r\n') };
}

const person = (user) => (user ? { id: user.id, name: user.name || user.email || 'ABS staff' } : null);
const ghs = (pesewas) => Math.round(Number(pesewas || 0)) / 100;

function serializeCode(row, licence, issuer = row.issuer) {
  const kind = row.kind;
  return {
    id: row.id,
    kind,
    code: row.code,
    codeRows: codes.codeRows(row.code),
    date: row.date,
    source: row.source,
    note: row.note || null,
    createdAt: row.createdAt,
    issuedBy: person(issuer),
    licenceFile: licenceFile({ machineCode: licence.machineCode, kind, date: row.date, code: row.code, businessName: licence.businessName }),
  };
}

function serializePayment(row) {
  return {
    id: row.id,
    reference: row.reference,
    machineCode: showMachine(row.machineCode),
    name: row.name,
    businessName: row.businessName,
    phone: row.phone,
    email: row.email,
    amountGhs: ghs(row.amountPesewas),
    years: row.years,
    method: row.method,
    status: row.status,
    paidAt: row.paidAt,
    createdAt: row.createdAt,
    recordedBy: person(row.recorder),
    licenceId: row.licenceId,
    note: row.note || null,
  };
}

function serializeLicence(row, { lastCodeAt = null, totalPaidPesewas = 0 } = {}, now = new Date()) {
  return {
    id: row.id,
    machineCode: showMachine(row.machineCode),
    name: row.name,
    businessName: row.businessName,
    phone: row.phone,
    email: row.email,
    licensedUntil: row.licensedUntil,
    status: licenceStatus(row.licensedUntil, now),
    notes: row.notes,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    lastCodeAt,
    totalPaidGhs: ghs(totalPaidPesewas),
  };
}

function requireKey() {
  const key = codes.privateKeyFromEnv();
  if (!key) throw new PosLicenceError(`Licence codes cannot be made right now. Call ABS on ${SUPPORT_PHONE}.`, 503);
  return key;
}

/** The computer's row, locked for this transaction; made if ABS has not seen it before. */
async function lockLicence(machineCode, details, transaction) {
  const [licence] = await PosLicence.findOrCreate({
    where: { machineCode },
    defaults: { machineCode, ...details },
    transaction,
  });
  return PosLicence.findByPk(licence.id, { transaction, lock: transaction.LOCK.UPDATE });
}

/** The details the buyer typed (newest wins); blanks never wipe what ABS already has. */
function mergeDetails(details) {
  const next = {};
  for (const key of ['name', 'businessName', 'phone', 'email']) {
    if (details[key]) next[key] = details[key];
  }
  return next;
}

/**
 * Makes a code and stores it. For a licence code, also moves the licence's end date.
 * @returns {Promise<PosLicenceCode>}
 */
async function storeCode({ licence, kind, date, source, paymentId = null, issuedBy = null, note = null, transaction }) {
  const code = codes.makeCode({
    privateKeyHex: requireKey(),
    machineCode: licence.machineCode,
    kind: codes.KIND_NAMES[kind],
    date,
  });
  const row = await PosLicenceCode.create(
    { licenceId: licence.id, kind, code, date, source, paymentId, issuedBy, note },
    { transaction },
  );
  if (kind === 'licence') await licence.update({ licensedUntil: date }, { transaction });
  return row;
}

/**
 * Sends a licence code by SMS and/or email. Never throws: a code that could not be sent is still
 * on the page and in the control panel.
 * @returns {Promise<{ sms: string|null, email: string|null }>} where it went (masked)
 */
async function sendCode({ licence, codeRow, phone, email }) {
  const sent = { sms: null, email: null };
  const machine = showMachine(licence.machineCode);
  const isLicence = codeRow.kind === 'licence';
  if (phone) {
    try {
      const smsService = require('./smsService');
      const text = isLicence
        ? `ABS POS licence for computer ${machine}, works until ${formatDay(codeRow.date)}. Type in ABS POS > Settings > Licence:\n${codeRow.code}`
        : `ABS POS code for computer ${machine}:\n${codeRow.code}`;
      const result = await smsService.sendPlatformMessage(phone, text, {
        source: 'abs_pos_licence',
        context: { machineCode: licence.machineCode, codeId: codeRow.id },
      });
      if (result.success) sent.sms = maskPhone(phone);
      else console.warn('[ABS POS] Licence SMS not sent:', result.errorCode || result.error);
    } catch (error) {
      console.error('[ABS POS] Licence SMS failed:', error.message);
    }
  }
  if (email) {
    try {
      const emailService = require('./emailService');
      const file = licenceFile({ machineCode: licence.machineCode, kind: codeRow.kind, date: codeRow.date, code: codeRow.code, businessName: licence.businessName });
      const rows = codes.codeRows(codeRow.code).map((row) => `<div>${row}</div>`).join('');
      const html = `
        <div style="font-family:Arial,sans-serif;font-size:16px;color:#111;max-width:560px">
          <h2 style="margin:0 0 12px">${isLicence ? 'Your ABS POS licence' : 'Your ABS POS code'}</h2>
          <p>Computer (machine code): <strong>${machine}</strong>${isLicence ? `<br>Works until: <strong>${formatDay(codeRow.date)}</strong>` : ''}</p>
          <p>${isLicence ? 'In ABS POS, go to Settings &gt; Licence. Open the attached licence file, or type this code:' : 'Type this code in ABS POS:'}</p>
          <div style="font-family:Consolas,Menlo,monospace;font-size:18px;line-height:1.8;letter-spacing:1px;background:#f4f4f5;border-radius:8px;padding:12px 16px">${rows}</div>
          <p style="color:#555;font-size:14px">This code only works on computer ${machine}. Help: call or WhatsApp ABS on ${SUPPORT_PHONE}.</p>
        </div>`;
      const result = await emailService.sendPlatformMessage(
        email,
        isLicence ? `Your ABS POS licence (works until ${formatDay(codeRow.date)})` : 'Your ABS POS code',
        html,
        file.text,
        [{ filename: file.name, content: Buffer.from(file.text, 'utf8'), contentType: 'text/plain' }],
        { categories: ['transactional', 'abs_pos_licence'], context: { source: 'abs_pos_licence' } },
      );
      if (result?.success) sent.email = maskEmail(email);
      else console.warn('[ABS POS] Licence email not sent:', result?.error);
    } catch (error) {
      console.error('[ABS POS] Licence email failed:', error.message);
    }
  }
  return sent;
}

// ---------------------------------------------------------------------------------------------
// Website (public)
// ---------------------------------------------------------------------------------------------

/** What the website shows about the installer on this server, or null if none is uploaded. */
function downloadInfo() {
  const manifest = readManifest();
  if (!manifest) return null;
  const url = (arch) => (manifest.files[arch] ? `${apiUrl()}/api/public/pos/download?arch=${arch}` : null);
  return {
    version: manifest.version,
    sizeBytes: manifest.files.x64?.size || null,
    uploadedAt: manifest.uploadedAt || null,
    x64Url: url('x64'),
    ia32Url: url('ia32'),
  };
}

/** latest.json, written by scripts/upload-abs-pos.sh next to the installers. */
function readManifest() {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(downloadDir(), 'latest.json'), 'utf8'));
    const files = {};
    for (const arch of ['x64', 'ia32']) {
      const entry = raw?.files?.[arch];
      if (!entry?.file) continue;
      const file = path.basename(String(entry.file));
      if (!/^ABS-POS-Setup-[\w.-]+\.exe$/.test(file)) continue;
      const full = path.join(downloadDir(), file);
      if (!fs.existsSync(full)) continue;
      files[arch] = { file, path: full, size: fs.statSync(full).size, sha256: entry.sha256 || null };
    }
    if (!files.x64 && !files.ia32) return null;
    return { version: String(raw.version || ''), uploadedAt: raw.uploadedAt || null, files };
  } catch {
    return null;
  }
}

/** The installer to send for a download, or null. */
function installerFile(arch = 'x64') {
  const manifest = readManifest();
  const entry = manifest?.files?.[arch === 'ia32' ? 'ia32' : 'x64'];
  return entry ? { ...entry, version: manifest.version } : null;
}

function publicInfo() {
  return { priceGhs: priceGhs(), trialDays: TRIAL_DAYS, download: downloadInfo() };
}

async function machineInfo(machineCodeInput) {
  const machineCode = cleanMachineCode(machineCodeInput);
  const licence = await PosLicence.findOne({ where: { machineCode }, attributes: ['licensedUntil'] });
  return { machineCode: showMachine(machineCode), licensedUntil: licence?.licensedUntil || null };
}

/**
 * Starts a Paystack checkout for one year on one computer.
 * @returns {Promise<{ authorizationUrl: string, reference: string, amountGhs: number, renewing: boolean, licensedUntil: string }>}
 */
async function startCheckout(body = {}) {
  const machineCode = cleanMachineCode(body.machineCode);
  const name = cleanText(body.name, 120);
  if (!name) throw new PosLicenceError('Enter your name.');
  const businessName = cleanText(body.businessName, 160);
  const phone = cleanPhone(body.phone, { required: true });
  const email = cleanEmail(body.email);
  const paymentMethod = body.paymentMethod === 'card' ? 'card' : 'mobile_money';
  requireKey(); // Never take money for a code this server cannot make.

  const paystackService = require('./paystackService');
  if (!paystackService.secretKey) throw new PosLicenceError(`Paying online is not available right now. Call ABS on ${SUPPORT_PHONE}.`, 503);

  const existing = await PosLicence.findOne({ where: { machineCode }, attributes: ['licensedUntil'] });
  const years = 1;
  const amountPesewas = Math.round(priceGhs() * 100) * years;
  const reference = `ABSPOS_${machineCode}_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;

  const payment = await PosLicencePayment.create({
    reference, machineCode, name, businessName, phone, email, years, amountPesewas, method: 'paystack', status: 'pending',
  });

  let result;
  try {
    result = await paystackService.initializeTransaction({
      // Paystack needs an email; the shop may not have one.
      email: email || `pos-${machineCode.toLowerCase()}@africanbusinesssuite.com`,
      amount: amountPesewas,
      currency: 'GHS',
      reference,
      callback_url: `${siteUrl()}/pos/licence`,
      channels: paymentMethod === 'card' ? ['card'] : ['mobile_money'],
      metadata: {
        type: 'abs_pos_licence',
        paymentId: payment.id,
        machineCode,
        custom_fields: [
          { display_name: 'Product', variable_name: 'product', value: 'ABS POS licence (1 year)' },
          { display_name: 'Machine code', variable_name: 'machine_code', value: showMachine(machineCode) },
        ],
      },
    });
  } catch (error) {
    await payment.update({ status: 'failed', note: 'Paystack checkout could not start' });
    const status = error?.response?.status;
    if (paymentMethod === 'mobile_money' && [400, 403].includes(status)) {
      throw new PosLicenceError('Mobile Money is not available right now. Please pay by card, or call ABS.', 400);
    }
    throw new PosLicenceError('The payment page could not open. Please try again in a minute.', 502);
  }
  if (!result?.status || !result?.data?.authorization_url) {
    await payment.update({ status: 'failed', note: 'Paystack checkout could not start' });
    throw new PosLicenceError('The payment page could not open. Please try again in a minute.', 502);
  }

  return {
    authorizationUrl: result.data.authorization_url,
    reference,
    amountGhs: ghs(amountPesewas),
    renewing: Boolean(existing?.licensedUntil),
    licensedUntil: nextUntil(existing?.licensedUntil, years),
  };
}

/**
 * Applies a verified Paystack transaction to its ABS POS payment: extends the licence and makes
 * the code, once, however many times Paystack (webhook) or the buyer's browser (verify) report it.
 * @param {object} tx Paystack transaction data (from verifyTransaction)
 * @returns {Promise<{ payment: PosLicencePayment, codeRow: PosLicenceCode|null, licence: PosLicence|null, alreadyRecorded: boolean } | null>}
 */
async function applyPaystackTransaction(tx, source = 'verify') {
  const reference = tx?.reference;
  if (!reference) return null;
  const outcome = await sequelize.transaction(async (transaction) => {
    const payment = await PosLicencePayment.findOne({ where: { reference }, transaction, lock: transaction.LOCK.UPDATE });
    if (!payment) return null;
    if (payment.status === 'paid') {
      const licence = payment.licenceId ? await PosLicence.findByPk(payment.licenceId, { transaction }) : null;
      const codeRow = payment.codeId ? await PosLicenceCode.findByPk(payment.codeId, { transaction }) : null;
      return { payment, licence, codeRow, alreadyRecorded: true };
    }
    if (tx.status !== 'success') {
      // Paystack calls a checkout "abandoned" until it is paid, so only these mean it will not be.
      if (['failed', 'reversed'].includes(tx.status)) await payment.update({ status: 'failed' }, { transaction });
      return { payment, licence: null, codeRow: null, alreadyRecorded: false };
    }
    if (String(tx.currency || 'GHS').toUpperCase() !== 'GHS' || Number(tx.amount) < payment.amountPesewas) {
      console.error('[ABS POS] Paystack amount does not match the licence price', { reference, amount: tx.amount, currency: tx.currency });
      await payment.update({ status: 'failed', note: `Paid ${tx.currency} ${Number(tx.amount) / 100}, expected GHS ${payment.amountPesewas / 100}` }, { transaction });
      return { payment, licence: null, codeRow: null, alreadyRecorded: false };
    }

    const details = { name: payment.name, businessName: payment.businessName, phone: payment.phone, email: payment.email };
    const licence = await lockLicence(payment.machineCode, details, transaction);
    await licence.update(mergeDetails(details), { transaction });
    const until = nextUntil(licence.licensedUntil, payment.years);
    const codeRow = await storeCode({ licence, kind: 'licence', date: until, source: 'paystack', paymentId: payment.id, transaction });
    await payment.update({
      status: 'paid',
      paidAt: tx.paid_at ? new Date(tx.paid_at) : new Date(),
      licenceId: licence.id,
      codeId: codeRow.id,
      note: `Confirmed by ${source}`,
    }, { transaction });
    return { payment, licence, codeRow, alreadyRecorded: false };
  });

  if (outcome?.codeRow && !outcome.alreadyRecorded) {
    const sent = await sendCode({ licence: outcome.licence, codeRow: outcome.codeRow, phone: outcome.payment.phone, email: outcome.payment.email });
    await outcome.payment.update({ sentTo: sent });
  }
  return outcome;
}

/** What the website's /pos/licence page shows for a checkout, checking Paystack while it is pending. */
async function checkoutResult(reference) {
  const ref = cleanText(reference, 100);
  let payment = ref ? await PosLicencePayment.findOne({ where: { reference: ref } }) : null;
  if (!payment) throw new PosLicenceError('We could not find that payment.', 404);

  if (payment.status === 'pending') {
    try {
      const paystackService = require('./paystackService');
      const result = await paystackService.verifyTransaction(ref);
      if (result?.status && result.data) await applyPaystackTransaction(result.data, 'verify');
    } catch (error) {
      // Paystack answers 400 until the buyer finishes paying; keep showing "pending".
      if (error?.response?.status !== 400) console.warn('[ABS POS] Paystack verify failed:', error.message);
    }
    payment = await PosLicencePayment.findOne({ where: { reference: ref } });
  }

  const base = {
    status: payment.status,
    machineCode: showMachine(payment.machineCode),
    amountGhs: ghs(payment.amountPesewas),
    licensedUntil: null,
    code: null,
    codeRows: null,
    licenceFile: null,
    sentBySms: payment.sentTo?.sms || null,
    sentByEmail: payment.sentTo?.email || null,
  };
  if (payment.status !== 'paid' || !payment.codeId) return base;
  const codeRow = await PosLicenceCode.findByPk(payment.codeId);
  const licence = await PosLicence.findByPk(payment.licenceId);
  if (!codeRow || !licence) return base;
  return {
    ...base,
    licensedUntil: codeRow.date,
    code: codeRow.code,
    codeRows: codes.codeRows(codeRow.code),
    licenceFile: licenceFile({ machineCode: licence.machineCode, kind: 'licence', date: codeRow.date, code: codeRow.code, businessName: licence.businessName }),
  };
}

// ---------------------------------------------------------------------------------------------
// Control panel (platform admin)
// ---------------------------------------------------------------------------------------------

const userInclude = (as) => ({ model: User, as, attributes: ['id', 'name', 'email'], required: false });

function pageParams(query = {}) {
  const page = Math.max(1, parseInt(query.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(query.limit, 10) || 20));
  return { page, limit, offset: (page - 1) * limit };
}

function searchWhere(search, fields) {
  const text = cleanText(search, 100);
  if (!text) return null;
  const like = `%${text.replace(/[%_\\]/g, '\\$&')}%`;
  const ors = fields.map((field) => ({ [field]: { [Op.iLike]: like } }));
  const machine = codes.normalise(text);
  if (machine.length >= 3 && machine.length <= 8) ors.push({ machineCode: { [Op.like]: `%${machine}%` } });
  return { [Op.or]: ors };
}

async function licenceExtras(ids) {
  if (!ids.length) return {};
  const [lastCodes, paid] = await Promise.all([
    PosLicenceCode.findAll({
      attributes: ['licenceId', [sequelize.fn('MAX', sequelize.col('createdAt')), 'lastCodeAt']],
      where: { licenceId: ids },
      group: ['licenceId'],
      raw: true,
    }),
    PosLicencePayment.findAll({
      attributes: ['licenceId', [sequelize.fn('SUM', sequelize.col('amountPesewas')), 'total']],
      where: { licenceId: ids, status: 'paid' },
      group: ['licenceId'],
      raw: true,
    }),
  ]);
  const extras = {};
  for (const id of ids) extras[id] = { lastCodeAt: null, totalPaidPesewas: 0 };
  for (const row of lastCodes) extras[row.licenceId].lastCodeAt = row.lastCodeAt;
  for (const row of paid) extras[row.licenceId].totalPaidPesewas = Number(row.total) || 0;
  return extras;
}

async function listLicences(query = {}, now = new Date()) {
  const { page, limit, offset } = pageParams(query);
  const day = today(now);
  const soon = addDays(day, EXPIRING_DAYS);
  const statusWhere = {
    active: { licensedUntil: { [Op.gte]: soon } },
    expiring: { licensedUntil: { [Op.gte]: day, [Op.lt]: soon } },
    expired: { licensedUntil: { [Op.lt]: day } },
    none: { licensedUntil: null },
  }[query.status];
  const parts = [statusWhere, searchWhere(query.search, ['name', 'businessName', 'phone', 'email'])].filter(Boolean);
  const where = parts.length ? { [Op.and]: parts } : {};

  const { rows, count } = await PosLicence.findAndCountAll({
    where,
    order: [['updatedAt', 'DESC']],
    limit,
    offset,
  });
  const extras = await licenceExtras(rows.map((row) => row.id));

  const yearStart = new Date(Date.UTC(now.getUTCFullYear(), 0, 1));
  const [active, expiring, expired, paidThisYear] = await Promise.all([
    PosLicence.count({ where: { licensedUntil: { [Op.gte]: soon } } }),
    PosLicence.count({ where: { licensedUntil: { [Op.gte]: day, [Op.lt]: soon } } }),
    PosLicence.count({ where: { licensedUntil: { [Op.lt]: day } } }),
    PosLicencePayment.sum('amountPesewas', { where: { status: 'paid', paidAt: { [Op.gte]: yearStart } } }),
  ]);
  const download = downloadInfo();

  return {
    data: rows.map((row) => serializeLicence(row, extras[row.id], now)),
    pagination: { page, limit, total: count },
    summary: {
      active,
      expiring,
      expired,
      paidThisYearGhs: ghs(paidThisYear),
      priceGhs: priceGhs(),
      download: download ? { version: download.version, uploadedAt: download.uploadedAt, sizeBytes: download.sizeBytes } : null,
    },
  };
}

async function listPayments(query = {}) {
  const { page, limit, offset } = pageParams(query);
  const parts = [
    ['paid', 'pending', 'failed'].includes(query.status) ? { status: query.status } : null,
    searchWhere(query.search, ['name', 'businessName', 'phone', 'email', 'reference']),
  ].filter(Boolean);
  const { rows, count } = await PosLicencePayment.findAndCountAll({
    where: parts.length ? { [Op.and]: parts } : {},
    include: [userInclude('recorder')],
    order: [['createdAt', 'DESC']],
    limit,
    offset,
  });
  return { data: rows.map(serializePayment), pagination: { page, limit, total: count } };
}

async function findLicence(id) {
  const licence = /^[0-9a-f-]{36}$/i.test(String(id)) ? await PosLicence.findByPk(id) : null;
  if (!licence) throw new PosLicenceError('That licence was not found.', 404);
  return licence;
}

async function licenceDetail(id, now = new Date()) {
  const licence = await findLicence(id);
  const [codeRows, payments, extras] = await Promise.all([
    PosLicenceCode.findAll({ where: { licenceId: licence.id }, include: [userInclude('issuer')], order: [['createdAt', 'DESC']] }),
    PosLicencePayment.findAll({ where: { licenceId: licence.id }, include: [userInclude('recorder')], order: [['createdAt', 'DESC']] }),
    licenceExtras([licence.id]),
  ]);
  return {
    ...serializeLicence(licence, extras[licence.id], now),
    codes: codeRows.map((row) => serializeCode(row, licence)),
    payments: payments.map(serializePayment),
  };
}

/**
 * Staff took payment outside the website (or are giving a licence free): record it and make the code.
 */
async function issueByAdmin(body = {}, adminUser, now = new Date()) {
  const machineCode = cleanMachineCode(body.machineCode);
  const name = cleanText(body.name, 120);
  if (!name) throw new PosLicenceError('Enter the customer\'s name.');
  const details = {
    name,
    businessName: cleanText(body.businessName, 160),
    phone: cleanPhone(body.phone),
    email: cleanEmail(body.email),
  };
  const method = PAYMENT_METHODS.includes(body.method) && body.method !== 'paystack' ? body.method : null;
  if (!method) throw new PosLicenceError('Choose how they paid: cash, MoMo, bank or free.');
  const years = Math.min(5, Math.max(1, parseInt(body.years, 10) || 1));
  let until = null;
  if (body.until) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(body.until)) || Number.isNaN(Date.parse(body.until))) {
      throw new PosLicenceError('Write the end date as YYYY-MM-DD.');
    }
    if (body.until < today(now)) throw new PosLicenceError('The end date has already passed.');
    if (body.until > addYears(today(now), 10)) throw new PosLicenceError('The end date is too far ahead.');
    until = String(body.until);
  }
  const typedAmount = body.amountGhs === '' || body.amountGhs == null ? null : Number(body.amountGhs);
  const amountGhs = method === 'free' ? 0 : (typedAmount ?? priceGhs() * years);
  if (!Number.isFinite(amountGhs) || amountGhs < 0 || amountGhs > 1000000) throw new PosLicenceError('Enter the amount paid in GH₵.');
  const note = cleanText(body.note, 500);
  requireKey();

  const { licence, codeRow } = await sequelize.transaction(async (transaction) => {
    const row = await lockLicence(machineCode, details, transaction);
    await row.update(mergeDetails(details), { transaction });
    const date = until || nextUntil(row.licensedUntil, years, now);
    const payment = await PosLicencePayment.create({
      reference: `ABSPOS_ADMIN_${machineCode}_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
      licenceId: row.id,
      machineCode,
      ...details,
      years,
      amountPesewas: Math.round(amountGhs * 100),
      method,
      status: 'paid',
      paidAt: now,
      recordedBy: adminUser?.id || null,
      note,
    }, { transaction });
    const created = await storeCode({ licence: row, kind: 'licence', date, source: 'admin', paymentId: payment.id, issuedBy: adminUser?.id || null, note, transaction });
    await payment.update({ codeId: created.id }, { transaction });
    return { licence: row, codeRow: created, payment };
  });

  const sent = await sendCode({
    licence,
    codeRow,
    phone: body.sendSms ? licence.phone : null,
    email: body.sendEmail ? licence.email : null,
  });
  const extras = await licenceExtras([licence.id]);
  return { licence: serializeLicence(licence, extras[licence.id], now), code: serializeCode(codeRow, licence, adminUser), sent };
}

/** One-time code to reset the owner PIN or clear the date lock (works on that computer only). */
async function supportCode(body = {}, adminUser, now = new Date()) {
  const machineCode = cleanMachineCode(body.machineCode);
  const kind = ['owner_reset', 'clock_reset'].includes(body.kind) ? body.kind : null;
  if (!kind) throw new PosLicenceError('Choose the kind of code: owner PIN reset or date reset.');
  const note = cleanText(body.note, 500);
  requireKey();
  const { licence, codeRow } = await sequelize.transaction(async (transaction) => {
    const row = await lockLicence(machineCode, {}, transaction);
    const created = await storeCode({ licence: row, kind, date: today(now), source: 'admin', issuedBy: adminUser?.id || null, note, transaction });
    return { licence: row, codeRow: created };
  });
  return { code: serializeCode(codeRow, licence, adminUser) };
}

async function resend(id, channel) {
  const licence = await findLicence(id);
  const codeRow = await PosLicenceCode.findOne({ where: { licenceId: licence.id, kind: 'licence' }, order: [['createdAt', 'DESC']] });
  if (!codeRow) throw new PosLicenceError('This computer has no licence code yet.');
  if (channel === 'email') {
    if (!licence.email) throw new PosLicenceError('Add an email address first.');
    const sent = await sendCode({ licence, codeRow, email: licence.email });
    if (!sent.email) throw new PosLicenceError('The email could not be sent. Check the platform email settings.', 502);
    return { to: sent.email };
  }
  if (!licence.phone) throw new PosLicenceError('Add a phone number first.');
  const sent = await sendCode({ licence, codeRow, phone: licence.phone });
  if (!sent.sms) throw new PosLicenceError('The SMS could not be sent. Check the platform SMS settings.', 502);
  return { to: sent.sms };
}

async function updateDetails(id, body = {}, now = new Date()) {
  const licence = await findLicence(id);
  const next = {};
  if ('name' in body) next.name = cleanText(body.name, 120);
  if ('businessName' in body) next.businessName = cleanText(body.businessName, 160);
  if ('phone' in body) next.phone = cleanPhone(body.phone);
  if ('email' in body) next.email = cleanEmail(body.email);
  if ('notes' in body) next.notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 2000) || null : null;
  await licence.update(next);
  const extras = await licenceExtras([licence.id]);
  return serializeLicence(licence, extras[licence.id], now);
}

module.exports = {
  PosLicenceError,
  priceGhs,
  nextUntil,
  licenceStatus,
  licenceFile,
  maskPhone,
  maskEmail,
  publicInfo,
  installerFile,
  machineInfo,
  startCheckout,
  applyPaystackTransaction,
  checkoutResult,
  listLicences,
  listPayments,
  licenceDetail,
  issueByAdmin,
  supportCode,
  resend,
  updateDetails,
};
