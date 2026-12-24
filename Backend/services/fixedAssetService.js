/**
 * Fixed assets: things kept and used for years. The cost sits on the balance sheet and is charged as
 * Depreciation in equal monthly amounts (straight line), from the month of purchase up to the month
 * before it is sold or thrown away.
 *
 * A month's charge is what is left to charge divided by the months left, so a changed life or end value
 * only affects months not charged yet, and the last month takes any rounding.
 */
const crypto = require('crypto');
const { QueryTypes } = require('sequelize');
const dayjs = require('dayjs');
const { sequelize } = require('../config/database');
const { Account, BankMatch, Equipment, FixedAsset } = require('../models');
const bookkeepingService = require('./bookkeepingService');
const bankingService = require('./bankingService');
const { sumByAccount } = require('./accountingReportService');

const { withTenantLock, postPlans, resolveAccounts, resolveExpenseAccount, linesFromNet, loadPosted, netByAccount } = bookkeepingService;

const DAY = 'YYYY-MM-DD';
const MONTH = 'YYYY-MM';
const MAX_AMOUNT = 99999999.99;
const MAX_YEARS = 100;
const ORIGINS = ['money', 'owned', 'expense'];
/** `years` is only a suggestion on the form. */
const KINDS = {
  vehicle: { account: 'Vehicles', years: 5 },
  equipment: { account: 'Equipment', years: 5 },
  computer: { account: 'Computers and Phones', years: 3 },
  furniture: { account: 'Furniture and Fittings', years: 5 },
  building: { account: 'Buildings', years: 20 },
  land: { account: 'Land', years: null },
  other: { account: 'Other Fixed Assets', years: 5 },
};
const SOURCE = { purchase: 'asset_purchase', depreciation: 'depreciation', disposal: 'asset_disposal' };
const WORN = { role: 'accumulatedDepreciation', code: 1590, name: 'Accumulated Depreciation', type: 'asset', category: 'Fixed Assets' };
const GAIN = { role: 'assetDisposal', code: 4800, name: 'Gain or Loss on Assets Sold', type: 'income', category: 'Other Income' };

const inputError = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });
const round2 = (value) => {
  const rounded = Math.round((Number(value) || 0) * 100) / 100;
  return rounded === 0 ? 0 : rounded;
};
const text = (value, max) => String(value ?? '').trim().slice(0, max) || null;
const today = () => dayjs().format(DAY);
const monthOf = (day) => String(day).slice(0, 7);
const monthsFrom = (from, to) => dayjs(`${to}-01`).diff(dayjs(`${from}-01`), 'month');
const lastCompleteMonth = () => dayjs().subtract(1, 'month').format(MONTH);
const previousMonth = (month) => dayjs(`${month}-01`).subtract(1, 'month').format(MONTH);
const monthEnd = (month) => dayjs(`${month}-01`).endOf('month').format(DAY);
const isUuid = (value) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(value || ''));
const parsePastDay = (value, name) => {
  const day = String(value || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || dayjs(day).format(DAY) !== day) throw inputError(`Choose the ${name}`);
  if (day > today()) throw inputError(`The ${name} is in the future`);
  if (day < '1950-01-01') throw inputError(`Check the ${name}`);
  return day;
};
/** Zero is allowed; blank counts as zero. */
const parseAmount = (value, name) => {
  const amount = round2(value);
  if (!Number.isFinite(Number(value ?? 0)) || amount < 0 || amount > MAX_AMOUNT) throw inputError(`Enter ${name} as a number, zero or more`);
  return amount;
};
/** Years, or null when it does not lose value. */
const parseLife = (years) => {
  if (years === null) return null;
  const months = Math.round(Number(years) * 12);
  if (!Number.isFinite(months) || months < 1 || Number(years) > MAX_YEARS) throw inputError(`Enter how many years it will last, up to ${MAX_YEARS}`);
  return months;
};

