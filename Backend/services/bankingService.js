/**
 * Banking: the accounts that hold the business's money, statements imported for them, and checking the
 * books against those statements (reconciliation).
 *
 * A bank or mobile money account is an ordinary asset account marked `metadata.isMoney`. Everything here
 * that changes the books does it under the same lock as automatic bookkeeping.
 */
const crypto = require('crypto');
const { Op, QueryTypes } = require('sequelize');
const dayjs = require('dayjs');
const { sequelize } = require('../config/database');
const { Account, BankStatementLine, BankMatch, BankReconciliation, BankClearedLine, Expense, Setting, User } = require('../models');
const bookkeepingService = require('./bookkeepingService');
const { sumByAccount } = require('./accountingReportService');
const auditTrail = require('./auditTrailService');
const { parseStatement } = require('../utils/bankStatementParse');

const { MONEY_SETTING_KEY, withTenantLock, postPlans, resolveAccounts, linesFromNet, loadPosted, netByAccount } = bookkeepingService;

const KINDS = ['bank', 'mobile_money', 'cash'];
const METHODS = ['cash', 'mobile_money', 'card', 'bank_transfer', 'cheque'];
/** What a payment out of each kind of account is called on the expense it makes. */
const EXPENSE_METHOD = { bank: 'bank_transfer', mobile_money: 'mobile_money', cash: 'cash' };
/** These follow sales, stock and bills, so they are only changed from there. */
const CONTROL_ROLES = { accountsReceivable: 'Invoices', accountsPayable: 'Bills', inventory: 'Products', stockClearing: 'Bills' };
const CHARGES_CATEGORY = 'Bank Charges';
const OPENING_SOURCE = 'opening_balance';
const OWN_SOURCES = ['bank_transfer', 'bank_entry'];
const MATCH_DAYS_BEFORE = 14;
const MATCH_DAYS_AFTER = 7;
const RECONCILE_LIMIT = 3000;
const MAX_AMOUNT = 99999999.99;

const inputError = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });
const round2 = (value) => {
  const rounded = Math.round((Number(value) || 0) * 100) / 100;
  return rounded === 0 ? 0 : rounded;
};
const same = (a, b) => Math.abs(a - b) < 0.005;
const text = (value, max) => String(value ?? '').trim().slice(0, max) || null;
const today = () => dayjs().format('YYYY-MM-DD');
const isUuid = (value) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(value || ''));
const parseDay = (value, name) => {
  const day = String(value || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || dayjs(day).format('YYYY-MM-DD') !== day) throw inputError(`Choose the ${name}`);
  return day;
};
const parsePastDay = (value, name) => {
  const day = parseDay(value, name);
  if (day > today()) throw inputError(`The ${name} is in the future`);
  return day;
};
const parseAmount = (value, name = 'the amount') => {
  const amount = round2(value);
  if (!Number.isFinite(Number(value)) || amount <= 0 || amount > MAX_AMOUNT) throw inputError(`Enter ${name} as a number above zero`);
  return amount;
};
const select = (sql, replacements, transaction) => sequelize.query(sql, { replacements, type: QueryTypes.SELECT, transaction });

// ---------------------------------------------------------------------------------------------
// Accounts that hold money
// ---------------------------------------------------------------------------------------------

const kindOf = (account, roles) => {
  if (KINDS.includes(account.metadata?.moneyKind)) return account.metadata.moneyKind;
  return account.id === roles.undeposited.id ? 'waiting' : 'cash';
};
const LOOKS_LIKE_MONEY = /\b(bank|momo|mobile money|cash|wallet|telecel|vodafone cash|airteltigo)\b/i;

const loadContext = async (tenantId, options = {}) => {
  const context = await resolveAccounts(tenantId);
  return { ...context, ...(await bookkeepingService.loadMoney(tenantId, context, options)) };
};

const moneyAccount = (context, id, name = 'an account') => {
  const account = context.accounts.find((item) => item.id === id);
  if (!account || !context.moneyIds.has(id)) throw inputError(`Choose ${name}`);
  return account;
};

const getAccounts = async (tenantId) => {
  const context = await loadContext(tenantId);
  const { accounts, moneyIds, methods, roles, moneyFor } = context;
  const ids = [...moneyIds];
  const [balances, statements, review, reconciled] = await Promise.all([
    sumByAccount(tenantId, {}),
    select(
      `SELECT DISTINCT ON ("accountId") "accountId", date::text AS date, balance FROM bank_statement_lines
       WHERE "tenantId" = :tenantId AND balance IS NOT NULL ORDER BY "accountId", date DESC, "createdAt" DESC, position DESC`,
      { tenantId },
    ),
    select(
      `SELECT s."accountId", COUNT(*)::int AS count FROM bank_statement_lines s
       WHERE s."tenantId" = :tenantId AND NOT s.excluded AND ${NOT_MATCHED} GROUP BY 1`,
      { tenantId },
    ),
    select(
      `SELECT DISTINCT ON (r."accountId") r."accountId", r."statementDate"::text AS date, r."closingBalance" AS balance,
         (SELECT COALESCE(SUM(l.debit - l.credit), 0) FROM bank_cleared_lines c JOIN bank_reconciliations f ON f.id = c."reconciliationId" AND f.status = 'finished'
            JOIN journal_entry_lines l ON l.id = c."journalEntryLineId" WHERE f."accountId" = r."accountId") AS cleared
       FROM bank_reconciliations r WHERE r."tenantId" = :tenantId AND r.status = 'finished' ORDER BY r."accountId", r."statementDate" DESC`,
      { tenantId },
    ),
  ]);
  const of = (rows, id) => rows.find((row) => row.accountId === id);
  const openIds = await BankReconciliation.findAll({ where: { tenantId, status: 'open' }, attributes: ['id', 'accountId'], raw: true });
  const rows = ids
    .map((id) => accounts.find((account) => account.id === id))
    .map((account) => {
      const total = of(balances, account.id);
      const statement = of(statements, account.id);
      const last = of(reconciled, account.id);
      return {
        id: account.id,
        name: account.name,
        code: account.code,
        kind: kindOf(account, roles),
        isBuiltIn: [roles.cash.id, roles.undeposited.id].includes(account.id),
        isActive: account.isActive !== false,
        accountNumber: account.metadata?.accountNumber || null,
        balance: total ? round2(total.debit - total.credit) : 0,
        statement: statement ? { date: statement.date, balance: round2(statement.balance) } : null,
        toReview: of(review, account.id)?.count || 0,
        lastReconciled: last ? { date: last.date, balance: round2(last.balance), isChanged: !same(last.balance, last.cleared) } : null,
        openReconciliationId: of(openIds, account.id)?.id || null,
      };
    })
    .filter((account) => account.isActive || account.balance !== 0)
    .sort((a, b) => ['bank', 'mobile_money', 'cash', 'waiting'].indexOf(a.kind) - ['bank', 'mobile_money', 'cash', 'waiting'].indexOf(b.kind) || a.name.localeCompare(b.name));
  return {
    accounts: rows,
    methods: Object.fromEntries(METHODS.map((method) => [method, moneyFor(method)])),
    chosenMethods: methods,
    /** Accounts made earlier by hand that look like bank accounts. */
    couldAdd: accounts
      .filter((account) => account.type === 'asset' && account.isActive !== false && !moneyIds.has(account.id) && LOOKS_LIKE_MONEY.test(account.name))
      .map(({ id, name, code }) => ({ id, name, code })),
  };
};

