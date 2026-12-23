const supplierBillService = require('../services/supplierBillService');
const { applyScopedFilters, attachScopedToPayload } = require('../utils/shopUtils');
const { getPagination } = require('../utils/paginationUtils');
const { invalidateAfterMutation, invalidateExpenseStatsCache } = require('../middleware/cache');

const contextOf = (req) => ({
  userId: req.user?.id || null,
  scope: applyScopedFilters(req, {}),
  vendorScope: applyScopedFilters(req, {}),
});

const handle = (load, { status = 200, changes = false } = {}) => async (req, res, next) => {
  try {
    const data = await load(req, contextOf(req));
    if (changes) {
      // Cost lines are expenses, so dashboards and expense totals change too.
      invalidateAfterMutation(req.tenantId);
      invalidateExpenseStatsCache(req.tenantId);
    }
    res.status(status).json({ success: true, data });
  } catch (error) {
    if (error.statusCode && error.statusCode < 500) return res.status(error.statusCode).json({ success: false, message: error.message });
    next(error);
  }
};
const change = { changes: true };

// All routes are under /api/supplier-bills and for admins and managers.
exports.getBills = async (req, res, next) => {
  try {
    const { page, limit, offset } = getPagination(req, { defaultPageSize: 20 });
    const { rows, count } = await supplierBillService.listBills(req.tenantId, req.query, { limit, offset, ...contextOf(req) });
    res.status(200).json({ success: true, count, pagination: { page, limit, totalPages: Math.ceil(count / limit) }, data: rows });
  } catch (error) {
    if (error.statusCode && error.statusCode < 500) return res.status(error.statusCode).json({ success: false, message: error.message });
    next(error);
  }
};
exports.getSummary = handle((req, context) => supplierBillService.getSummary(req.tenantId, context));
exports.getDeliveries = handle((req) => supplierBillService.getUnbilledDeliveries(req.tenantId));
exports.getStatement = handle((req, context) => supplierBillService.getStatement(req.tenantId, req.params.vendorId, req.query, context));
exports.getBill = handle((req, context) => supplierBillService.getBill(req.tenantId, req.params.id, context));
exports.createBill = handle(
  (req, context) => supplierBillService.createBill(req.tenantId, req.body || {}, { ...context, branch: attachScopedToPayload(req, {}) }),
  { status: 201, changes: true },
);
exports.updateBill = handle((req, context) => supplierBillService.updateBill(req.tenantId, req.params.id, req.body || {}, context), change);
exports.voidBill = handle((req, context) => supplierBillService.voidBill(req.tenantId, req.params.id, context), change);
exports.payBills = handle((req, context) => supplierBillService.payBills(req.tenantId, req.body || {}, context), { status: 201, changes: true });
exports.voidPayment = handle((req, context) => supplierBillService.voidPayment(req.tenantId, req.params.id, context), change);