// ---------------------------------------------------------------------------------------------
// Accounts
// ---------------------------------------------------------------------------------------------

const ensureAccount = async (tenantId, accounts, tag, { code: startCode, ...spec }) => {
  const [key, value] = Object.entries(tag)[0];
  const found = accounts.find((account) => account.metadata?.[key] === value)
    || accounts.find((account) => account.type === spec.type && account.isActive !== false && account.name.trim().toLowerCase() === spec.name.toLowerCase());
  if (found) return found;
  const used = new Set(accounts.map((account) => account.code));
  let code = startCode;
  while (used.has(String(code))) code += 1;
  const [account] = await Account.findOrCreate({
    where: { tenantId, code: String(code) },
    // The value brought in is entered with the asset, so these are not asked for under opening balances.
    defaults: { tenantId, code: String(code), ...spec, isActive: true, metadata: { ...tag, hasOwnOpening: true } },
  });
  accounts.push(account);
  return account;
};

const loadContext = async (tenantId, kind = null) => {
  const { roles, accounts } = await resolveAccounts(tenantId);
  const money = await bookkeepingService.loadMoney(tenantId, { roles, accounts });
  const { role: wornRole, ...worn } = WORN;
  const { role: gainRole, ...gain } = GAIN;
  return {
    roles,
    accounts,
    ...money,
    cost: kind ? await ensureAccount(tenantId, accounts, { assetKind: kind }, { code: 1510, name: KINDS[kind].account, type: 'asset', category: 'Fixed Assets' }) : null,
    worn: await ensureAccount(tenantId, accounts, { systemRole: wornRole }, worn),
    gain: await ensureAccount(tenantId, accounts, { systemRole: gainRole }, gain),
    charge: await resolveExpenseAccount(tenantId, 'Depreciation', { roles, accounts }),
  };
};

const moneyAccountId = (context, id) => {
  const account = context.accounts.find((item) => item.id === id);
  if (!account || !context.moneyIds.has(id) || account.isActive === false) throw inputError('Choose an account');
  return id;
};

// ---------------------------------------------------------------------------------------------
// Depreciation
// ---------------------------------------------------------------------------------------------

/** What has been charged for each asset, by month. A month that was reversed is left out. */
const loadCharges = async (tenantId, assetIds, transaction) => {
  const charges = new Map(assetIds.map((id) => [id, new Map()]));
  if (!assetIds.length) return charges;
  const rows = await sequelize.query(
    `SELECT e."sourceId" AS id, e.metadata->>'period' AS period, SUM(l.credit) AS amount
     FROM journal_entries e JOIN journal_entry_lines l ON l."journalEntryId" = e.id
     WHERE e."tenantId" = :tenantId AND e.status = 'posted' AND e.source = :source AND e."sourceId" IN (:assetIds)
       AND COALESCE(e.metadata->>'kind', '') <> 'reversal'
     GROUP BY 1, 2`,
    { replacements: { tenantId, source: SOURCE.depreciation, assetIds }, type: QueryTypes.SELECT, transaction }
  );
  const reversed = await sequelize.query(
    `SELECT e."sourceId" AS id, e.metadata->>'period' AS period, SUM(l.credit) AS amount
     FROM journal_entries e JOIN journal_entry_lines l ON l."journalEntryId" = e.id
     WHERE e."tenantId" = :tenantId AND e.status = 'posted' AND e.source = :source AND e."sourceId" IN (:assetIds) AND e.metadata->>'kind' = 'reversal'
     GROUP BY 1, 2`,
    { replacements: { tenantId, source: SOURCE.depreciation, assetIds }, type: QueryTypes.SELECT, transaction }
  );
  rows.forEach((row) => charges.get(row.id).set(row.period, round2(row.amount)));
  reversed.forEach((row) => {
    const months = charges.get(row.id);
    const left = round2((months.get(row.period) || 0) - row.amount);
    if (left > 0) months.set(row.period, left);
    else months.delete(row.period);
  });
  return charges;
};