const readDetails = (input) => {
  const name = text(input.name, 200);
  if (!name) throw inputError('Enter a name for this account');
  if (!KINDS.includes(input.kind)) throw inputError('Choose what kind of account this is');
  return { name, moneyKind: input.kind, accountNumber: text(input.accountNumber, 40) };
};

const saveMethods = async (tenantId, chosen, context, transaction) => {
  const [setting] = await Setting.findOrCreate({
    where: { tenantId, key: MONEY_SETTING_KEY },
    defaults: { tenantId, key: MONEY_SETTING_KEY, value: { methods: {} }, description: 'The account each kind of payment goes to.' },
    transaction,
  });
  const methods = { ...(setting.value?.methods || {}) };
  Object.entries(chosen || {}).forEach(([method, accountId]) => {
    if (!METHODS.includes(method)) throw inputError('Unknown kind of payment');
    if (!accountId) { delete methods[method]; return; }
    const account = moneyAccount(context, accountId, 'where these payments go');
    if (account.isActive === false) throw inputError(`${account.name} is closed`);
    methods[method] = accountId;
  });
  const before = setting.value?.methods || {};
  await setting.update({ value: { ...setting.value, methods } }, { transaction });

  const nameOf = (id) => context.accounts.find((account) => account.id === id)?.name || null;
  const changes = Object.fromEntries(METHODS
    .filter((method) => (before[method] || null) !== (methods[method] || null))
    .map((method) => [method, { from: nameOf(before[method]), to: nameOf(methods[method]) }]));
  if (Object.keys(changes).length) {
    auditTrail.record({ tenantId, action: 'changed', entityType: 'payment_accounts', label: 'Where payments go', changes, transaction });
  }
};

/**
 * Add an account, or start using one that is already in the chart of accounts.
 * @param {{ name, kind, accountNumber?, existingAccountId?, openingBalance?, openingDate?, methods?: string[] }} input
 */
const addAccount = async (tenantId, input, { userId = null } = {}) => {
  const { name, moneyKind, accountNumber } = readDetails(input);
  const opening = round2(input.openingBalance);
  if (input.openingBalance && !Number.isFinite(Number(input.openingBalance))) throw inputError('Enter the opening balance as a number');
  if (Math.abs(opening) > MAX_AMOUNT) throw inputError('The opening balance is too large');
  const openingDate = opening ? parsePastDay(input.openingDate, 'date of the opening balance') : null;
  await resolveAccounts(tenantId);

  const id = await withTenantLock(tenantId, async (transaction) => {
    const { accounts, roles } = await resolveAccounts(tenantId);
    const existing = input.existingAccountId ? accounts.find((account) => account.id === input.existingAccountId) : null;
    if (input.existingAccountId && (!existing || existing.type !== 'asset')) throw inputError('That account cannot hold money');
    if (existing && opening) throw inputError('This account is already in your books. Enter its opening balance in Books Check');
    if (Object.values(roles).some((role) => role.id === existing?.id)) throw inputError('That account is already used for something else');
    if (accounts.some((account) => account.id !== existing?.id && account.isActive !== false && account.name.trim().toLowerCase() === name.toLowerCase())) {
      throw inputError(`You already have an account called ${name}`, 409);
    }
    const metadata = { isMoney: true, moneyKind, accountNumber, ...(opening ? { hasOwnOpening: true } : {}) };
    let account = existing;
    if (existing) await existing.update({ name, isActive: true, metadata: { ...existing.metadata, ...metadata } }, { transaction });
    else {
      const codes = new Set(accounts.map((item) => item.code));
      let code = 1010;
      while (codes.has(String(code))) code += 1;
      account = await Account.create({ tenantId, code: String(code), name, type: 'asset', category: 'Current Assets', isActive: true, metadata }, { transaction });
    }
    if (opening) {
      const description = `Opening balance of ${name}`;
      await postPlans(tenantId, [{
        source: OPENING_SOURCE, sourceId: account.id, reference: 'OPENING', description, entryDate: openingDate,
        lines: linesFromNet([[account.id, opening], [roles.openingEquity.id, -opening]], description),
      }], { userId, transaction });
    }
    const chosen = Array.isArray(input.methods) ? input.methods : [];
    if (chosen.length) {
      const all = existing ? accounts : [...accounts, account];
      await saveMethods(tenantId, Object.fromEntries(chosen.map((method) => [method, account.id])), { accounts: all, moneyIds: new Set([account.id]) }, transaction);
    }
    return account.id;
  });
  return { id };
};

const updateAccount = async (tenantId, id, input) => {
  const { name, moneyKind, accountNumber } = readDetails(input);
  return withTenantLock(tenantId, async (transaction) => {
    const context = await loadContext(tenantId, { transaction });
    const account = moneyAccount(context, id);
    if ([context.roles.cash.id, context.roles.undeposited.id].includes(id)) throw inputError('This account is built in and cannot be changed here');
    if (context.accounts.some((item) => item.id !== id && item.isActive !== false && item.name.trim().toLowerCase() === name.toLowerCase())) throw inputError(`You already have an account called ${name}`, 409);
    const isActive = input.isActive !== false;
    if (!isActive) {
      const [total] = await sumByAccount(tenantId, { accountId: id });
      if (total && !same(total.debit, total.credit)) throw inputError('Move the money out of this account before closing it');
      if (Object.values(context.methods).includes(id)) throw inputError('Payments still go to this account. Choose another account for them first');
    }
    await account.update({ name, isActive, metadata: { ...account.metadata, moneyKind, accountNumber } }, { transaction });
    return { id };
  });
};

