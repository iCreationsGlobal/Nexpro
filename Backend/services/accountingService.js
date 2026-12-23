const { Op } = require('sequelize');
const dayjs = require('dayjs');
const {
  JournalEntry,
  JournalEntryLine,
  Account,
  AccountBalance,
  User
} = require('../models');
const { applyTenantFilter } = require('../utils/tenantUtils');
const { getClosedThrough, isClosed, postingDate, closedError } = require('../utils/closedBooks');

const sumLines = (lines = []) =>
  lines.reduce(
    (acc, line) => {
      acc.debit += parseFloat(line.debit || 0);
      acc.credit += parseFloat(line.credit || 0);
      return acc;
    },
    { debit: 0, credit: 0 }
  );

/**
 * Find or create a period balance row. Uniqueness is (tenantId, accountId, fiscalYear, period).
 * On concurrent insert races, catch UniqueConstraintError and re-find.
 * @param {string} tenantId
 * @param {string} accountId
 * @param {number} fiscalYear
 * @param {number} period
 * @param {import('sequelize').Transaction} transaction
 * @returns {Promise<import('sequelize').Model>}
 */
const findOrCreatePeriodBalance = async (tenantId, accountId, fiscalYear, period, transaction) => {
  const where = applyTenantFilter(tenantId, { accountId, fiscalYear, period });
  try {
    const [balance] = await AccountBalance.findOrCreate({
      where,
      defaults: {
        tenantId,
        accountId,
        fiscalYear,
        period,
        debit: 0,
        credit: 0,
        balance: 0
      },
      transaction
    });
    return balance;
  } catch (error) {
    const isUnique =
      error?.name === 'SequelizeUniqueConstraintError' ||
      error?.original?.code === '23505' ||
      error?.parent?.code === '23505';
    if (!isUnique) throw error;

    const balance = await AccountBalance.findOne({
      where,
      transaction,
      lock: transaction?.LOCK?.UPDATE
    });
    if (!balance) throw error;
    return balance;
  }
};

const updateAccountBalances = async (tenantId, journalEntryId, transaction) => {
  const lines = await JournalEntryLine.findAll({
    where: applyTenantFilter(tenantId, { journalEntryId }),
    include: [
      {
        model: JournalEntry,
        as: 'journalEntry',
        attributes: ['entryDate'],
        where: applyTenantFilter(tenantId, {})
      }
    ],
    transaction
  });

  for (const line of lines) {
    const entryDate = line.journalEntry.entryDate ? new Date(line.journalEntry.entryDate) : new Date();
    const fiscalYear = entryDate.getFullYear();
    const period = entryDate.getMonth() + 1;

    const balance = await findOrCreatePeriodBalance(
      tenantId,
      line.accountId,
      fiscalYear,
      period,
      transaction
    );

    // Added in the database, so two entries posted at the same moment can't overwrite each other.
    const debit = parseFloat(line.debit || 0);
    const credit = parseFloat(line.credit || 0);
    await balance.increment({ debit, credit, balance: debit - credit }, { transaction });
  }
};

/**
 * Reverse posted account balances for a journal (subtract its lines), then destroy lines + entry.
 * @param {string} tenantId
 * @param {object} journal - JournalEntry instance with entryDate
 * @param {import('sequelize').Transaction} transaction
 */
const reverseAccountBalancesForJournal = async (tenantId, journal, transaction) => {
  const lines = await JournalEntryLine.findAll({
    where: applyTenantFilter(tenantId, { journalEntryId: journal.id }),
    transaction,
  });
  const entryDate = journal.entryDate ? new Date(journal.entryDate) : new Date();
  const fiscalYear = entryDate.getFullYear();
  const period = entryDate.getMonth() + 1;

  for (const line of lines) {
    const balance = await AccountBalance.findOne({
      where: applyTenantFilter(tenantId, {
        accountId: line.accountId,
        fiscalYear,
        period,
      }),
      transaction,
      lock: transaction.LOCK.UPDATE,
    });
    if (!balance) continue;

    balance.debit = Math.max(0, parseFloat(balance.debit || 0) - parseFloat(line.debit || 0));
    balance.credit = Math.max(0, parseFloat(balance.credit || 0) - parseFloat(line.credit || 0));
    balance.balance = parseFloat(balance.debit) - parseFloat(balance.credit);
    await balance.save({ transaction });
  }
};

