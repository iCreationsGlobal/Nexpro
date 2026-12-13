/**
 * Everything the screens can ask for. Who may ask is checked here, not on the screen:
 * - public: before anyone signs in (lock screen, setup, licence and support codes)
 * - staff: any signed-in cashier or owner (selling, customers)
 * - owner: products, expenses, reports, settings, staff and backups
 */
const { dialog, shell, webContents } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { getMetaJson } = require('./db');
const { findCode } = require('./licence');
const { UserError, localDate } = require('./services/common');
const staff = require('./services/staff');
const products = require('./services/products');
const customers = require('./services/customers');
const sales = require('./services/sales');
const expenses = require('./services/expenses');
const reports = require('./services/reports');
const settings = require('./services/settings');
const licence = require('./services/licence');
const sheets = require('./services/spreadsheets');
const backup = require('./backup');
const print = require('./print');

/**
 * @param {{
 *   db: import('node:sqlite').DatabaseSync,
 *   dbFile: string,
 *   backupsDir: string,
 *   machineCode: string,
 *   publicKeyHex: string,
 *   version: string,
 *   getWindow: () => import('electron').BrowserWindow | null,
 *   restartWithBackup: (file: string) => Promise<void>,
 *   log: (message: string, error?: unknown) => void,
 * }} context
 */