const setMethods = async (tenantId, chosen) => {
  await withTenantLock(tenantId, async (transaction) => saveMethods(tenantId, chosen, await loadContext(tenantId, { transaction }), transaction));
  return { saved: true };
};

/** Accounts money can be recorded against, other than expense categories. */
const getCategories = async (tenantId) => {
  const { accounts, moneyIds, roles } = await loadContext(tenantId);
  const blocked = new Set(Object.keys(CONTROL_ROLES).map((role) => roles[role].id));
  return accounts
    .filter((account) => account.isActive !== false && !moneyIds.has(account.id) && !blocked.has(account.id))
    .sort((a, b) => a.code.localeCompare(b.code))
    .map(({ id, name, code, type }) => ({ id, name, code, type: type === 'revenue' ? 'income' : type }));
};

// ---------------------------------------------------------------------------------------------
// Recording money in, money out and transfers
// ---------------------------------------------------------------------------------------------

/**
 * An expense paid straight from a money account. It is a normal Expense, so it shows on the Expenses page
 * and dashboards. Its entry is posted here so the money comes from this account whatever its type of
 * payment usually uses; automatic bookkeeping then finds it already posted.
 */
const recordExpense = async (tenantId, { account, category, amount, date, description, reference }, { context, userId, branch, transaction }) => {
  const { generateExpenseNumber } = require('../controllers/expenseController');
  if (bookkeepingService.isStockPurchaseCategory(category)) throw inputError('Enter stock purchases in Bills, then match the payment here');
  const target = await bookkeepingService.resolveExpenseAccount(tenantId, category, context);
  const expense = await Expense.create({
    tenantId,
    shopId: branch.shopId || null,
    studioLocationId: branch.studioLocationId || null,
    category,
    amount,
    description: [description || category, reference].filter(Boolean).join(' · '),
    expenseDate: date,
    status: 'paid',
    paymentMethod: EXPENSE_METHOD[kindOf(account, context.roles)] || 'other',
    expenseNumber: await generateExpenseNumber(tenantId, transaction),
    approvalStatus: 'approved',
    submittedBy: userId,
    approvedBy: userId,
    approvedAt: new Date(),
  }, { transaction });
  const label = `Expense ${expense.expenseNumber} - ${category}`;
  await postPlans(tenantId, [{
    source: 'expense_approval', sourceId: expense.id, reference: expense.expenseNumber, description: label, entryDate: date,
    metadata: { expenseId: expense.id, category },
    lines: linesFromNet([[target.id, amount], [account.id, -amount]], label),
  }], { userId, transaction });
  return expense.id;
};

/**
 * @param {object} input `amount` is what moved in or out of `accountId`.
 *   { type: 'expense', category } money out for a cost
 *   { type: 'account', direction, counterAccountId } anything else: owner's money, a loan, other income
 *   { type: 'transfer', direction, otherAccountId, fee? } between two of the business's accounts
 * @returns {{ entries: { source, sourceId }[], expenseIds: string[] }}
 */
const record = async (tenantId, input, options) => {
  const { context, userId, transaction } = options;
  const account = moneyAccount(context, input.accountId);
  const date = parsePastDay(input.date, 'date');
  const amount = parseAmount(input.amount);
  const description = text(input.description, 500);
  const reference = text(input.reference, 100);
  const isIn = input.direction === 'in';

  if (input.type === 'expense') {
    const category = text(input.category, 200);
    if (!category) throw inputError('Choose what this was for');
    if (isIn) throw inputError('Money in cannot be an expense. Choose an account instead');
    const expenseId = await recordExpense(tenantId, { account, category, amount, date, description, reference }, options);
    return { entries: [{ source: 'expense_approval', sourceId: expenseId }], expenseIds: [expenseId] };
  }

  const sourceId = crypto.randomUUID();
  if (input.type === 'transfer') {
    const other = moneyAccount(context, input.otherAccountId, 'the other account');
    if (other.id === account.id) throw inputError('Choose two different accounts');
    const fee = input.fee ? parseAmount(input.fee, 'the fee') : 0;
    // The sender pays the fee. On money out, the amount that left already includes it.
    const received = isIn ? amount : round2(amount - fee);
    if (received <= 0) throw inputError('The fee is more than the amount');
    const [from, to] = isIn ? [other, account] : [account, other];
    const label = description || `Transfer from ${from.name} to ${to.name}`;
    const expenseId = fee
      ? await recordExpense(tenantId, { account: from, category: CHARGES_CATEGORY, amount: fee, date, description: `Fee on transfer to ${to.name}`, reference }, options)
      : null;
    await postPlans(tenantId, [{
      source: 'bank_transfer', sourceId, reference, description: label, entryDate: date, metadata: { fromId: from.id, toId: to.id, feeExpenseId: expenseId },
      lines: linesFromNet([[to.id, received], [from.id, -received]], label),
    }], { userId, transaction });
    return {
      entries: [{ source: 'bank_transfer', sourceId }, ...(expenseId ? [{ source: 'expense_approval', sourceId: expenseId }] : [])],
      expenseIds: expenseId ? [expenseId] : [],
    };
  }

  if (input.type !== 'account') throw inputError('Choose what this money was for');
  const counter = context.accounts.find((item) => item.id === input.counterAccountId && item.isActive !== false);
  if (!counter) throw inputError('Choose what this money was for');
  if (context.moneyIds.has(counter.id)) throw inputError('Use a transfer to move money between your own accounts');
  const control = Object.keys(CONTROL_ROLES).find((role) => context.roles[role].id === counter.id);
  if (control) throw inputError(`${counter.name} is changed from ${CONTROL_ROLES[control]}. Record it there, then match it here`);
  if (!isIn && counter.type === 'expense') throw inputError('Choose an expense category for this cost');
  const label = description || `${isIn ? 'Money in' : 'Money out'}: ${counter.name}`;
  const value = isIn ? amount : -amount;
  await postPlans(tenantId, [{
    source: 'bank_entry', sourceId, reference, description: label, entryDate: date, metadata: { accountId: account.id, counterAccountId: counter.id },
    lines: linesFromNet([[account.id, value], [counter.id, -value]], label),
  }], { userId, transaction });
  return { entries: [{ source: 'bank_entry', sourceId }], expenseIds: [] };
};