const totalOf = (months) => round2([...months.values()].reduce((sum, amount) => sum + amount, 0));

/** The charge for one month, given what has been charged so far. */
const chargeFor = (asset, month, charged) => {
  if (!asset.lifeMonths) return 0;
  const left = round2(asset.cost - asset.salvageValue - charged);
  if (left <= 0) return 0;
  const monthsLeft = Math.max(1, asset.lifeMonths - monthsFrom(monthOf(asset.purchaseDate), month));
  return Math.min(left, round2(left / monthsLeft));
};

/** The months to charge up to `through`, with their amounts. */
const planCharges = (asset, months, through) => {
  const due = [];
  let charged = round2(Number(asset.openingDepreciation) + totalOf(months));
  for (let month = monthOf(asset.booksDate); month <= through; month = dayjs(`${month}-01`).add(1, 'month').format(MONTH)) {
    if (months.has(month)) continue;
    const amount = chargeFor(asset, month, charged);
    if (!amount) break;
    due.push({ month, amount });
    charged = round2(charged + amount);
  }
  return due;
};

/** Charge every month due on these assets. `context` is from `loadContext`. */
const chargeAssets = async (tenantId, assets, context, { through, userId, transaction }) => {
  const charges = await loadCharges(tenantId, assets.map((asset) => asset.id), transaction);
  const plans = assets.flatMap((asset) => planCharges(asset, charges.get(asset.id), through).map(({ month, amount }) => ({
    source: SOURCE.depreciation,
    sourceId: asset.id,
    description: `Depreciation for ${dayjs(`${month}-01`).format('MMMM YYYY')}: ${asset.name}`,
    entryDate: monthEnd(month),
    metadata: { assetId: asset.id, period: month },
    lines: linesFromNet([[context.charge.id, amount], [context.worn.id, -amount]], asset.name),
  })));
  await postPlans(tenantId, plans, { userId, moveIfClosed: true, transaction });
  return plans.length;
};

/** Charge every month that has ended. Safe to call any number of times. */
const postDepreciation = async (tenantId, { userId = null } = {}) => {
  const where = { tenantId, status: 'active' };
  if (!(await FixedAsset.count({ where }))) return { posted: 0 };
  const context = await loadContext(tenantId);
  return withTenantLock(tenantId, async (transaction) => {
    const assets = await FixedAsset.findAll({ where, transaction, order: [['createdAt', 'ASC']] });
    return { posted: await chargeAssets(tenantId, assets, context, { through: lastCompleteMonth(), userId, transaction }) };
  });
};

/** Every business with assets, one after the other. One that fails does not stop the rest. */
const postAllDepreciation = async () => {
  const rows = await FixedAsset.findAll({ where: { status: 'active' }, attributes: ['tenantId'], group: ['tenantId'], raw: true });
  for (const { tenantId } of rows) {
    try {
      // eslint-disable-next-line no-await-in-loop
      await postDepreciation(tenantId);
    } catch (error) {
      console.error('[FixedAssets] Could not charge depreciation:', { tenantId, error: error?.message || error });
    }
  }
};

// ---------------------------------------------------------------------------------------------
// Taking entries back
// ---------------------------------------------------------------------------------------------

/**
 * Reverse journals on the dates they were posted, or the first open day when that month is closed.
 * Refused when the money side was matched or reconciled in Banking.
 */