/**
 * Reverse balances (if posted) and permanently delete journals matching source/sourceId pairs.
 * @param {object} params
 * @param {string} params.tenantId
 * @param {Array<{ source: string, sourceId: string }>} params.sources
 * @param {import('sequelize').Transaction} params.transaction
 * @returns {Promise<number>} number of journals destroyed
 */
const reverseAndDestroyJournalEntries = async ({ tenantId, sources = [], transaction }) => {
  if (!tenantId || !transaction || !Array.isArray(sources) || sources.length === 0) {
    return 0;
  }

  const unique = [];
  const seen = new Set();
  sources.forEach((item) => {
    if (!item?.source || !item?.sourceId) return;
    const key = `${item.source}:${item.sourceId}`;
    if (seen.has(key)) return;
    seen.add(key);
    unique.push(item);
  });
  if (!unique.length) return 0;

  const journals = await JournalEntry.findAll({
    where: {
      tenantId,
      [Op.or]: unique.map(({ source, sourceId }) => ({ source, sourceId })),
    },
    transaction,
  });

  const closedThrough = journals.length ? await getClosedThrough(tenantId, transaction) : null;
  if (journals.some((journal) => journal.status === 'posted' && isClosed(journal.entryDate, closedThrough))) {
    throw closedError(closedThrough, 'This is part of a closed month, so it cannot be deleted. Cancel it instead, or reopen the month in Accounting, Month End');
  }

  for (const journal of journals) {
    if (String(journal.status || '').toLowerCase() === 'posted') {
      await reverseAccountBalancesForJournal(tenantId, journal, transaction);
    }
    await JournalEntryLine.destroy({
      where: applyTenantFilter(tenantId, { journalEntryId: journal.id }),
      transaction,
    });
    await journal.destroy({ transaction });
  }

  return journals.length;
};

/**
 * @param {boolean} [params.moveIfClosed] - For entries the app posts by itself: when the date is in a
 *   closed month, post on the first open day instead of refusing.
 */
const createJournalEntry = async ({
  tenantId,
  reference,
  description,
  entryDate,
  status = 'draft',
  lines = [],
  source = null,
  sourceId = null,
  metadata = {},
  userId = null,
  approvedBy = null,
  moveIfClosed = false,
  transaction: callerTransaction = null
}) => {
  if (!tenantId) {
    throw new Error('Tenant context is required to create a journal entry');
  }

  // With a caller's transaction, the caller commits or rolls back.
  const transaction = callerTransaction || (await JournalEntry.sequelize.transaction());

  try {
    if (!Array.isArray(lines) || lines.length < 2) {
      throw new Error('At least two lines are required');
    }

    const totals = sumLines(lines);
    if (parseFloat(totals.debit.toFixed(2)) !== parseFloat(totals.credit.toFixed(2))) {
      throw new Error('Debits must equal credits');
    }

    // Ensure every account belongs to current tenant
    const accountIds = [...new Set(lines.map((line) => line.accountId))];
    const accounts = await Account.findAll({
      where: applyTenantFilter(tenantId, { id: accountIds }),
      transaction
    });
    const validAccountIds = new Set(accounts.map((account) => account.id));

    for (const line of lines) {
      if (!validAccountIds.has(line.accountId)) {
        throw new Error('One or more accounts are invalid for this tenant');
      }
    }

    const wantedDate = entryDate || new Date();
    const closedThrough = await getClosedThrough(tenantId, transaction);
    const late = isClosed(wantedDate, closedThrough);
    if (late && !moveIfClosed) throw closedError(closedThrough);

    const journal = await JournalEntry.create(
      {
        tenantId,
        reference,
        description,
        entryDate: late ? postingDate(wantedDate, closedThrough) : wantedDate,
        status,
        source,
        sourceId,
        metadata: { ...(metadata || {}), ...(late ? { documentDate: dayjs(wantedDate).format('YYYY-MM-DD') } : {}) },
        createdBy: userId,
        approvedBy: approvedBy || null
      },
      { transaction }
    );

    const linesPayload = lines.map((line) => ({
      journalEntryId: journal.id,
      tenantId,
      accountId: line.accountId,
      description: line.description || null,
      debit: parseFloat(line.debit || 0),
      credit: parseFloat(line.credit || 0),
      metadata: line.metadata || {}
    }));

    await JournalEntryLine.bulkCreate(linesPayload, { transaction });

    if (status === 'posted') {
      await updateAccountBalances(tenantId, journal.id, transaction);
    }

    if (callerTransaction) return journal;
    await transaction.commit();

    return JournalEntry.findOne({
      where: applyTenantFilter(tenantId, { id: journal.id }),
      include: [
        {
          model: JournalEntryLine,
          as: 'lines',
          where: applyTenantFilter(tenantId, {}),
          required: false,
          include: [
            {
              model: Account,
              as: 'account',
              attributes: ['id', 'code', 'name', 'type'],
              where: applyTenantFilter(tenantId, {}),
              required: false
            }
          ]
        },
        { model: User, as: 'creator', attributes: ['id', 'name'] },
        { model: User, as: 'approver', attributes: ['id', 'name'] }
      ]
    });
  } catch (error) {
    if (!callerTransaction) await transaction.rollback();
    throw error;
  }
};