/** Take recorded money back out, on the dates it was recorded. */
const undoRecorded = async (tenantId, { entries, expenseIds }, { userId, transaction }) => {
  const journals = await loadPosted(tenantId, entries, transaction);
  const lineIds = journals.flatMap((journal) => journal.lines.map((line) => line.id));
  await refuseReconciled(tenantId, lineIds, transaction);
  const plans = entries.flatMap(({ source, sourceId }) => {
    const own = journals.filter((journal) => journal.source === source && journal.sourceId === sourceId);
    const first = own.find((journal) => journal.metadata?.kind !== 'reversal') || own[0];
    const description = `Reversal of ${first?.description || 'entry'}`;
    const lines = linesFromNet([...netByAccount(own)].map(([id, amount]) => [id, -amount]), description);
    return lines.length ? [{ source, sourceId, reference: first.reference, description, entryDate: first.entryDate, metadata: { ...first.metadata, kind: 'reversal' }, lines }] : [];
  });
  await postPlans(tenantId, plans, { userId, transaction });
  if (expenseIds?.length) {
    const expenses = await Expense.findAll({ where: { tenantId, id: expenseIds }, transaction });
    // eslint-disable-next-line no-await-in-loop
    for (const expense of expenses) await expense.update({ isArchived: true }, { transaction });
  }
};

const changeBooks = async (tenantId, task) => {
  await resolveAccounts(tenantId);
  return withTenantLock(tenantId, async (transaction) => task(transaction, await loadContext(tenantId, { transaction })));
};

const recordMoney = (tenantId, input, { userId = null, branch = {} } = {}) =>
  changeBooks(tenantId, (transaction, context) => record(tenantId, input, { context, userId, branch, transaction }));

/** The latest transfers and other money recorded in Banking, which can be undone. */
const getRecorded = async (tenantId, { limit = 15 } = {}) => {
  const rows = await select(
    `SELECT e."sourceId" AS id, e.source, e."entryDate"::text AS date, e.description, e.reference, e.metadata,
       (SELECT SUM(l.debit) FROM journal_entry_lines l WHERE l."journalEntryId" = e.id) AS amount
     FROM journal_entries e
     WHERE e."tenantId" = :tenantId AND e.status = 'posted' AND e.source IN (:sources) AND COALESCE(e.metadata->>'kind', '') <> 'reversal'
       AND NOT EXISTS (SELECT 1 FROM journal_entries r WHERE r."tenantId" = :tenantId AND r.source = e.source AND r."sourceId" = e."sourceId" AND r.metadata->>'kind' = 'reversal')
     ORDER BY e."createdAt" DESC LIMIT :limit`,
    { tenantId, sources: OWN_SOURCES, limit },
  );
  return rows.map(({ metadata, ...row }) => ({ ...row, amount: round2(row.amount), hasFee: !!metadata?.feeExpenseId }));
};

const undoMoney = (tenantId, sourceId, { userId = null } = {}) =>
  changeBooks(tenantId, async (transaction) => {
    if (!isUuid(sourceId)) throw inputError('Not found', 404);
    const journals = await loadPosted(tenantId, OWN_SOURCES.map((source) => ({ source, sourceId })), transaction);
    if (!journals.length) throw inputError('Not found', 404);
    const feeExpenseId = journals[0].metadata?.feeExpenseId;
    const entries = [{ source: journals[0].source, sourceId }, ...(feeExpenseId ? [{ source: 'expense_approval', sourceId: feeExpenseId }] : [])];
    const all = await loadPosted(tenantId, entries, transaction);
    const matched = await BankMatch.count({ where: { tenantId, journalEntryLineId: all.flatMap((journal) => journal.lines.map((line) => line.id)) }, transaction });
    if (matched) throw inputError('This is matched to a bank statement. Undo it from the statement');
    await undoRecorded(tenantId, { entries, expenseIds: feeExpenseId ? [feeExpenseId] : [] }, { userId, transaction });
    return { undone: true };
  });

// ---------------------------------------------------------------------------------------------
// Lines in the books for one account
// ---------------------------------------------------------------------------------------------

/**
 * A posted line, with whether it is matched and cleared. Something entered and then fully reversed is
 * left out, unless part of it has already been matched or ticked off. `to` lets in an entry dated later when
 * it matches a statement line on or before that day: it was on the statement, just entered late.
 */
const BOOK_LINES = `
  SELECT x.* FROM (
    SELECT l.id, e.id AS "entryId", e."entryDate"::text AS date, e.reference, COALESCE(NULLIF(e.description, ''), l.description) AS description,
      e.source, e."sourceId", e."createdAt" AS "enteredAt", l.debit - l.credit AS amount, m."statementLineId", c."reconciliationId", c.baseline,
      SUM(l.debit - l.credit) OVER doc AS "docTotal", COUNT(m."statementLineId") OVER doc + COUNT(c."reconciliationId") OVER doc AS "docUsed"
    FROM journal_entry_lines l
    JOIN journal_entries e ON e.id = l."journalEntryId" AND e."tenantId" = :tenantId AND e.status = 'posted'
    LEFT JOIN bank_matches m ON m."journalEntryLineId" = l.id
    LEFT JOIN bank_statement_lines ms ON ms.id = m."statementLineId"
    LEFT JOIN bank_cleared_lines c ON c."journalEntryLineId" = l.id
    WHERE l."tenantId" = :tenantId AND l."accountId" = :accountId AND (e."entryDate" <= :to OR ms.date <= :to)
    WINDOW doc AS (PARTITION BY e.source, COALESCE(e."sourceId", e.id))
  ) x WHERE (x."docTotal" <> 0 OR x."docUsed" > 0)`;

const presentLine = ({ docTotal, docUsed, enteredAt, ...line }) => ({ ...line, amount: round2(line.amount) });

