const express = require('express');
const controller = require('../controllers/bankingController');
const { protect, authorize } = require('../middleware/auth');
const { tenantContext } = require('../middleware/tenant');
const { shopContext } = require('../middleware/shopContext');
const { studioLocationContext } = require('../middleware/studioLocationContext');
const { importFileUploader } = require('../middleware/upload');

const router = express.Router();

router.use(protect, tenantContext, shopContext, studioLocationContext, authorize('admin', 'manager'));

router.route('/accounts').get(controller.getAccounts).post(controller.addAccount);
router.put('/accounts/:id', controller.updateAccount);
router.get('/accounts/:id/book-lines', controller.getBookLines);
router.route('/accounts/:id/statement').get(controller.getStatementLines).post(importFileUploader.single('file'), controller.importStatement);
router.route('/accounts/:id/reconciliations').get(controller.listReconciliations).post(controller.startReconciliation);
router.put('/methods', controller.setMethods);
router.get('/categories', controller.getCategories);

router.route('/entries').get(controller.getRecorded).post(controller.recordMoney);
router.post('/entries/:id/undo', controller.undoMoney);

router.post('/imports/:id/undo', controller.undoImport);
router.post('/statement-lines/match', controller.matchLines);
router.post('/statement-lines/:id/add', controller.addFromLine);
router.post('/statement-lines/:id/undo', controller.undoLine);
router.post('/statement-lines/:id/exclude', controller.excludeLine);

router.route('/reconciliations/:id').get(controller.getReconciliation).put(controller.updateReconciliation);
router.post('/reconciliations/:id/clear', controller.setCleared);
router.post('/reconciliations/:id/finish', controller.finishReconciliation);
router.post('/reconciliations/:id/undo', controller.undoReconciliation);

module.exports = router;
