const { Op, Sequelize } = require('sequelize');
const {
  Account,
  JournalEntry,
  JournalEntryLine,
  AccountBalance,
  User
} = require('../models');
const accountingService = require('../services/accountingService');
const recurringJournalService = require('../services/recurringJournalService');
const bookkeepingCheckService = require('../services/bookkeepingCheckService');
const ledgerReportService = require('../services/ledgerReportService');
const monthClosingService = require('../services/monthClosingService');
const auditTrailService = require('../services/auditTrailService');
const fixedAssetService = require('../services/fixedAssetService');
const budgetService = require('../services/budgetService');
const { getClosedThrough } = require('../utils/closedBooks');
const { applyTenantFilter, sanitizePayload } = require('../utils/tenantUtils');
const { getPagination } = require('../utils/paginationUtils');
const ACCOUNT_TYPES = ['asset', 'liability', 'equity', 'income', 'expense', 'cogs', 'other'];

const buildAccountWhere = (query) => {
  const where = {};

  if (query.search) {
    where[Op.or] = [
      { code: { [Op.iLike]: `%${query.search}%` } },
      { name: { [Op.iLike]: `%${query.search}%` } }
    ];
  }

  if (query.type && query.type !== 'all') {
    where.type = query.type;
  }

  if (query.category) {
    where.category = query.category;
  }

  if (query.isActive !== undefined) {
    where.isActive = query.isActive === 'true';
  }

  return where;
};

exports.getAccounts = async (req, res, next) => {
  try {
    const where = applyTenantFilter(req.tenantId, buildAccountWhere(req.query));
    const accounts = await Account.findAll({
      where,
      order: [['code', 'ASC']]
    });

    res.status(200).json({ success: true, data: accounts });
  } catch (error) {
    next(error);
  }
};

exports.createAccount = async (req, res, next) => {
  try {
    const payload = sanitizePayload(req.body || {});
    const { code, name, type, parentId } = payload;

    if (!code || !name || !type) {
      return res.status(400).json({ success: false, message: 'code, name and type are required' });
    }

    if (!ACCOUNT_TYPES.includes(type)) {
      return res.status(400).json({ success: false, message: 'Invalid account type' });
    }

    if (parentId) {
      const parent = await Account.findOne({
        where: applyTenantFilter(req.tenantId, { id: parentId })
      });

      if (!parent) {
        return res.status(400).json({ success: false, message: 'Parent account not found' });
      }
    }

    const account = await Account.create({
      ...payload,
      tenantId: req.tenantId
    });
    res.status(201).json({ success: true, data: account });
  } catch (error) {
    next(error);
  }
};

exports.updateAccount = async (req, res, next) => {
  try {
    const account = await Account.findOne({
      where: applyTenantFilter(req.tenantId, { id: req.params.id })
    });
    if (!account) {
      return res.status(404).json({ success: false, message: 'Account not found' });
    }

    const payload = sanitizePayload(req.body || {});

    if (payload.type && !ACCOUNT_TYPES.includes(payload.type)) {
      return res.status(400).json({ success: false, message: 'Invalid account type' });
    }

    if (payload.parentId) {
      const parent = await Account.findOne({
        where: applyTenantFilter(req.tenantId, { id: payload.parentId })
      });
      if (!parent) {
        return res.status(400).json({ success: false, message: 'Parent account not found' });
      }
    }

    // A different type would move past figures between reports, closed months included.
    if (payload.type && payload.type !== account.type) {
      const closedThrough = await getClosedThrough(req.tenantId);
      const usedInClosed = closedThrough && await JournalEntryLine.count({
        where: applyTenantFilter(req.tenantId, { accountId: account.id }),
        include: [{ model: JournalEntry, as: 'journalEntry', required: true, attributes: [], where: { status: 'posted', entryDate: { [Op.lte]: closedThrough } } }]
      });
      if (usedInClosed) {
        return res.status(400).json({
          success: false,
          message: 'This account is used in a closed month, so its type cannot be changed. Reopen the month first, or add a new account.'
        });
      }
    }

    await account.update(payload);
    res.status(200).json({ success: true, data: account });
  } catch (error) {
    next(error);
  }
};

/**
 * Delete an account. Fails if the account is used in any journal entry line.
 */
exports.deleteAccount = async (req, res, next) => {
  try {
    const account = await Account.findOne({
      where: applyTenantFilter(req.tenantId, { id: req.params.id })
    });
    if (!account) {
      return res.status(404).json({ success: false, message: 'Account not found' });
    }

    const usedInJournal = await JournalEntryLine.count({
      where: applyTenantFilter(req.tenantId, { accountId: req.params.id })
    });
    if (usedInJournal > 0) {
      return res.status(400).json({
        success: false,
        message: 'Cannot delete account because it is used in one or more journal entries. Deactivate the account instead if you want to hide it.'
      });
    }

    await account.destroy();
    res.status(200).json({ success: true, message: 'Account deleted' });
  } catch (error) {
    next(error);
  }
};