const takeBack = async (tenantId, journals, { userId, transaction }) => {
  const groups = new Map();
  journals.forEach((journal) => {
    const key = [journal.source, journal.sourceId, journal.metadata?.period || ''].join('|');
    groups.set(key, [...(groups.get(key) || []), journal]);
  });
  const plans = [];
  const lineIds = [];
  groups.forEach((group) => {
    const first = group.find((journal) => journal.metadata?.kind !== 'reversal');
    const description = `Reversal of ${first?.description || 'entry'}`;
    const lines = linesFromNet([...netByAccount(group)].map(([id, amount]) => [id, -amount]), description);
    if (!lines.length) return;
    lineIds.push(...group.flatMap((journal) => journal.lines.map((line) => line.id)));
    const { documentDate, ...metadata } = first.metadata || {};
    plans.push({ source: first.source, sourceId: first.sourceId, description, entryDate: first.entryDate, metadata: { ...metadata, kind: 'reversal' }, lines });
  });
  if (!plans.length) return;
  await bankingService.refuseReconciled(tenantId, lineIds, transaction);
  if (await BankMatch.count({ where: { tenantId, journalEntryLineId: lineIds }, transaction })) {
    throw inputError('The money for this is matched to a bank statement. Undo the match in Banking first');
  }
  await postPlans(tenantId, plans, { userId, moveIfClosed: true, transaction });
};

// ---------------------------------------------------------------------------------------------
// Adding, changing, selling
// ---------------------------------------------------------------------------------------------

const findAsset = async (tenantId, id, transaction = null) => {
  const asset = isUuid(id) && await FixedAsset.findOne({ where: { tenantId, id }, ...(transaction ? { transaction, lock: transaction.LOCK.UPDATE } : {}) });
  if (!asset) throw inputError('Asset not found', 404);
  return asset;
};

const readName = (value) => {
  const name = text(value, 150);
  if (!name) throw inputError('Enter a name');
  return name;
};

/**
 * @param {{ name, kind, purchaseDate, cost, salvageValue?, lifeYears: number|null, origin: 'money'|'owned'|'expense', accountId?, booksDate?, openingDepreciation?, equipmentId?, notes? }} input
 */
const addAsset = async (tenantId, input, { userId = null } = {}) => {
  if (!Object.hasOwn(KINDS, input.kind)) throw inputError('Choose what kind of asset it is');
  if (!ORIGINS.includes(input.origin)) throw inputError('Choose how it was paid for');
  const purchaseDate = parsePastDay(input.purchaseDate, 'purchase date');
  const cost = parseAmount(input.cost, 'the cost');
  if (!cost) throw inputError('Enter what it cost');
  const salvageValue = parseAmount(input.salvageValue, 'the value at the end');
  if (salvageValue > cost) throw inputError('The value at the end cannot be more than the cost');
  const isOwned = input.origin === 'owned';
  const booksDate = isOwned ? parsePastDay(input.booksDate, 'date to count it from') : purchaseDate;
  if (booksDate < purchaseDate) throw inputError('It cannot count from before it was bought');
  const values = {
    tenantId,
    name: readName(input.name),
    kind: input.kind,
    notes: text(input.notes, 2000),
    purchaseDate,
    booksDate,
    origin: input.origin,
    cost,
    salvageValue,
    lifeMonths: parseLife(input.lifeYears),
    createdBy: userId,
  };
  const blank = input.openingDepreciation === undefined || input.openingDepreciation === null || input.openingDepreciation === '';
  values.openingDepreciation = !isOwned ? 0 : blank
    ? round2(planCharges({ ...values, booksDate: purchaseDate, openingDepreciation: 0 }, new Map(), previousMonth(monthOf(booksDate))).reduce((sum, item) => sum + item.amount, 0))
    : parseAmount(input.openingDepreciation, 'the value already lost');
  if (values.openingDepreciation > round2(cost - salvageValue)) throw inputError('The value already lost cannot be more than the cost less the value at the end');

  const context = await loadContext(tenantId, input.kind);
  const from = [];
  if (input.origin === 'money') from.push([moneyAccountId(context, input.accountId), -cost]);
  if (isOwned) from.push([context.worn.id, -values.openingDepreciation], [context.roles.openingEquity.id, -round2(cost - values.openingDepreciation)]);
  if (input.origin === 'expense') {
    const account = context.accounts.find((item) => item.id === input.accountId && item.type === 'expense' && item.id !== context.charge.id);
    if (!account) throw inputError('Choose the expense it was entered under');
    const [row] = await sumByAccount(tenantId, { accountId: account.id });
    const recorded = row ? round2(row.debit - row.credit) : 0;
    if (recorded < cost) throw inputError(`Only ${recorded.toFixed(2)} is recorded under ${account.name}. Check the expense, or choose how it was paid for instead`);
    from.push([account.id, -cost]);
  }

  return withTenantLock(tenantId, async (transaction) => {
    if (input.equipmentId) {
      const item = isUuid(input.equipmentId) && await Equipment.findOne({ where: { tenantId, id: input.equipmentId }, transaction });
      if (!item) throw inputError('That item is no longer on the Equipment page');
      if (await FixedAsset.count({ where: { tenantId, equipmentId: item.id }, transaction })) throw inputError(`${item.name} has already been added`, 409);
      values.equipmentId = item.id;
    }
    const asset = await FixedAsset.create({ ...values, costAccountId: context.cost.id }, { transaction });
    await postPlans(tenantId, [{
      source: SOURCE.purchase,
      sourceId: asset.id,
      description: `${isOwned ? 'Already owned' : 'Bought'}: ${asset.name}`,
      entryDate: booksDate,
      metadata: { assetId: asset.id },
      lines: linesFromNet([[context.cost.id, cost], ...from], asset.name),
    }], { userId, moveIfClosed: true, transaction });
    await chargeAssets(tenantId, [asset], context, { through: lastCompleteMonth(), userId, transaction });
    return { id: asset.id };
  });
};

