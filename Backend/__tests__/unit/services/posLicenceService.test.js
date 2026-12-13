/**
 * ABS POS licence sales: a paid checkout makes one code however often Paystack and the buyer's
 * browser report it, renewals extend the end date, and a short payment makes no code.
 */
const crypto = require('crypto');
const path = require('path');

const testKey = (() => {
  const { privateKey } = crypto.generateKeyPairSync('ed25519');
  return Buffer.from(privateKey.export({ format: 'jwk' }).d, 'base64url').toString('hex');
})();

jest.mock('../../../config/database', () => ({
  sequelize: {
    transaction: jest.fn(async (fn) => fn({ LOCK: { UPDATE: 'UPDATE' } })),
    fn: jest.fn(),
    col: jest.fn(),
  },
}));

jest.mock('../../../models', () => ({
  PosLicence: { findOrCreate: jest.fn(), findByPk: jest.fn(), findOne: jest.fn() },
  PosLicenceCode: { create: jest.fn(), findByPk: jest.fn(), findAll: jest.fn(async () => []) },
  PosLicencePayment: { create: jest.fn(), findOne: jest.fn(), findAll: jest.fn(async () => []) },
  User: {},
}));

jest.mock('../../../services/smsService', () => ({ sendPlatformMessage: jest.fn(async () => ({ success: true })) }));
jest.mock('../../../services/emailService', () => ({ sendPlatformMessage: jest.fn(async () => ({ success: true })) }));
jest.mock('../../../services/paystackService', () => ({
  secretKey: 'sk_test_x',
  initializeTransaction: jest.fn(async () => ({ status: true, data: { authorization_url: 'https://checkout.paystack.com/abc' } })),
  verifyTransaction: jest.fn(),
}));

const codes = require('../../../services/posLicenceCodes');
const { PosLicence, PosLicenceCode, PosLicencePayment } = require('../../../models');
const smsService = require('../../../services/smsService');
const service = require('../../../services/posLicenceService');
const app = require(path.join(__dirname, '../../../../pos-desktop/electron/licence.js'));

const MACHINE = '7K3D9QWX';
const publicKeyHex = codes.publicKeyHexFor(testKey);

/** A Sequelize-like row: fields plus update(). */
const row = (fields) => {
  const r = { ...fields };
  r.update = jest.fn(async (changes) => Object.assign(r, changes));
  return r;
};

describe('ABS POS licence dates and wording', () => {
  const now = new Date('2026-12-08T10:00:00Z');

  it('adds a year from today, or from a licence that is still running', () => {
    expect(service.nextUntil(null, 1, now)).toBe('2027-12-08');
    expect(service.nextUntil('2026-11-01', 1, now)).toBe('2027-12-08');
    expect(service.nextUntil('2027-03-01', 1, now)).toBe('2028-03-01');
    expect(service.nextUntil('2027-03-01', 2, now)).toBe('2029-03-01');
    expect(service.nextUntil('2028-02-29', 1, now)).toBe('2029-02-28');
  });

  it('says where a licence stands', () => {
    expect(service.licenceStatus(null, now)).toBe('none');
    expect(service.licenceStatus('2026-12-07', now)).toBe('expired');
    expect(service.licenceStatus('2026-12-20', now)).toBe('expiring');
    expect(service.licenceStatus('2027-06-01', now)).toBe('active');
  });

  it('masks where a code was sent', () => {
    expect(service.maskPhone('055 515 5972')).toBe('055•••972');
    expect(service.maskPhone('+233555155972')).toBe('055•••972');
    expect(service.maskEmail('ama@gmail.com')).toBe('a•••@gmail.com');
  });

  it('writes a licence file the app can open', () => {
    const code = codes.makeCode({ privateKeyHex: testKey, machineCode: MACHINE, kind: 1, date: '2027-12-08' });
    const file = service.licenceFile({ machineCode: MACHINE, kind: 'licence', date: '2027-12-08', code, businessName: 'Ama Provisions' });
    expect(file.name).toBe('ABS-POS-licence-7K3D-9QWX.txt');
    expect(file.text).toContain('Works until: 8 December 2027');
    expect(app.findCode(file.text)).toBe(code);
  });
});