exports.getJournalEntry = async (req, res, next) => {
  try {
    const entry = await JournalEntry.findOne({
      where: applyTenantFilter(req.tenantId, { id: req.params.id }),
      include: [
        {
          model: JournalEntryLine,
          as: 'lines',
          where: applyTenantFilter(req.tenantId, {}),
          required: false,
          include: [
            {
              model: Account,
              as: 'account',
              attributes: ['id', 'code', 'name', 'type'],
              where: applyTenantFilter(req.tenantId, {}),
              required: false
            }
          ]
        },
        { model: User, as: 'creator', attributes: ['id', 'name'] },
        { model: User, as: 'approver', attributes: ['id', 'name'] }
      ]
    });

    if (!entry) {
      return res.status(404).json({ success: false, message: 'Journal entry not found' });
    }

    res.status(200).json({ success: true, data: entry });
  } catch (error) {
    next(error);
  }
};

exports.getJournalEntries = async (req, res, next) => {
  try {
    const { page, limit, offset } = getPagination(req, { defaultPageSize: 20 });

    const where = applyTenantFilter(req.tenantId, {});

    if (req.query.status && req.query.status !== 'all') {
      where.status = req.query.status;
    }

    if (req.query.startDate) {
      where.entryDate = { ...where.entryDate, [Op.gte]: req.query.startDate };
    }
    if (req.query.endDate) {
      where.entryDate = { ...where.entryDate, [Op.lte]: req.query.endDate };
    }

    const { count, rows } = await JournalEntry.findAndCountAll({
      where,
      limit,
      offset,
      order: [['entryDate', 'DESC'], ['createdAt', 'DESC']],
      include: [
        { model: User, as: 'creator', attributes: ['id', 'name'] },
        { model: User, as: 'approver', attributes: ['id', 'name'] },
        {
          model: JournalEntryLine,
          as: 'lines',
          where: applyTenantFilter(req.tenantId, {}),
          required: false,
          include: [
            {
              model: Account,
              as: 'account',
              attributes: ['id', 'code', 'name', 'type'],
              where: applyTenantFilter(req.tenantId, {}),
              required: false
            }
          ]
        }
      ]
    });

    res.status(200).json({
      success: true,
      count,
      pagination: {
        page,
        limit,
        totalPages: Math.ceil(count / limit)
      },
      data: rows
    });
  } catch (error) {
    next(error);
  }
};

exports.createJournalEntry = async (req, res, next) => {
  try {
    const payload = sanitizePayload(req.body || {});
    const lines = Array.isArray(payload.lines)
      ? payload.lines.map((line) => sanitizePayload(line))
      : [];

    const journal = await accountingService.createJournalEntry({
      tenantId: req.tenantId,
      reference: payload.reference,
      description: payload.description,
      entryDate: payload.entryDate,
      status: payload.status || 'draft',
      lines,
      source: payload.source,
      sourceId: payload.sourceId,
      metadata: payload.metadata,
      userId: req.user?.id || null,
      approvedBy: payload.approvedBy || null
    });

    res.status(201).json({ success: true, data: journal });
  } catch (error) {
    if (error.message && error.message.includes('Debits must equal credits')) {
      return res.status(400).json({ success: false, message: error.message });
    }
    if (error.message && error.message.includes('At least two lines')) {
      return res.status(400).json({ success: false, message: error.message });
    }
    if (error.message && error.message.includes('tenant')) {
      return res.status(400).json({ success: false, message: error.message });
    }
    next(error);
  }
};

exports.postJournalEntry = async (req, res, next) => {
  try {
    const journal = await accountingService.postJournalEntry(
      req.tenantId,
      req.params.id,
      req.user?.id || null
    );
    res.status(200).json({ success: true, data: journal });
  } catch (error) {
    if (error.message && error.message.includes('not found')) {
      return res.status(404).json({ success: false, message: error.message });
    }
    if (error.message && error.message.includes('already posted')) {
      return res.status(400).json({ success: false, message: error.message });
    }
    next(error);
  }
};

/**
 * Delete a journal entry. Allowed only when status is 'draft'.
 */
