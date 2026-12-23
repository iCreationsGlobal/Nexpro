/**
 * The date the books are closed up to. Nothing may be posted, changed or removed on or before it.
 *
 * Entries the app posts by itself (a late sale, payment, expense or bill) go on the first open day and
 * keep their real date in `metadata.documentDate`. Entries people type in for a closed date are refused.
 */
const dayjs = require('dayjs');
const { Setting } = require('../models');

const CLOSING_SETTING_KEY = 'booksClosing';
const DAY = 'YYYY-MM-DD';

/** Last closed day (YYYY-MM-DD), or null. Give a transaction to hold off a closing until it ends. */
const getClosedThrough = async (tenantId, transaction = null) => {
  const setting = await Setting.findOne({
    where: { tenantId, key: CLOSING_SETTING_KEY },
    ...(transaction ? { transaction, lock: transaction.LOCK?.SHARE } : {}),
  });
  return setting?.value?.closedThrough || null;
};

const firstOpenDay = (closedThrough) => dayjs(closedThrough).add(1, 'day').format(DAY);
const isClosed = (date, closedThrough) => !!closedThrough && dayjs(date).format(DAY) <= closedThrough;
/** The date an entry is posted on: its own, or the first open day when that month is closed. */
const postingDate = (date, closedThrough) => (isClosed(date, closedThrough) ? firstOpenDay(closedThrough) : dayjs(date).format(DAY));

const closedError = (closedThrough, advice = 'Use a later date, or reopen the month in Accounting, Month End') =>
  Object.assign(new Error(`The books are closed up to ${dayjs(closedThrough).format('D MMMM YYYY')}. ${advice}`), {
    statusCode: 400,
    errorCode: 'BOOKS_CLOSED',
  });

module.exports = { CLOSING_SETTING_KEY, getClosedThrough, firstOpenDay, isClosed, postingDate, closedError };