/** Changes to the life or end value apply to months not charged yet. */
const updateAsset = async (tenantId, id, input) =>
  withTenantLock(tenantId, async (transaction) => {
    const asset = await findAsset(tenantId, id, transaction);
    const values = {};
    if ('name' in input) values.name = readName(input.name);
    if ('notes' in input) values.notes = text(input.notes, 2000);
    if (asset.status === 'active') {
      if ('salvageValue' in input) values.salvageValue = parseAmount(input.salvageValue, 'the value at the end');
      if (values.salvageValue > Number(asset.cost)) throw inputError('The value at the end cannot be more than the cost');
      if ('lifeYears' in input) values.lifeMonths = parseLife(input.lifeYears);
    }
    await asset.update(values, { transaction });
    return { id: asset.id };
  });

/**
 * Record that it was sold or thrown away. What it was worth in the books comes off, and any difference
 * from the money received is a gain or a loss.
 * @param {{ type: 'sold'|'scrapped', date, proceeds?, accountId? }} input
 */
const disposeAsset = async (tenantId, id, input, { userId = null } = {}) => {
  if (!['sold', 'scrapped'].includes(input.type)) throw inputError('Choose whether it was sold or thrown away');
  const date = parsePastDay(input.date, 'date');
  const proceeds = input.type === 'sold' ? parseAmount(input.proceeds, 'what you got for it') : 0;
  if (input.type === 'sold' && !proceeds) throw inputError('Enter what you got for it');
  const context = await loadContext(tenantId);
  const money = proceeds ? moneyAccountId(context, input.accountId) : null;

  return withTenantLock(tenantId, async (transaction) => {
    const asset = await findAsset(tenantId, id, transaction);
    if (asset.status !== 'active') throw inputError(`${asset.name} is already marked as ${asset.status === 'sold' ? 'sold' : 'thrown away'}`, 409);
    if (date < asset.booksDate) throw inputError(`Choose a date on or after ${dayjs(asset.booksDate).format('D MMM YYYY')}`);

    // Charge the months before it went, and take back any charged since.
    const month = monthOf(date);
    const last = previousMonth(month);
    await chargeAssets(tenantId, [asset], context, { through: last < lastCompleteMonth() ? last : lastCompleteMonth(), userId, transaction });
    const charged = await loadPosted(tenantId, [{ source: SOURCE.depreciation, sourceId: asset.id }], transaction);
    await takeBack(tenantId, charged.filter((journal) => journal.metadata?.period >= month), { userId, transaction });

    const months = (await loadCharges(tenantId, [asset.id], transaction)).get(asset.id);
    const worn = round2(Number(asset.openingDepreciation) + totalOf(months));
    const cost = Number(asset.cost);
    const gain = round2(proceeds - (cost - worn));
    const disposalId = crypto.randomUUID();
    const lines = linesFromNet([[money, proceeds], [context.worn.id, worn], [asset.costAccountId, -cost], [context.gain.id, -gain]], asset.name);
    await postPlans(tenantId, [{
      source: SOURCE.disposal,
      sourceId: disposalId,
      description: `${input.type === 'sold' ? 'Sold' : 'Thrown away'}: ${asset.name}`,
      entryDate: date,
      metadata: { assetId: asset.id },
      lines,
    }], { userId, moveIfClosed: true, transaction });
    await asset.update({ status: input.type, disposalId, disposalDate: date, proceeds, disposalGain: gain }, { transaction });
    if (asset.equipmentId) {
      await Equipment.update({ status: input.type === 'sold' ? 'sold' : 'disposed' }, { where: { tenantId, id: asset.equipmentId }, transaction });
    }
    return { id: asset.id, gain };
  });
};