exports.deleteJournalEntry = async (req, res, next) => {
  try {
    const entry = await JournalEntry.findOne({
      where: applyTenantFilter(req.tenantId, { id: req.params.id })
    });
    if (!entry) {
      return res.status(404).json({ success: false, message: 'Journal entry not found' });
    }
    const status = entry.status || 'draft';
    if (status !== 'draft') {
      return res.status(400).json({
        success: false,
        message: 'Only draft journal entries can be deleted. Posted entries cannot be removed.'
      });
    }

    await JournalEntryLine.destroy({
      where: applyTenantFilter(req.tenantId, { journalEntryId: req.params.id })
    });
    await entry.destroy();
    res.status(200).json({ success: true, message: 'Journal entry deleted' });
  } catch (error) {
    next(error);
  }
};

exports.getTrialBalance = async (req, res, next) => {
  try {
    const fiscalYear = parseInt(req.query.year, 10) || new Date().getFullYear();
    const period = req.query.period ? parseInt(req.query.period, 10) : null;

    const where = applyTenantFilter(req.tenantId, { fiscalYear });
    if (period) {
      where.period = period;
    }

    const balances = await AccountBalance.findAll({
      where,
      include: [
        {
          model: Account,
          as: 'account',
          where: applyTenantFilter(req.tenantId, {}),
          required: false
        }
      ]
    });

    const summary = balances.reduce(
      (acc, item) => {
        acc.debit += parseFloat(item.debit || 0);
        acc.credit += parseFloat(item.credit || 0);
        return acc;
      },
      { debit: 0, credit: 0 }
    );

    res.status(200).json({
      success: true,
      data: balances,
      summary
    });
  } catch (error) {
    next(error);
  }
};

exports.getAccountSummary = async (req, res, next) => {
  try {
    const totals = await Account.findAll({
      attributes: ['type', [Sequelize.fn('COUNT', Sequelize.col('id')), 'count']],
      group: ['type'],
      where: applyTenantFilter(req.tenantId, {})
    });

    res.status(200).json({ success: true, data: totals });
  } catch (error) {
    next(error);
  }
};

exports.getRecurringJournals = async (req, res, next) => {
  try {
    const data = await recurringJournalService.listRecurringJournals(req.tenantId);
    res.status(200).json({ success: true, data });
  } catch (error) {
    next(error);
  }
};

exports.createRecurringJournal = async (req, res, next) => {
  try {
    const payload = sanitizePayload(req.body || {});
    const data = await recurringJournalService.createRecurringJournal({
      tenantId: req.tenantId,
      userId: req.user?.id || null,
      ...payload
    });
    res.status(201).json({ success: true, data });
  } catch (error) {
    if (error.message?.includes('required') || error.message?.includes('Invalid') || error.message?.includes('greater than')) {
      return res.status(400).json({ success: false, message: error.message });
    }
    next(error);
  }
};

exports.updateRecurringJournal = async (req, res, next) => {
  try {
    const payload = sanitizePayload(req.body || {});
    const data = await recurringJournalService.updateRecurringJournal(req.tenantId, req.params.id, payload);
    res.status(200).json({ success: true, data });
  } catch (error) {
    if (error.message?.includes('not found')) {
      return res.status(404).json({ success: false, message: error.message });
    }
    if (error.message?.includes('Invalid') || error.message?.includes('greater than') || error.message?.includes('before')) {
      return res.status(400).json({ success: false, message: error.message });
    }
    next(error);
  }
};

exports.deleteRecurringJournal = async (req, res, next) => {
  try {
    await recurringJournalService.deleteRecurringJournal(req.tenantId, req.params.id);
    res.status(200).json({ success: true, message: 'Recurring journal deleted' });
  } catch (error) {
    if (error.message?.includes('not found')) {
      return res.status(404).json({ success: false, message: error.message });
    }
    next(error);
  }
};

exports.runRecurringJournalNow = async (req, res, next) => {
  try {
    const data = await recurringJournalService.runSingleScheduleNow(req.tenantId, req.params.id, req.user?.id || null);
    res.status(200).json({ success: true, data });
  } catch (error) {
    if (error.message?.includes('not found')) {
      return res.status(404).json({ success: false, message: error.message });
    }
    if (error.message?.includes('active')) {
      return res.status(400).json({ success: false, message: error.message });
    }
    next(error);
  }
};

exports.runDueRecurringJournals = async (req, res, next) => {
  try {
    const runDate = req.body?.runDate || null;
    const data = await recurringJournalService.runDueSchedules({
      tenantId: req.tenantId,
      userId: req.user?.id || null,
      runDate
    });
    res.status(200).json({ success: true, data });
  } catch (error) {
    next(error);
  }
};

exports.getRecurringJournalRuns = async (req, res, next) => {
  try {
    const data = await recurringJournalService.getRecurringRuns(req.tenantId, req.query.recurringJournalId || null);
    res.status(200).json({ success: true, data });
  } catch (error) {
    next(error);
  }
};