/** Lines in the books not matched to a statement yet, to choose from. */
const getBookLines = async (tenantId, accountId, { search, from, to } = {}) => {
  moneyAccount(await loadContext(tenantId), accountId);
  const term = text(search, 100);
  const rows = await select(
    `${BOOK_LINES} AND x."statementLineId" IS NULL ${from ? 'AND x.date >= :from' : ''}
       ${term ? 'AND (x.description ILIKE :like OR x.reference ILIKE :like OR ABS(x.amount)::text LIKE :starts)' : ''}
     ORDER BY x.date DESC, x."enteredAt" DESC LIMIT 100`,
    {
      tenantId, accountId, from: from ? parseDay(from, 'start date') : null, to: to ? parseDay(to, 'end date') : '9999-12-31',
      like: `%${(term || '').replace(/[\\%_]/g, '\\$&')}%`, starts: `${(term || '').replace(/[^\d.]/g, '') || 'x'}%`,
    },
  );
  return rows.map(presentLine);
};

// ---------------------------------------------------------------------------------------------
// Statements
// ---------------------------------------------------------------------------------------------

/** `s` is matched only while its matches still add up, so a deleted sale puts the line back to review. */
const NOT_MATCHED = `(SELECT COALESCE(SUM(l.debit - l.credit), 0) FROM bank_matches m JOIN journal_entry_lines l ON l.id = m."journalEntryLineId" WHERE m."statementLineId" = s.id) <> s.amount`;

/**
 * Read a statement file. Without `commit` this only shows what would be imported.
 * @param {{ buffer: Buffer, fileName?: string, mapping?: object, commit?: boolean }} input
 */
const importStatement = async (tenantId, accountId, { buffer, fileName, mapping, commit = false }, { userId = null } = {}) => {
  moneyAccount(await loadContext(tenantId), accountId);
  const parsed = await parseStatement(buffer, { fileName, mapping });
  const known = async (transaction) => new Set((await BankStatementLine.findAll({
    where: { tenantId, accountId, fingerprint: parsed.lines.map((line) => line.fingerprint) }, attributes: ['fingerprint'], raw: true, transaction,
  })).map((row) => row.fingerprint));

  if (commit) {
    if (!parsed.lines.length) throw inputError(parsed.warning || 'There are no transactions in this file');
    if (parsed.lines.some((line) => line.date > today())) throw inputError('Some dates are in the future. Check whether the day or the month comes first');
    return withTenantLock(tenantId, async (transaction) => {
      const existing = await known(transaction);
      const fresh = parsed.lines.filter((line) => !existing.has(line.fingerprint));
      const importId = crypto.randomUUID();
      await BankStatementLine.bulkCreate(
        fresh.map(({ row, ...line }, position) => ({ ...line, tenantId, accountId, importId, position, createdBy: userId })),
        { transaction },
      );
      return { importId: fresh.length ? importId : null, imported: fresh.length, duplicates: parsed.lines.length - fresh.length };
    });
  }

  const existing = await known();
  const sum = (sign) => round2(parsed.lines.filter((line) => line.amount * sign > 0).reduce((total, line) => total + Math.abs(line.amount), 0));
  const { lines, ...rest } = parsed;
  return {
    ...rest,
    problems: parsed.problems.slice(0, 10),
    problemCount: parsed.problems.length,
    count: lines.length,
    duplicates: lines.filter((line) => existing.has(line.fingerprint)).length,
    moneyIn: sum(1),
    moneyOut: sum(-1),
    from: lines[0]?.date || null,
    to: lines[lines.length - 1]?.date || null,
    sample: lines.slice(0, 6).map(({ date, description, reference, amount, balance }) => ({ date, description, reference, amount, balance })),
  };
};

/** Take back the last import, for when the wrong file or columns were used. Lines already dealt with stay. */
const undoImport = (tenantId, importId) =>
  withTenantLock(tenantId, async (transaction) => {
    if (!isUuid(importId)) throw inputError('Not found', 404);
    const [, result] = await sequelize.query(
      `DELETE FROM bank_statement_lines s WHERE s."tenantId" = :tenantId AND s."importId" = :importId AND s.added IS NULL
         AND NOT EXISTS (SELECT 1 FROM bank_matches m WHERE m."statementLineId" = s.id)`,
      { replacements: { tenantId, importId }, transaction },
    );
    return { removed: result?.rowCount ?? 0 };
  });

const LINE_FILTERS = {
  review: `NOT s.excluded AND ${NOT_MATCHED}`,
  done: `NOT s.excluded AND NOT ${NOT_MATCHED}`,
  excluded: 's.excluded',
};

/** Pair each statement line with the closest unmatched line of the same amount in the books. */
const suggest = async (tenantId, accountId, lines, transaction) => {
  if (!lines.length) return new Map();
  const dates = lines.map((line) => line.date).sort();
  const candidates = await select(
    `${BOOK_LINES} AND x."statementLineId" IS NULL AND x.date >= :from AND x.amount IN (:amounts) ORDER BY x.date`,
    {
      tenantId, accountId,
      from: dayjs(dates[0]).subtract(MATCH_DAYS_BEFORE, 'day').format('YYYY-MM-DD'),
      to: dayjs(dates[dates.length - 1]).add(MATCH_DAYS_AFTER, 'day').format('YYYY-MM-DD'),
      amounts: [...new Set(lines.map((line) => round2(line.amount)))],
    },
    transaction,
  );
  const pairs = [];
  lines.forEach((line) => candidates.forEach((candidate) => {
    if (!same(candidate.amount, line.amount)) return;
    const days = dayjs(line.date).diff(candidate.date, 'day');
    if (days > MATCH_DAYS_BEFORE || days < -MATCH_DAYS_AFTER) return;
    const words = `${line.description || ''} ${line.reference || ''}`.toLowerCase();
    const named = candidate.reference && candidate.reference.length > 3 && words.includes(candidate.reference.toLowerCase());
    pairs.push({ line, candidate, score: Math.abs(days) - (named ? 100 : 0), named });
  }));
  const options = new Map();
  pairs.forEach(({ line }) => options.set(line.id, (options.get(line.id) || 0) + 1));
  const wanted = new Map();
  pairs.forEach(({ candidate }) => wanted.set(candidate.id, (wanted.get(candidate.id) || 0) + 1));
  const result = new Map();
  const used = new Set();
  pairs.sort((a, b) => a.score - b.score).forEach(({ line, candidate, named }) => {
    if (result.has(line.id) || used.has(candidate.id)) return;
    used.add(candidate.id);
    // Sure when nothing else could be meant, so it is safe to accept many at once.
    result.set(line.id, { ...presentLine(candidate), isSure: !!named || (options.get(line.id) === 1 && wanted.get(candidate.id) === 1) });
  });
  return result;
};