const getAccountByCode = async (tenantId, code) => {
  if (!code) {
    return null;
  }
  return Account.findOne({ where: applyTenantFilter(tenantId, { code }) });
};

/**
 * Post a draft journal entry: set status to 'posted' and update account balances.
 * @param {string} tenantId - Tenant ID
 * @param {string} journalEntryId - Journal entry ID
 * @param {string} [approvedBy] - User ID of approver (optional)
 * @returns {Promise<Object>} Updated journal entry with lines
 */
const postJournalEntry = async (tenantId, journalEntryId, approvedBy = null) => {
  if (!tenantId || !journalEntryId) {
    throw new Error('Tenant and journal entry ID are required');
  }

  const entry = await JournalEntry.findOne({
    where: applyTenantFilter(tenantId, { id: journalEntryId }),
    include: [{ model: JournalEntryLine, as: 'lines', where: applyTenantFilter(tenantId, {}), required: false }]
  });

  if (!entry) {
    throw new Error('Journal entry not found');
  }
  if (entry.status === 'posted') {
    throw new Error('Journal entry is already posted');
  }

  const transaction = await JournalEntry.sequelize.transaction();
  try {
    const closedThrough = await getClosedThrough(tenantId, transaction);
    if (isClosed(entry.entryDate, closedThrough)) {
      throw closedError(closedThrough, 'Delete this draft and enter it again with a later date, or reopen the month in Accounting, Month End');
    }
    await entry.update({ status: 'posted', approvedBy: approvedBy || entry.approvedBy }, { transaction });
    await updateAccountBalances(tenantId, journalEntryId, transaction);
    await transaction.commit();
  } catch (err) {
    await transaction.rollback();
    throw err;
  }

  return JournalEntry.findOne({
    where: applyTenantFilter(tenantId, { id: journalEntryId }),
    include: [
      {
        model: JournalEntryLine,
        as: 'lines',
        where: applyTenantFilter(tenantId, {}),
        required: false,
        include: [
          {
            model: Account,
            as: 'account',
            attributes: ['id', 'code', 'name', 'type'],
            where: applyTenantFilter(tenantId, {}),
            required: false
          }
        ]
      },
      { model: User, as: 'creator', attributes: ['id', 'name'] },
      { model: User, as: 'approver', attributes: ['id', 'name'] }
    ]
  });
};

module.exports = {
  createJournalEntry,
  getAccountByCode,
  postJournalEntry,
  sumLines,
  updateAccountBalances,
  findOrCreatePeriodBalance,
  reverseAndDestroyJournalEntries,
};