describe('paying for ABS POS on the website', () => {
  let payment;
  let licence;

  beforeEach(() => {
    jest.clearAllMocks();
    process.env.POS_LICENCE_PRIVATE_KEY = testKey;
    jest.spyOn(codes, 'privateKeyFromEnv').mockReturnValue(testKey);
    payment = row({
      id: 'pay-1', reference: 'ABSPOS_7K3D9QWX_1', machineCode: MACHINE, name: 'Ama', businessName: 'Ama Provisions',
      phone: '0555155972', email: null, years: 1, amountPesewas: 100000, status: 'pending', licenceId: null, codeId: null,
    });
    licence = row({ id: 'lic-1', machineCode: MACHINE, licensedUntil: '2027-03-01', businessName: null });
    PosLicencePayment.findOne.mockImplementation(async () => payment);
    PosLicence.findOrCreate.mockResolvedValue([licence, false]);
    PosLicence.findByPk.mockResolvedValue(licence);
    PosLicenceCode.create.mockImplementation(async (fields) => row({ id: 'code-1', createdAt: new Date(), ...fields }));
  });

  afterEach(() => {
    codes.privateKeyFromEnv.mockRestore();
    delete process.env.POS_LICENCE_PRIVATE_KEY;
  });

  const paid = (amount = 100000) => ({ reference: payment.reference, status: 'success', amount, currency: 'GHS', paid_at: '2026-12-08T10:00:00Z' });

  it('extends the licence by a year, makes a code for that computer and texts it', async () => {
    const result = await service.applyPaystackTransaction(paid(), 'verify');

    expect(result.alreadyRecorded).toBe(false);
    expect(licence.licensedUntil).toBe('2028-03-01');
    const made = PosLicenceCode.create.mock.calls[0][0];
    expect(made).toMatchObject({ kind: 'licence', date: '2028-03-01', source: 'paystack', paymentId: 'pay-1' });
    expect(app.readCode({ publicKeyHex, machineCode: '7K3D-9QWX', code: made.code })).toMatchObject({ kind: 1, date: '2028-03-01' });
    expect(payment).toMatchObject({ status: 'paid', licenceId: 'lic-1', codeId: 'code-1' });
    expect(smsService.sendPlatformMessage).toHaveBeenCalledWith('0555155972', expect.stringContaining(made.code), expect.any(Object));
    expect(payment.sentTo).toEqual({ sms: '055•••972', email: null });
  });

  it('makes the code once when the webhook and the browser both report the payment', async () => {
    await service.applyPaystackTransaction(paid(), 'webhook');
    PosLicenceCode.findByPk.mockResolvedValue(row({ id: 'code-1' }));
    const again = await service.applyPaystackTransaction(paid(), 'verify');

    expect(again.alreadyRecorded).toBe(true);
    expect(PosLicenceCode.create).toHaveBeenCalledTimes(1);
    expect(smsService.sendPlatformMessage).toHaveBeenCalledTimes(1);
  });

  it('makes no code when less than the price was paid', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const result = await service.applyPaystackTransaction(paid(5000), 'webhook');
    console.error.mockRestore();

    expect(result.codeRow).toBeNull();
    expect(payment.status).toBe('failed');
    expect(PosLicenceCode.create).not.toHaveBeenCalled();
  });

  it('keeps waiting while Paystack has not been paid yet', async () => {
    const result = await service.applyPaystackTransaction({ ...paid(), status: 'abandoned' }, 'verify');
    expect(result.codeRow).toBeNull();
    expect(payment.status).toBe('pending');
  });

  it('will not take money when this server cannot make codes', async () => {
    codes.privateKeyFromEnv.mockReturnValue(null);
    await expect(service.startCheckout({ machineCode: '7K3D-9QWX', name: 'Ama', phone: '0555155972' }))
      .rejects.toMatchObject({ status: 503 });
    expect(PosLicencePayment.create).not.toHaveBeenCalled();
  });

  it('checks what the buyer typed before opening Paystack', async () => {
    await expect(service.startCheckout({ machineCode: '7K3D', name: 'Ama', phone: '0555155972' }))
      .rejects.toThrow(/8 letters and numbers/);
    await expect(service.startCheckout({ machineCode: '7K3D-9QWX', name: '', phone: '0555155972' }))
      .rejects.toThrow(/name/);
    await expect(service.startCheckout({ machineCode: '7K3D-9QWX', name: 'Ama', phone: '' }))
      .rejects.toThrow(/phone/);
  });

  it('opens a Paystack checkout for one year at the price', async () => {
    PosLicence.findOne.mockResolvedValue({ licensedUntil: null });
    PosLicencePayment.create.mockImplementation(async (fields) => row({ id: 'pay-2', ...fields }));
    const paystack = require('../../../services/paystackService');

    const result = await service.startCheckout({ machineCode: '7k3d-9qwx', name: 'Ama', phone: '0555155972', paymentMethod: 'mobile_money' });

    expect(result.authorizationUrl).toBe('https://checkout.paystack.com/abc');
    expect(result.amountGhs).toBe(1000);
    const init = paystack.initializeTransaction.mock.calls[0][0];
    expect(init).toMatchObject({ amount: 100000, currency: 'GHS', channels: ['mobile_money'] });
    expect(init.metadata).toMatchObject({ type: 'abs_pos_licence', machineCode: MACHINE });
    expect(init.callback_url).toMatch(/\/pos\/licence$/);
  });
});

