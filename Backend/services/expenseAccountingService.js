const bookkeepingService = require('./bookkeepingService');

/**
 * Post an approved expense to its category's account, against cash when paid or Accounts Payable when not.
 * @param {Object} expense
 * @param {string} [userId]
 * @returns {Promise<Object|null>} the first journal posted, or null when the books were up to date
 */
const createExpenseJournal = async (expense, userId = null) => {
  if (!expense?.id || !expense.tenantId) return null;
  const { posted } = await bookkeepingService.syncExpense(expense.tenantId, expense.id, { userId });
  return posted[0] || null;
};

module.exports = {
  createExpenseJournal
};