function createApi(context) {
  const { db, backupsDir, machineCode, publicKeyHex, version, getWindow, restartWithBackup, log } = context;
  let session = null;
  let pendingImport = null;

  const licenceStatus = () => licence.status(db, { machineCode, publicKeyHex });
  const notify = (notice) => {
    const win = getWindow();
    if (win && !win.isDestroyed()) win.webContents.send('abs:notice', notice);
  };
  const printer = () => settings.getSettings(db).printer;
  const business = () => settings.getSettings(db).business;

  const printSale = async (saleId) => {
    const sale = sales.getSale(db, saleId);
    const balanceAfter = sale.paymentMethod === 'pay_later' && sale.customerId ? customers.getCustomer(db, sale.customerId).balance : null;
    const { deviceName, paperWidth } = printer();
    await print.printHtml(print.receiptHtml({ sale, business: business(), paperWidth, balanceAfter }), { deviceName, paperWidth });
  };

  const saveDialog = async (defaultPath, filters) => {
    const result = await dialog.showSaveDialog(getWindow(), { defaultPath, filters });
    return result.canceled ? null : result.filePath;
  };
  const openDialog = async (filters) => {
    const result = await dialog.showOpenDialog(getWindow(), { properties: ['openFile'], filters });
    return result.canceled ? null : result.filePaths[0];
  };

  /** @type {Record<string, { access: 'public'|'staff'|'owner', run: (args: any) => any }>} */
  const methods = {
    'app.status': {
      access: 'public',
      run: () => {
        const setupDone = staff.isSetupDone(db);
        const biz = getMetaJson(db, 'business', null);
        return {
          version,
          setupDone,
          business: biz ? { name: biz.name, logo: biz.logo || null } : null,
          staff: setupDone ? staff.listStaff(db) : [],
          licence: licenceStatus(),
          session,
        };
      },
    },
    'setup.create': {
      access: 'public',
      run: (args) => {
        const result = staff.setupBusiness(db, args);
        session = result.owner;
        return result;
      },
    },
    'auth.signIn': {
      access: 'public',
      run: (args) => {
        session = staff.signIn(db, args);
        return session;
      },
    },
    'auth.signOut': { access: 'public', run: () => { session = null; return true; } },
    'auth.recover': {
      access: 'public',
      run: (args) => {
        const result = staff.recoverOwner(db, args);
        session = result.owner;
        return result;
      },
    },
    'support.useCode': {
      access: 'public',
      run: (args) => {
        const result = licence.useSupportCode(db, { machineCode, publicKeyHex, code: args?.code, newPin: args?.newPin });
        if (result.owner) session = result.owner;
        return result;
      },
    },
    'licence.activate': { access: 'public', run: (args) => licence.activate(db, { machineCode, publicKeyHex, code: args?.code }) },
    // The licence file from the website or ABS (by USB stick, say): returns the code in it.
    'licence.openFile': {
      access: 'public',
      run: async () => {
        const file = await openDialog([{ name: 'ABS POS licence', extensions: ['txt', 'abslicence'] }]);
        if (!file) return null;
        if (fs.statSync(file).size > 64 * 1024) throw new UserError('That is not an ABS POS licence file.');
        const code = findCode(fs.readFileSync(file, 'utf8'));
        if (!code) throw new UserError('There is no ABS POS code in that file.');
        return code;
      },
    },

    'products.list': { access: 'staff', run: () => products.listProducts(db) },
    'products.findByCode': { access: 'staff', run: (args) => products.findByCode(db, args?.code) },
    'products.save': { access: 'owner', run: (args) => products.saveProduct(db, session.id, args) },
    'products.addStock': { access: 'owner', run: (args) => products.addStock(db, session.id, args) },
    'products.remove': { access: 'owner', run: (args) => products.removeProduct(db, args?.id) },
    'products.setImage': { access: 'owner', run: (args) => products.setImage(db, args?.id, args?.image || null) },
    'products.lowStock': { access: 'staff', run: () => products.lowStock(db, 50) },
    'products.template': {
      access: 'owner',
      run: async () => {
        const file = await saveDialog('ABS POS products template.xlsx', [{ name: 'Excel', extensions: ['xlsx'] }]);
        if (!file) return null;
        await sheets.writeProductTemplate(file);
        shell.showItemInFolder(file);
        return file;
      },
    },
    'products.export': {
      access: 'owner',
      run: async () => {
        const file = await saveDialog(`ABS POS products ${localDate()}.xlsx`, [{ name: 'Excel', extensions: ['xlsx'] }]);
        if (!file) return null;
        await sheets.writeProducts(db, file);
        shell.showItemInFolder(file);
        return file;
      },
    },
    'products.importPick': {
      access: 'owner',
      run: async () => {
        const file = await openDialog([{ name: 'Excel or CSV', extensions: ['xlsx', 'csv'] }]);
        if (!file) return null;
        const plan = sheets.planImport(db, await sheets.readProductSheet(file));
        pendingImport = plan;
        return { fileName: path.basename(file), adds: plan.adds, updates: plan.updates, errors: plan.errors.slice(0, 50), errorCount: plan.errors.length };
      },
    },
    'products.importApply': {
      access: 'owner',
      run: () => {
        if (!pendingImport) throw new UserError('Pick the file again.');
        const result = sheets.applyImport(db, session.id, pendingImport);
        pendingImport = null;
        return result;
      },
    },

    'customers.list': { access: 'staff', run: (args) => customers.listCustomers(db, args || {}) },
    'customers.get': { access: 'staff', run: (args) => customers.getCustomer(db, args?.id) },
    'customers.save': { access: 'staff', run: (args) => customers.saveCustomer(db, args) },
    'customers.recordPayment': { access: 'staff', run: (args) => customers.recordPayment(db, session.id, args) },
    'customers.remove': { access: 'owner', run: (args) => customers.removeCustomer(db, args?.id) },

    'sales.create': {
      access: 'staff',
      run: (args) => {
        const status = licenceStatus();
        if (status.clockProblem) throw new UserError("This computer's date looks wrong. Fix it before selling.");
        if (!status.canSell) throw new UserError('Your ABS POS licence has ended. Renew it to keep selling.');
        const sale = sales.createSale(db, session.id, args);
        const { autoPrint, openDrawer, deviceName } = printer();
        if (openDrawer && sale.paymentMethod === 'cash') {
          print.openCashDrawer(deviceName).catch((error) => notify({ type: 'error', message: error.message }));
        }
        if (autoPrint) {
          printSale(sale.id).catch((error) => {
            log('Receipt print failed', error);
            notify({ type: 'error', message: `The receipt did not print: ${error.message}` });
          });
        }
        return sale;
      },
    },
    'sales.list': {
      access: 'staff',
      // Cashiers only see their own sales.
      run: (args) => sales.listSales(db, { ...args, staffId: session.role === 'owner' ? null : session.id }),
    },
    'sales.get': {
      access: 'staff',
      run: (args) => {
        const sale = sales.getSale(db, args?.id);
        if (session.role !== 'owner' && sale.staffId !== session.id) throw new UserError('That sale could not be found.');
        return sale;
      },
    },
    'sales.print': {
      access: 'staff',
      run: async (args) => {
        const sale = sales.getSale(db, args?.id);
        if (session.role !== 'owner' && sale.staffId !== session.id) throw new UserError('That sale could not be found.');
        await printSale(sale.id);
        return true;
      },
    },
    'sales.void': { access: 'owner', run: (args) => sales.voidSale(db, session.id, args) },

    'expenses.list': { access: 'owner', run: (args) => expenses.listExpenses(db, args) },
    'expenses.save': { access: 'owner', run: (args) => expenses.saveExpense(db, session.id, args) },
    'expenses.remove': { access: 'owner', run: (args) => expenses.removeExpense(db, args?.id) },

    'reports.dashboard': { access: 'owner', run: (args) => reports.dashboard(db, args) },
    'reports.summary': { access: 'owner', run: (args) => reports.summary(db, args) },
    'reports.printDay': {
      access: 'owner',
      run: async (args) => {
        const report = reports.summary(db, args);
        const { deviceName, paperWidth } = printer();
        await print.printHtml(print.endOfDayHtml({ report, business: business(), paperWidth, printedBy: session.name }), { deviceName, paperWidth });
        try {
          backup.autoBackup(db, backupsDir, 'end-of-day');
        } catch (error) {
          log('End of day backup failed', error);
        }
        return true;
      },
    },
    'reports.export': {
      access: 'owner',
      run: async (args) => {
        const report = reports.summary(db, args);
        const file = await saveDialog(`ABS POS report ${args.fromDate} to ${args.toDate}.xlsx`, [{ name: 'Excel', extensions: ['xlsx'] }]);
        if (!file) return null;
        const list = sales.listSales(db, args).sales.map((s) => sales.getSale(db, s.id));
        await sheets.writeReport(file, {
          report,
          sales: list.reverse(),
          expenses: expenses.listExpenses(db, args).expenses,
          products: products.listProducts(db),
          businessName: business().name,
        });
        shell.showItemInFolder(file);
        return file;
      },
    },

    'settings.get': { access: 'staff', run: () => settings.getSettings(db) },
    'settings.saveBusiness': { access: 'owner', run: (args) => settings.saveBusiness(db, args) },
    'settings.savePrinter': { access: 'owner', run: (args) => settings.savePrinter(db, args) },
    'settings.printers': {
      access: 'owner',
      run: async () => {
        const win = getWindow() || webContents.getAllWebContents()[0];
        const list = await win.webContents.getPrintersAsync();
        return list.map((p) => ({ name: p.name, displayName: p.displayName || p.name, isDefault: Boolean(p.isDefault) }));
      },
    },
    'settings.testPrint': {
      access: 'owner',
      run: async () => {
        const { deviceName, paperWidth } = printer();
        const sample = {
          number: 0,
          createdAt: new Date().toISOString(),
          staffName: session.name,
          customerName: '',
          items: [
            { name: 'Test item', quantity: 2, unitPrice: 5, lineTotal: 10 },
            { name: 'Another item', quantity: 1, unitPrice: 2.5, lineTotal: 2.5 },
          ],
          total: 12.5,
          paymentMethod: 'cash',
          cashGiven: 20,
          change: 7.5,
          voided: false,
        };
        await print.printHtml(print.receiptHtml({ sale: sample, business: business(), paperWidth }), { deviceName, paperWidth });
        return true;
      },
    },
    'drawer.open': { access: 'owner', run: () => print.openCashDrawer(printer().deviceName).then(() => true) },

    'staff.list': { access: 'owner', run: () => staff.listStaff(db) },
    'staff.save': { access: 'owner', run: (args) => staff.saveStaff(db, args) },
    'staff.remove': { access: 'owner', run: (args) => staff.removeStaff(db, args?.id, session.id) },
    'recovery.new': { access: 'owner', run: () => ({ recoveryCode: staff.rotateRecoveryCode(db) }) },
    'recovery.print': {
      access: 'owner',
      run: async (args) => {
        const { deviceName, paperWidth } = printer();
        await print.printHtml(print.recoveryHtml({ business: business(), recoveryCode: String(args?.recoveryCode || ''), paperWidth }), { deviceName, paperWidth });
        return true;
      },
    },

    'backup.list': { access: 'owner', run: () => backup.listBackups(backupsDir).map(({ name, size, modifiedAt }) => ({ name, size, modifiedAt })) },
    'backup.save': {
      access: 'owner',
      run: async () => {
        const file = await saveDialog(backup.defaultFileName(), [{ name: 'ABS POS backup', extensions: ['absbackup'] }]);
        if (!file) return null;
        backup.backupTo(db, file);
        return file;
      },
    },
    'backup.openFolder': { access: 'owner', run: () => shell.openPath(backupsDir).then(() => true) },
    'backup.restore': {
      access: 'owner',
      run: async (args) => {
        const file = args?.name
          ? path.join(backupsDir, path.basename(String(args.name)))
          : await openDialog([{ name: 'ABS POS backup', extensions: ['absbackup'] }]);
        if (!file) return null;
        try {
          backup.checkBackupFile(file);
        } catch (error) {
          throw new UserError(error.message);
        }
        await restartWithBackup(file);
        return true;
      },
    },
  };

  /** Runs one request from the screen. Never throws: returns { ok, data } or { ok: false, error }. */
  async function handle(method, args) {
    const entry = Object.prototype.hasOwnProperty.call(methods, method) ? methods[method] : null;
    if (!entry) return { ok: false, error: 'Unknown request.' };
    if (entry.access !== 'public' && !session) return { ok: false, error: 'Sign in again.', code: 'signed_out' };
    if (entry.access === 'owner' && session.role !== 'owner') return { ok: false, error: 'Only the owner can do this.' };
    try {
      return { ok: true, data: await entry.run(args) };
    } catch (error) {
      if (error?.userFacing) return { ok: false, error: error.message, details: error.details };
      log(`Request ${method} failed`, error);
      return { ok: false, error: error?.message ? `Something went wrong: ${error.message}` : 'Something went wrong.' };
    }
  }

  return { handle, methods };
}

module.exports = { createApi };
