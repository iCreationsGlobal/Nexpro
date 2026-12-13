const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(path.join(__dirname, '../../../routes/posLicenceRoutes.js'), 'utf8');
const adminRoutes = source.split('\n').filter((line) => /^adminRouter\.(get|post|put|patch|delete)\(/.test(line));

describe('ABS POS licence routes', () => {
  it('lets only platform admins with billing permissions into the control panel routes', () => {
    expect(source).toMatch(/adminRouter\.use\(protect\);\s*\nadminRouter\.use\(requirePlatformAdmin\);/);
    expect(adminRoutes.length).toBeGreaterThan(0);
    adminRoutes.forEach((line) => {
      const isRead = line.startsWith('adminRouter.get(');
      expect(line).toMatch(isRead ? /, canView, / : /, canManage, /);
    });
    expect(source).toMatch(/const canView = requirePlatformAdminPermission\('billing\.view'\)/);
    expect(source).toMatch(/const canManage = requirePlatformAdminPermission\('billing\.manage'\)/);
  });

  it('rate-limits the website checkout and lookups', () => {
    expect(source).toMatch(/publicRouter\.post\('\/checkout', posLicenceCheckoutLimiter,/);
    expect(source).toMatch(/publicRouter\.get\('\/checkout\/:reference', posLicenceLookupLimiter,/);
    expect(source).toMatch(/publicRouter\.get\('\/machine\/:machineCode', posLicenceLookupLimiter,/);
  });
});
