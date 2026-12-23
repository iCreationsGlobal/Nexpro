import api from './api';
import { buildScopedQueryString } from '../utils/shopScope';

const withQuery = (path, params) => {
  const query = buildScopedQueryString(params);
  return query ? `${path}?${query}` : path;
};

/** Supplier bills. Lists follow the branch chosen in the branch switcher, like expenses do. */
const supplierBillService = {
  list: (params = {}) => api.get(withQuery('/supplier-bills', params)),
  getSummary: () => api.get(withQuery('/supplier-bills/summary', {})),
  getDeliveries: () => api.get('/supplier-bills/deliveries'),
  getStatement: (vendorId, params) => api.get(withQuery(`/supplier-bills/statement/${vendorId}`, params)),
  getById: (id) => api.get(`/supplier-bills/${id}`),
  create: (payload) => api.post('/supplier-bills', payload),
  update: (id, payload) => api.put(`/supplier-bills/${id}`, payload),
  cancel: (id) => api.post(`/supplier-bills/${id}/void`),
  pay: (payload) => api.post('/supplier-bills/payments', payload),
  cancelPayment: (id) => api.post(`/supplier-bills/payments/${id}/void`),
};

export default supplierBillService;