const getStatementLines = async (tenantId, accountId, { status = 'review' } = {}, { limit = 50, offset = 0 } = {}) => {
  moneyAccount(await loadContext(tenantId), accountId);
  const filter = LINE_FILTERS[status] || LINE_FILTERS.review;
  const where = `s."tenantId" = :tenantId AND s."accountId" = :accountId AND ${filter}`;
  const [rows, [{ count }], [latest]] = await Promise.all([
    select(
      `SELECT s.id, s.date::text AS date, s.description, s.reference, s.amount, s.balance, s.excluded, s.added IS NOT NULL AS "isAdded" FROM bank_statement_lines s
       WHERE ${where} ORDER BY s.date DESC, s."createdAt" DESC, s.position DESC LIMIT :limit OFFSET :offset`,
      { tenantId, accountId, limit, offset },
    ),
    select(`SELECT COUNT(*)::int AS count FROM bank_statement_lines s WHERE ${where}`, { tenantId, accountId }),
    select(
      `SELECT "importId", MIN("createdAt") AS "importedAt", COUNT(*)::int AS count FROM bank_statement_lines
       WHERE "tenantId" = :tenantId AND "accountId" = :accountId GROUP BY 1 ORDER BY 2 DESC LIMIT 1`,
      { tenantId, accountId },
    ),
  ]);
  const lines = rows.map((row) => ({ ...row, amount: round2(row.amount), balance: row.balance === null ? null : round2(row.balance) }));
  if (status === 'done' && lines.length) {
    const matches = await select(
      `SELECT m."statementLineId", l.id, e."entryDate"::text AS date, e.reference, COALESCE(NULLIF(e.description, ''), l.description) AS description, l.debit - l.credit AS amount
       FROM bank_matches m JOIN journal_entry_lines l ON l.id = m."journalEntryLineId" JOIN journal_entries e ON e.id = l."journalEntryId"
       WHERE m."tenantId" = :tenantId AND m."statementLineId" IN (:ids)`,
      { tenantId, ids: lines.map((line) => line.id) },
    );
    lines.forEach((line) => {
      line.matches = matches.filter((match) => match.statementLineId === line.id).map(({ statementLineId, ...match }) => ({ ...match, amount: round2(match.amount) }));
    });
  }
  if (status === 'review') {
    const suggestions = await suggest(tenantId, accountId, lines);
    lines.forEach((line) => { line.suggestion = suggestions.get(line.id) || null; });
  }
  return { rows: lines, count, latestImport: latest || null };
};

const findLine = async (tenantId, id, transaction) => {
  const line = isUuid(id) ? await BankStatementLine.findOne({ where: { tenantId, id }, transaction }) : null;
  if (!line) throw inputError('That statement line was not found. Refresh and try again', 404);
  return line;
};
const isMatched = async (line, transaction) => {
  const [row] = await select(`SELECT NOT ${NOT_MATCHED} AS matched FROM bank_statement_lines s WHERE s.id = :id`, { id: line.id }, transaction);
  return row.matched;
};

const refuseReconciled = async (tenantId, lineIds, transaction) => {
  if (!lineIds.length) return;
  const [row] = await select(
    `SELECT COUNT(*)::int AS count FROM bank_cleared_lines c JOIN bank_reconciliations r ON r.id = c."reconciliationId" AND r.status = 'finished'
     WHERE c."tenantId" = :tenantId AND c."journalEntryLineId" IN (:lineIds)`,
    { tenantId, lineIds }, transaction,
  );
  if (row.count) throw inputError('This is part of a finished reconciliation. Undo the reconciliation first');
};

/** Save a match, and tick it off in the account's reconciliation if one is under way. */
const saveMatch = async (tenantId, line, bookLineIds, transaction) => {
  const ids = [...new Set(bookLineIds || [])];
  if (!ids.length || ids.length > 200 || !ids.every(isUuid)) throw inputError('Choose what this matches in your books');
  if (await isMatched(line, transaction)) throw inputError('This line is already matched. Refresh to see it', 409);
  // Left over from a match that no longer adds up.
  await BankMatch.destroy({ where: { statementLineId: line.id }, transaction });
  const rows = await select(
    `${BOOK_LINES} AND x.id IN (:ids)`,
    { tenantId, accountId: line.accountId, to: '9999-12-31', ids }, transaction,
  );
  if (rows.length !== ids.length || rows.some((row) => row.statementLineId)) throw inputError('One of those is already matched. Refresh and try again', 409);
  const total = round2(rows.reduce((sum, row) => sum + Number(row.amount), 0));
  if (!same(total, line.amount)) throw inputError(`Those add up to ${total.toFixed(2)}, but the statement says ${round2(line.amount).toFixed(2)}`);
  await BankMatch.bulkCreate(ids.map((journalEntryLineId) => ({ journalEntryLineId, tenantId, statementLineId: line.id })), { transaction });
  if (line.excluded) await line.update({ excluded: false }, { transaction });
  const open = await BankReconciliation.findOne({ where: { tenantId, accountId: line.accountId, status: 'open' }, transaction });
  if (open && line.date <= open.statementDate) await clearLines(open, rows.filter((row) => !row.reconciliationId).map((row) => row.id), transaction);
};

/** @param {{ lineId: string, bookLineIds: string[] }[]} matches */
const matchLines = (tenantId, matches) =>
  withTenantLock(tenantId, async (transaction) => {
    if (!Array.isArray(matches) || !matches.length || matches.length > 200) throw inputError('Choose at least one line to match');
    for (const { lineId, bookLineIds } of matches) {
      // eslint-disable-next-line no-await-in-loop
      await saveMatch(tenantId, await findLine(tenantId, lineId, transaction), bookLineIds, transaction);
    }
    return { matched: matches.length };
  });

/** Record what a statement line was for, and match it in one step. */
const addFromLine = (tenantId, lineId, input, { userId = null, branch = {} } = {}) =>
  changeBooks(tenantId, async (transaction, context) => {
    const line = await findLine(tenantId, lineId, transaction);
    if (await isMatched(line, transaction)) throw inputError('This line is already matched. Refresh to see it', 409);
    const amount = round2(line.amount);
    const added = await record(tenantId, {
      ...input,
      accountId: line.accountId,
      direction: amount > 0 ? 'in' : 'out',
      amount: Math.abs(amount),
      date: line.date,
      description: text(input.description, 500) || line.description,
      reference: line.reference,
    }, { context, userId, branch, transaction });
    const journals = await loadPosted(tenantId, added.entries, transaction);
    const ids = journals.flatMap((journal) => journal.lines.filter((item) => item.accountId === line.accountId).map((item) => item.id));
    await saveMatch(tenantId, line, ids, transaction);
    await line.update({ added }, { transaction });
    return { added: true };
  });

