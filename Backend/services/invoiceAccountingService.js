const bookkeepingService = require('./bookkeepingService');

/**
 * Post money received on an invoice. The amount comes from the invoice, so it can't post twice.
 * @returns {Promise<Object|null>} the first journal posted, or null when the books were up to date
 */
const createInvoicePaymentJournal = async ({
  invoice,
  paymentDate = null,
  paymentMethod = null,
  referenceNumber = null,
  metadata = {},
  userId = null
}) => {
  if (!invoice?.id) {
    throw new Error('Invoice is required to create payment journal entry');
  }
  const { posted } = await bookkeepingService.syncSale(invoice.tenantId, { invoiceId: invoice.id }, {
    userId,
    paymentDate,
    paymentMethod,
    metadata: { ...metadata, paymentMethod, referenceNumber }
  });
  return posted[0] || null;
};

/**
 * Post an invoice: revenue, VAT and what the customer owes. An invoice made from a sale shares that
 * sale's posting, so revenue counts once.
 * @param {Object} invoice
 * @param {string} [userId]
 * @returns {Promise<Object|null>} the first journal posted, or null when the books were up to date
 */
const createInvoiceRevenueJournal = async (invoice, userId = null) => {
  if (!invoice?.id) return null;
  const { posted } = await bookkeepingService.syncSale(invoice.tenantId, { invoiceId: invoice.id }, { userId });
  return posted[0] || null;
};

module.exports = {
  createInvoicePaymentJournal,
  createInvoiceRevenueJournal
};