/** Put back something marked as sold or thrown away by mistake. */
const undoDisposal = async (tenantId, id, { userId = null } = {}) => {
  const context = await loadContext(tenantId);
  return withTenantLock(tenantId, async (transaction) => {
    const asset = await findAsset(tenantId, id, transaction);
    if (asset.status === 'active') throw inputError(`${asset.name} is still in use`);
    await takeBack(tenantId, await loadPosted(tenantId, [{ source: SOURCE.disposal, sourceId: asset.disposalId }], transaction), { userId, transaction });
    await asset.update({ status: 'active', disposalId: null, disposalDate: null, proceeds: null, disposalGain: null }, { transaction });
    await chargeAssets(tenantId, [asset], context, { through: lastCompleteMonth(), userId, transaction });
    if (asset.equipmentId) await Equipment.update({ status: 'active' }, { where: { tenantId, id: asset.equipmentId }, transaction });
    return { id: asset.id };
  });
};

/** Remove something entered by mistake, with everything it put in the books. */
const deleteAsset = (tenantId, id, { userId = null } = {}) =>
  withTenantLock(tenantId, async (transaction) => {
    const asset = await findAsset(tenantId, id, transaction);
    const journals = await loadPosted(tenantId, [
      { source: SOURCE.purchase, sourceId: asset.id },
      { source: SOURCE.depreciation, sourceId: asset.id },
      ...(asset.disposalId ? [{ source: SOURCE.disposal, sourceId: asset.disposalId }] : []),
    ], transaction);
    await takeBack(tenantId, journals, { userId, transaction });
    await asset.destroy({ transaction });
    return { deleted: true };
  });

// ---------------------------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------------------------

const present = (asset, months) => {
  const row = asset.get({ plain: true });
  const cost = round2(row.cost);
  const worn = round2(Number(row.openingDepreciation) + totalOf(months));
  const isActive = row.status === 'active';
  const [next] = isActive ? planCharges(asset, months, dayjs().format(MONTH)) : [];
  return {
    id: row.id,
    name: row.name,
    kind: row.kind,
    notes: row.notes,
    origin: row.origin,
    status: row.status,
    purchaseDate: row.purchaseDate,
    booksDate: row.booksDate,
    cost,
    salvageValue: round2(row.salvageValue),
    lifeYears: row.lifeMonths ? round2(row.lifeMonths / 12) : null,
    openingDepreciation: round2(row.openingDepreciation),
    depreciation: worn,
    value: isActive ? round2(cost - worn) : 0,
    monthlyCharge: next?.amount || 0,
    /** The month its value reaches the end value. */
    endsIn: isActive && row.lifeMonths && next ? dayjs(row.purchaseDate).startOf('month').add(row.lifeMonths - 1, 'month').format(MONTH) : null,
    disposalDate: row.disposalDate,
    proceeds: row.proceeds === null ? null : round2(row.proceeds),
    disposalGain: row.disposalGain === null ? null : round2(row.disposalGain),
  };
};