/** Put a line back to review: unmatch it, take out what was recorded from it, or stop ignoring it. */
const undoLine = (tenantId, lineId, { userId = null } = {}) =>
  withTenantLock(tenantId, async (transaction) => {
    const line = await findLine(tenantId, lineId, transaction);
    const matches = await BankMatch.findAll({ where: { tenantId, statementLineId: line.id }, transaction });
    const ids = matches.map((match) => match.journalEntryLineId);
    await refuseReconciled(tenantId, ids, transaction);
    await BankMatch.destroy({ where: { tenantId, statementLineId: line.id }, transaction });
    if (ids.length) await BankClearedLine.destroy({ where: { tenantId, journalEntryLineId: ids, baseline: false }, transaction });
    if (line.added) await undoRecorded(tenantId, line.added, { userId, transaction });
    await line.update({ excluded: false, added: null }, { transaction });
    return { undone: true };
  });

const excludeLine = (tenantId, lineId) =>
  withTenantLock(tenantId, async (transaction) => {
    const line = await findLine(tenantId, lineId, transaction);
    if (await isMatched(line, transaction)) throw inputError('This line is already matched. Undo that first');
    await line.update({ excluded: true }, { transaction });
    return { excluded: true };
  });

// ---------------------------------------------------------------------------------------------
// Reconciliation
// ---------------------------------------------------------------------------------------------

async function clearLines(reconciliation, ids, transaction, baseline = false) {
  if (!ids.length) return;
  await BankClearedLine.bulkCreate(
    ids.map((journalEntryLineId) => ({ journalEntryLineId, tenantId: reconciliation.tenantId, reconciliationId: reconciliation.id, baseline })),
    { transaction, ignoreDuplicates: true },
  );
}

const findReconciliation = async (tenantId, id, { transaction, open = false } = {}) => {
  const row = isUuid(id) ? await BankReconciliation.findOne({ where: { tenantId, id }, transaction }) : null;
  if (!row) throw inputError('Reconciliation not found', 404);
  if (open && row.status !== 'open') throw inputError('This reconciliation is finished. Undo it to make changes');
  return row;
};

const lastFinished = (tenantId, accountId, transaction) =>
  BankReconciliation.findOne({ where: { tenantId, accountId, status: 'finished' }, order: [['statementDate', 'DESC']], transaction });

const readClosing = (value) => {
  if (value === '' || value === null || value === undefined || !Number.isFinite(Number(value)) || Math.abs(Number(value)) > MAX_AMOUNT) throw inputError('Enter the closing balance on the statement');
  return round2(value);
};
const readStatementDate = async (tenantId, accountId, value, transaction) => {
  const date = parsePastDay(value, 'statement date');
  const last = await lastFinished(tenantId, accountId, transaction);
  if (last && date <= last.statementDate) throw inputError(`This account is already reconciled to ${dayjs(last.statementDate).format('D MMM YYYY')}. Choose a later date`);
  return { date, last };
};

/**
 * Start checking an account against a statement.
 * @param {{ statementDate, closingBalance, startFrom?: string }} input With `startFrom`, the first
 *   reconciliation takes everything before that date as settled, so years of history need no ticking.
 */
const startReconciliation = (tenantId, accountId, input, { userId = null } = {}) =>
  changeBooks(tenantId, async (transaction, context) => {
    moneyAccount(context, accountId);
    if (await BankReconciliation.count({ where: { tenantId, accountId, status: 'open' }, transaction })) throw inputError('A reconciliation of this account is already under way', 409);
    const { date, last } = await readStatementDate(tenantId, accountId, input.statementDate, transaction);
    const closingBalance = readClosing(input.closingBalance);
    const startFrom = !last && input.startFrom ? parseDay(input.startFrom, 'start date') : null;
    if (startFrom && startFrom > date) throw inputError('The start date is after the statement date');
    const reconciliation = await BankReconciliation.create({
      tenantId, accountId, statementDate: date, closingBalance, openingBalance: last ? last.closingBalance : 0, createdBy: userId,
    }, { transaction });
    if (startFrom) {
      const rows = await select(`${BOOK_LINES} AND x.date < :startFrom AND x."reconciliationId" IS NULL`, { tenantId, accountId, to: date, startFrom }, transaction);
      for (let i = 0; i < rows.length; i += 1000) {
        // eslint-disable-next-line no-await-in-loop
        await clearLines(reconciliation, rows.slice(i, i + 1000).map((row) => row.id), transaction, true);
      }
      await reconciliation.update({ openingBalance: round2(rows.reduce((sum, row) => sum + Number(row.amount), 0)) }, { transaction });
    }
    // What was matched to the statement has been checked already.
    const matched = await select(
      `${BOOK_LINES} AND x."reconciliationId" IS NULL AND x."statementLineId" IN (SELECT s.id FROM bank_statement_lines s WHERE s."accountId" = :accountId AND s.date <= :to)`,
      { tenantId, accountId, to: date }, transaction,
    );
    await clearLines(reconciliation, matched.map((row) => row.id), transaction);
    return { id: reconciliation.id };
  });

const figuresOf = async (reconciliation, transaction) => {
  const [row] = await select(
    `SELECT COALESCE(SUM(GREATEST(l.debit - l.credit, 0)), 0) AS "in", COALESCE(SUM(GREATEST(l.credit - l.debit, 0)), 0) AS "out", COUNT(*)::int AS count
     FROM bank_cleared_lines c JOIN journal_entry_lines l ON l.id = c."journalEntryLineId" WHERE c."reconciliationId" = :id AND NOT c.baseline`,
    { id: reconciliation.id }, transaction,
  );
  const opening = round2(reconciliation.openingBalance);
  const closing = round2(reconciliation.closingBalance);
  const cleared = round2(opening + Number(row.in) - Number(row.out));
  return { opening, closing, moneyIn: round2(row.in), moneyOut: round2(row.out), cleared, clearedCount: row.count, difference: round2(closing - cleared) };
};

