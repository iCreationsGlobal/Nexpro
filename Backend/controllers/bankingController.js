const bankingService = require('../services/bankingService');
const { attachScopedToPayload } = require('../utils/shopUtils');
const { getPagination } = require('../utils/paginationUtils');
const { invalidateAfterMutation, invalidateExpenseStatsCache } = require('../middleware/cache');

const handle = (load, { status = 200, changesExpenses = false } = {}) => async (req, res, next) => {
  try {
    const data = await load(req, { userId: req.user?.id || null, branch: changesExpenses ? attachScopedToPayload(req, {}) : {} });
    if (changesExpenses) {
      invalidateAfterMutation(req.tenantId);
      invalidateExpenseStatsCache(req.tenantId);
    }
    res.status(status).json({ success: true, data });
  } catch (error) {
    if (error.statusCode && error.statusCode < 500) return res.status(error.statusCode).json({ success: false, message: error.message });
    next(error);
  }
};
const changes = { changesExpenses: true };

const readMapping = (value) => {
  if (!value) return null;
  try {
    return typeof value === 'string' ? JSON.parse(value) : value;
  } catch {
    throw Object.assign(new Error('The chosen columns could not be read'), { statusCode: 400 });
  }
};

// All routes are under /api/banking and for admins and managers.
exports.getAccounts = handle((req) => bankingService.getAccounts(req.tenantId));
exports.addAccount = handle((req, context) => bankingService.addAccount(req.tenantId, req.body || {}, context), { status: 201 });
exports.updateAccount = handle((req) => bankingService.updateAccount(req.tenantId, req.params.id, req.body || {}));
exports.setMethods = handle((req) => bankingService.setMethods(req.tenantId, req.body?.methods));
exports.getCategories = handle((req) => bankingService.getCategories(req.tenantId));
exports.getRecorded = handle((req) => bankingService.getRecorded(req.tenantId));
exports.recordMoney = handle((req, context) => bankingService.recordMoney(req.tenantId, req.body || {}, context), { status: 201, ...changes });
exports.undoMoney = handle((req, context) => bankingService.undoMoney(req.tenantId, req.params.id, context), changes);

exports.getBookLines = handle((req) => bankingService.getBookLines(req.tenantId, req.params.id, req.query));
exports.getStatementLines = handle((req) => {
  const { limit, offset } = getPagination(req, { defaultPageSize: 50 });
  return bankingService.getStatementLines(req.tenantId, req.params.id, req.query, { limit, offset });
});
exports.importStatement = handle((req, context) => {
  if (!req.file?.buffer) throw Object.assign(new Error('Choose a CSV or Excel (.xlsx) file'), { statusCode: 400 });
  return bankingService.importStatement(req.tenantId, req.params.id, {
    buffer: req.file.buffer, fileName: req.file.originalname, mapping: readMapping(req.body?.mapping), commit: req.body?.commit === 'true',
  }, context);
});
exports.undoImport = handle((req) => bankingService.undoImport(req.tenantId, req.params.id));
exports.matchLines = handle((req) => bankingService.matchLines(req.tenantId, req.body?.matches));
exports.addFromLine = handle((req, context) => bankingService.addFromLine(req.tenantId, req.params.id, req.body || {}, context), changes);
exports.undoLine = handle((req, context) => bankingService.undoLine(req.tenantId, req.params.id, context), changes);
exports.excludeLine = handle((req) => bankingService.excludeLine(req.tenantId, req.params.id));

exports.listReconciliations = handle((req) => bankingService.listReconciliations(req.tenantId, req.params.id));
exports.startReconciliation = handle((req, context) => bankingService.startReconciliation(req.tenantId, req.params.id, req.body || {}, context), { status: 201 });
exports.getReconciliation = handle((req) => bankingService.getReconciliation(req.tenantId, req.params.id));
exports.updateReconciliation = handle((req) => bankingService.updateReconciliation(req.tenantId, req.params.id, req.body || {}));
exports.setCleared = handle((req) => bankingService.setCleared(req.tenantId, req.params.id, req.body || {}));
exports.finishReconciliation = handle((req, context) => bankingService.finishReconciliation(req.tenantId, req.params.id, context));
exports.undoReconciliation = handle((req) => bankingService.undoReconciliation(req.tenantId, req.params.id));
