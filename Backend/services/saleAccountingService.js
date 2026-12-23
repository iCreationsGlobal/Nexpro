const bookkeepingService = require('./bookkeepingService');

/**
 * Post a sale: revenue, VAT, money received or owed, and cost of sales. Posts only what is missing.
 * @param {string} tenantId
 * @param {string} saleId
 * @param {string} [userId]
 * @returns {Promise<Object|null>} the first journal posted, or null when the books were up to date
 */
const createSaleRevenueJournal = async (tenantId, saleId, userId = null) => {
  if (!tenantId || !saleId) return null;
  const { posted } = await bookkeepingService.syncSale(tenantId, { saleId }, { userId });
  return posted[0] || null;
};

module.exports = {
  createSaleRevenueJournal,
  // Cost of sales is posted by the same sync, so callers may use either.
  createSaleCogsJournal: createSaleRevenueJournal
};