const listAssets = async (tenantId) => {
  const found = await FixedAsset.findAll({ where: { tenantId }, order: [['purchaseDate', 'DESC'], ['name', 'ASC']] });
  const charges = await loadCharges(tenantId, found.map((asset) => asset.id));
  const assets = found.map((asset) => present(asset, charges.get(asset.id)));
  const active = assets.filter((asset) => asset.status === 'active');
  const sum = (key) => round2(active.reduce((total, asset) => total + asset[key], 0));
  return { assets, totals: { cost: sum('cost'), depreciation: sum('depreciation'), value: sum('value'), monthlyCharge: sum('monthlyCharge') } };
};

/** One asset, with what it has put in the books, latest first. */
const getAsset = async (tenantId, id) => {
  const asset = await findAsset(tenantId, id);
  const charges = await loadCharges(tenantId, [asset.id]);
  const entries = await sequelize.query(
    `SELECT e.id, e."entryDate"::text AS date, e.description, e.source,
       (SELECT SUM(l.debit) FROM journal_entry_lines l WHERE l."journalEntryId" = e.id) AS amount
     FROM journal_entries e
     WHERE e."tenantId" = :tenantId AND e.status = 'posted' AND e.source IN (:sources) AND e.metadata->>'assetId' = :id
     ORDER BY e."entryDate" DESC, e."createdAt" DESC`,
    { replacements: { tenantId, id: asset.id, sources: Object.values(SOURCE) }, type: QueryTypes.SELECT }
  );
  return { ...present(asset, charges.get(asset.id)), entries: entries.map((entry) => ({ ...entry, amount: round2(entry.amount) })) };
};

/** What the form needs: accounts to choose from, and items on the Equipment page not added yet. */
const getOptions = async (tenantId) => {
  const { roles, accounts, moneyIds } = await loadContext(tenantId);
  const [equipment, added] = await Promise.all([
    Equipment.findAll({ where: { tenantId, status: 'active', isActive: true }, attributes: ['id', 'name', 'purchaseDate', 'purchaseValue'], order: [['name', 'ASC']], raw: true }),
    FixedAsset.findAll({ where: { tenantId }, attributes: ['equipmentId'], raw: true }),
  ]);
  const addedIds = new Set(added.map((row) => row.equipmentId));
  const option = ({ id, name }) => ({ id, name });
  const usable = accounts.filter((account) => account.isActive !== false);
  return {
    kinds: Object.entries(KINDS).map(([key, { years }]) => ({ key, years })),
    money: usable.filter((account) => moneyIds.has(account.id)).map(option),
    expenses: usable.filter((account) => account.type === 'expense' && account.name !== 'Depreciation' && account.id !== roles.cogs.id).map(option).sort((a, b) => a.name.localeCompare(b.name)),
    equipment: equipment.filter((item) => !addedIds.has(item.id)).map((item) => ({ id: item.id, name: item.name, purchaseDate: item.purchaseDate, cost: round2(item.purchaseValue) })),
  };
};

module.exports = {
  KINDS,
  addAsset,
  updateAsset,
  disposeAsset,
  undoDisposal,
  deleteAsset,
  listAssets,
  getAsset,
  getOptions,
  postDepreciation,
  postAllDepreciation,
};
