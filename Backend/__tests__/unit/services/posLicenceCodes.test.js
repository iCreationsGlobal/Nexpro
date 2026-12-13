/**
 * The API makes ABS POS codes; the Windows app (pos-desktop/electron/licence.js) checks them.
 * These tests keep the two in step.
 */
const crypto = require('crypto');
const path = require('path');
const codes = require('../../../services/posLicenceCodes');

const appDir = path.join(__dirname, '../../../../pos-desktop/electron');
const app = require(path.join(appDir, 'licence.js'));

const newKey = () => {
  const { privateKey } = crypto.generateKeyPairSync('ed25519');
  return Buffer.from(privateKey.export({ format: 'jwk' }).d, 'base64url').toString('hex');
};

describe('ABS POS codes', () => {
  const privateKeyHex = newKey();
  const publicKeyHex = codes.publicKeyHexFor(privateKeyHex);
  const machineCode = app.machineCodeFor('a-test-computer');

  afterEach(() => {
    delete process.env.POS_LICENCE_PRIVATE_KEY;
  });

  it('uses the same public key the app ships with', () => {
    expect(require(path.join(appDir, 'licence-public-key.js'))).toBe(codes.APP_PUBLIC_KEY_HEX);
  });

  it('makes codes the app accepts, for that machine only', () => {
    for (const kind of Object.values(codes.KIND_NAMES)) {
      const code = codes.makeCode({ privateKeyHex, machineCode, kind, date: '2027-12-08' });
      expect(code).toMatch(/^2[0-9A-Z]{3}(-[0-9A-Z]{4}){27}$/);
      const read = app.readCode({ publicKeyHex, machineCode, code });
      expect(read).toMatchObject({ kind, date: '2027-12-08' });
      expect(app.readCode({ publicKeyHex, machineCode: app.machineCodeFor('another'), code })).toBeNull();
      expect(codes.readCode({ publicKeyHex, machineCode, code })).toMatchObject({ kind, date: '2027-12-08' });
    }
  });

  it('reads codes the app tools make', () => {
    const code = app.makeCode({ privateKeyHex, machineCode, kind: app.KIND.LICENCE, date: '2028-01-31' });
    expect(codes.readCode({ publicKeyHex, machineCode, code })).toMatchObject({ kind: 1, date: '2028-01-31' });
  });

  it('shows a code as 4 rows of 7 groups', () => {
    const code = codes.makeCode({ privateKeyHex, machineCode, kind: codes.KIND.LICENCE, date: '2027-12-08' });
    const rows = codes.codeRows(code);
    expect(rows).toHaveLength(4);
    rows.forEach((row) => expect(row.split('-')).toHaveLength(7));
    expect(rows.join('-')).toBe(code);
  });

  it('refuses a private key that does not match the app', () => {
    process.env.POS_LICENCE_PRIVATE_KEY = privateKeyHex;
    jest.spyOn(console, 'error').mockImplementation(() => {});
    expect(codes.privateKeyFromEnv()).toBeNull();
    process.env.POS_LICENCE_PRIVATE_KEY = 'not-a-key';
    expect(codes.privateKeyFromEnv()).toBeNull();
    console.error.mockRestore();
  });

  it('cleans machine codes the way the app does', () => {
    expect(codes.formatMachineCode('7k3d 9qwx')).toBe('7K3D-9QWX');
    expect(codes.formatMachineCode('7K3D-9QWO')).toBe('7K3D-9QW0');
    expect(codes.formatMachineCode('7K3D')).toBeNull();
  });
});