describe('issuing a licence in the control panel', () => {
  const admin = { id: 'admin-1', name: 'Esi' };
  let licence;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(codes, 'privateKeyFromEnv').mockReturnValue(testKey);
    licence = row({ id: 'lic-1', machineCode: MACHINE, licensedUntil: '2027-03-01', name: 'Ama', phone: '0555155972' });
    PosLicence.findOrCreate.mockResolvedValue([licence, false]);
    PosLicence.findByPk.mockResolvedValue(licence);
    PosLicencePayment.create.mockImplementation(async (fields) => row({ id: 'pay-9', ...fields }));
    PosLicenceCode.create.mockImplementation(async (fields) => row({ id: 'code-9', createdAt: new Date(), ...fields }));
  });

  afterEach(() => codes.privateKeyFromEnv.mockRestore());

  it('records the cash payment, extends the licence and returns the code to show', async () => {
    const result = await service.issueByAdmin(
      { machineCode: '7K3D-9QWX', name: 'Ama', method: 'cash', amountGhs: '', sendSms: true },
      admin,
      new Date('2026-12-08T10:00:00Z'),
    );

    expect(PosLicencePayment.create.mock.calls[0][0]).toMatchObject({ method: 'cash', amountPesewas: 100000, status: 'paid', recordedBy: 'admin-1' });
    expect(result.code).toMatchObject({ kind: 'licence', date: '2028-03-01', issuedBy: { id: 'admin-1', name: 'Esi' } });
    expect(result.code.codeRows).toHaveLength(4);
    expect(result.licence).toMatchObject({ machineCode: '7K3D-9QWX', licensedUntil: '2028-03-01', status: 'active' });
    expect(result.sent).toEqual({ sms: '055•••972', email: null });
  });

  it('records a free licence as GH₵ 0 and can set the end date', async () => {
    const result = await service.issueByAdmin(
      { machineCode: '7K3D9QWX', name: 'Ama', method: 'free', until: '2027-06-30' },
      admin,
      new Date('2026-12-08T10:00:00Z'),
    );
    expect(PosLicencePayment.create.mock.calls[0][0]).toMatchObject({ method: 'free', amountPesewas: 0 });
    expect(result.code.date).toBe('2027-06-30');
  });

  it('needs to know how they paid', async () => {
    await expect(service.issueByAdmin({ machineCode: '7K3D9QWX', name: 'Ama' }, admin)).rejects.toThrow(/how they paid/);
  });
});