const getReconciliation = async (tenantId, id) => {
  const reconciliation = await findReconciliation(tenantId, id);
  const isOpen = reconciliation.status === 'open';
  const replacements = { tenantId, accountId: reconciliation.accountId, to: isOpen ? reconciliation.statementDate : '9999-12-31', id, limit: RECONCILE_LIMIT + 1 };
  const [figures, rows, account, finisher, last] = await Promise.all([
    figuresOf(reconciliation),
    select(
      `${BOOK_LINES} AND COALESCE(x.baseline, FALSE) = FALSE AND (x."reconciliationId" = :id ${isOpen ? 'OR x."reconciliationId" IS NULL' : ''})
       ORDER BY x.date, x."enteredAt", x.id LIMIT :limit`,
      replacements,
    ),
    Account.findOne({ where: { tenantId, id: reconciliation.accountId }, attributes: ['id', 'name'] }),
    reconciliation.finishedBy ? User.findByPk(reconciliation.finishedBy, { attributes: ['id', 'name'] }) : null,
    lastFinished(tenantId, reconciliation.accountId),
  ]);
  return {
    id, status: reconciliation.status, statementDate: reconciliation.statementDate, finishedAt: reconciliation.finishedAt, finishedBy: finisher?.name || null,
    account: { id: account.id, name: account.name },
    canUndo: isOpen || last?.id === id,
    ...figures,
    hasMore: rows.length > RECONCILE_LIMIT,
    lines: rows.slice(0, RECONCILE_LIMIT).map((row) => ({ ...presentLine(row), isCleared: row.reconciliationId === id, isMatched: !!row.statementLineId })),
  };
};

const listReconciliations = async (tenantId, accountId) => {
  moneyAccount(await loadContext(tenantId), accountId);
  const rows = await BankReconciliation.findAll({
    where: { tenantId, accountId }, include: [{ model: User, as: 'finisher', attributes: ['id', 'name'] }], order: [['statementDate', 'DESC']], limit: 60,
  });
  return rows.map((row) => ({
    id: row.id, status: row.status, statementDate: row.statementDate, closingBalance: round2(row.closingBalance), finishedAt: row.finishedAt, finishedBy: row.finisher?.name || null,
  }));
};

const updateReconciliation = (tenantId, id, input) =>
  withTenantLock(tenantId, async (transaction) => {
    const reconciliation = await findReconciliation(tenantId, id, { transaction, open: true });
    const { date } = await readStatementDate(tenantId, reconciliation.accountId, input.statementDate, transaction);
    await reconciliation.update({ statementDate: date, closingBalance: readClosing(input.closingBalance) }, { transaction });
    // Entries after the statement date cannot be on this statement, unless matched to a line that is.
    await sequelize.query(
      `DELETE FROM bank_cleared_lines c USING journal_entry_lines l, journal_entries e
       WHERE c."reconciliationId" = :id AND NOT c.baseline AND l.id = c."journalEntryLineId" AND e.id = l."journalEntryId" AND e."entryDate" > :date
         AND NOT EXISTS (SELECT 1 FROM bank_matches m JOIN bank_statement_lines s ON s.id = m."statementLineId" WHERE m."journalEntryLineId" = l.id AND s.date <= :date)`,
      { replacements: { id, date }, transaction },
    );
    return { id };
  });

const setCleared = (tenantId, id, { lineIds, isCleared }) =>
  withTenantLock(tenantId, async (transaction) => {
    const reconciliation = await findReconciliation(tenantId, id, { transaction, open: true });
    if (!Array.isArray(lineIds) || !lineIds.length || lineIds.length > RECONCILE_LIMIT || !lineIds.every(isUuid)) throw inputError('Choose at least one line');
    if (isCleared) {
      const rows = await select(
        `${BOOK_LINES} AND x.id IN (:lineIds) AND (x."reconciliationId" IS NULL OR x."reconciliationId" = :id)`,
        { tenantId, accountId: reconciliation.accountId, to: reconciliation.statementDate, lineIds, id }, transaction,
      );
      if (rows.length !== new Set(lineIds).size) throw inputError('Some of these have changed. Refresh and try again', 409);
      await clearLines(reconciliation, lineIds, transaction);
    } else {
      await BankClearedLine.destroy({ where: { tenantId, reconciliationId: id, journalEntryLineId: { [Op.in]: lineIds }, baseline: false }, transaction });
    }
    return figuresOf(reconciliation, transaction);
  });

const finishReconciliation = (tenantId, id, { userId = null } = {}) =>
  withTenantLock(tenantId, async (transaction) => {
    const reconciliation = await findReconciliation(tenantId, id, { transaction, open: true });
    const { difference } = await figuresOf(reconciliation, transaction);
    if (!same(difference, 0)) throw inputError(`There is still a difference of ${difference.toFixed(2)}`);
    await reconciliation.update({ status: 'finished', finishedAt: new Date(), finishedBy: userId }, { transaction });
    return { id };
  });

/** Drop one under way, or reopen the latest finished one so it can be corrected. The books do not change. */
const undoReconciliation = (tenantId, id) =>
  withTenantLock(tenantId, async (transaction) => {
    const reconciliation = await findReconciliation(tenantId, id, { transaction });
    if (reconciliation.status === 'open') {
      await BankClearedLine.destroy({ where: { tenantId, reconciliationId: id }, transaction });
      await reconciliation.destroy({ transaction });
      return { removed: true };
    }
    const last = await lastFinished(tenantId, reconciliation.accountId, transaction);
    if (last.id !== id) throw inputError('Undo the later reconciliations of this account first');
    if (await BankReconciliation.count({ where: { tenantId, accountId: reconciliation.accountId, status: 'open' }, transaction })) throw inputError('Finish or cancel the reconciliation under way first');
    await reconciliation.update({ status: 'open', finishedAt: null, finishedBy: null }, { transaction });
    return { reopened: true };
  });

module.exports = {
  NOT_MATCHED,
  KINDS,
  METHODS,
  refuseReconciled,
  getAccounts,
  addAccount,
  updateAccount,
  setMethods,
  getCategories,
  recordMoney,
  getRecorded,
  undoMoney,
  getBookLines,
  importStatement,
  undoImport,
  getStatementLines,
  matchLines,
  addFromLine,
  undoLine,
  excludeLine,
  startReconciliation,
  getReconciliation,
  listReconciliations,
  updateReconciliation,
  setCleared,
  finishReconciliation,
  undoReconciliation,
};
