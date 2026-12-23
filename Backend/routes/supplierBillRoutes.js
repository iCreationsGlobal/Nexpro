const express = require('express');
const controller = require('../controllers/supplierBillController');
const { protect, authorize } = require('../middleware/auth');
const { tenantContext } = require('../middleware/tenant');
const { shopContext } = require('../middleware/shopContext');
const { studioLocationContext } = require('../middleware/studioLocationContext');

const router = express.Router();

router.use(protect, tenantContext, shopContext, studioLocationContext, authorize('admin', 'manager'));

router.route('/').get(controller.getBills).post(controller.createBill);
router.get('/summary', controller.getSummary);
router.get('/deliveries', controller.getDeliveries);
router.get('/statement/:vendorId', controller.getStatement);
router.post('/payments', controller.payBills);
router.post('/payments/:id/void', controller.voidPayment);
router.route('/:id').get(controller.getBill).put(controller.updateBill);
router.post('/:id/void', controller.voidBill);

module.exports = router;