/** Whether the books are complete and agree with the rest of the app. */
exports.getBooksCheck = async (req, res, next) => {
  try {
    res.status(200).json({ success: true, data: await bookkeepingCheckService.getBooksCheck(req.tenantId) });
  } catch (error) {
    next(error);
  }
};

/** Post everything missing from the books now. */
exports.postMissingEntries = async (req, res, next) => {
  try {
    const data = await bookkeepingCheckService.postMissing(req.tenantId, { userId: req.user?.id || null });
    res.status(200).json({ success: true, data });
  } catch (error) {
    next(error);
  }
};

exports.getOpeningBalances = async (req, res, next) => {
  try {
    res.status(200).json({ success: true, data: await bookkeepingCheckService.getOpeningBalances(req.tenantId) });
  } catch (error) {
    next(error);
  }
};

exports.saveOpeningBalances = async (req, res, next) => {
  try {
    const data = await bookkeepingCheckService.saveOpeningBalances(req.tenantId, req.body || {}, { userId: req.user?.id || null });
    res.status(200).json({ success: true, data });
  } catch (error) {
    if (error.statusCode === 400) return res.status(400).json({ success: false, message: error.message });
    next(error);
  }
};

/** What correcting older entries would change. Read only. */
exports.previewPastCorrections = async (req, res, next) => {
  try {
    res.status(200).json({ success: true, data: await bookkeepingCheckService.previewPastCorrections(req.tenantId) });
  } catch (error) {
    next(error);
  }
};

const sendReport = (load) => async (req, res, next) => {
  try {
    res.status(200).json({ success: true, data: await load(req) });
  } catch (error) {
    if (error.statusCode) return res.status(error.statusCode).json({ success: false, message: error.message });
    next(error);
  }
};

// @route GET /api/accounting/audit?type&action&userId&startDate&endDate&search&page&limit
exports.getAuditTrail = sendReport((req) => auditTrailService.getEvents(req.tenantId, req.query));

// @route GET /api/accounting/closing?month=2026-11
exports.getMonthClosing = sendReport((req) => monthClosingService.getClosing(req.tenantId, req.query));

// @route POST /api/accounting/closing { month }
exports.closeMonth = sendReport((req) => monthClosingService.closeMonth(req.tenantId, req.body || {}, { userId: req.user?.id || null }));

// @route POST /api/accounting/closing/reopen { month: 'YYYY-MM' | null, reason }
exports.reopenMonth = sendReport((req) => monthClosingService.reopenMonth(req.tenantId, req.body || {}, { userId: req.user?.id || null }));

const byUser = (req) => ({ userId: req.user?.id || null });

// @route /api/accounting/assets
exports.getFixedAssets = sendReport((req) => fixedAssetService.listAssets(req.tenantId));
exports.getFixedAssetOptions = sendReport((req) => fixedAssetService.getOptions(req.tenantId));
exports.getFixedAsset = sendReport((req) => fixedAssetService.getAsset(req.tenantId, req.params.id));
exports.addFixedAsset = sendReport((req) => fixedAssetService.addAsset(req.tenantId, req.body || {}, byUser(req)));
exports.updateFixedAsset = sendReport((req) => fixedAssetService.updateAsset(req.tenantId, req.params.id, req.body || {}));
exports.deleteFixedAsset = sendReport((req) => fixedAssetService.deleteAsset(req.tenantId, req.params.id, byUser(req)));
// @route POST /api/accounting/assets/:id/dispose { type: 'sold' | 'scrapped', date, proceeds, accountId }
exports.disposeFixedAsset = sendReport((req) => fixedAssetService.disposeAsset(req.tenantId, req.params.id, req.body || {}, byUser(req)));
exports.undoFixedAssetDisposal = sendReport((req) => fixedAssetService.undoDisposal(req.tenantId, req.params.id, byUser(req)));

// @route GET /api/accounting/budget?year=2026, PUT { year, lines: [{ accountId, amounts: [12] }] }
exports.getBudget = sendReport((req) => budgetService.getBudget(req.tenantId, req.query));
exports.saveBudget = sendReport((req) => budgetService.saveBudget(req.tenantId, req.body || {}));

// @route GET /api/accounting/reports/:report?startDate&endDate&compare
exports.getLedgerReport = sendReport((req) => ledgerReportService.getReport(req.tenantId, req.params.report, req.query));

// @route GET /api/accounting/reports/transactions?accountId|cashGroup&startDate&endDate&page&limit
exports.getLedgerTransactions = sendReport((req) => ledgerReportService.getTransactions(req.tenantId, req.query));
