jest.mock('../../../config/database', () => ({
  sequelize: {
    fn: jest.fn((name, ...args) => ({ fn: name, args })),
    col: jest.fn((name) => ({ col: name })),
    where: jest.fn((left, right) => ({ left, right })),
  },
}));

jest.mock('../../../models', () => ({
  Customer: {
    create: jest.fn(),
    findOne: jest.fn(),
    findAndCountAll: jest.fn(),
  },
  Job: {},
  CustomerActivity: {},
  User: {},
}));

jest.mock('../../../utils/tenantUtils', () => ({
  applyTenantFilter: jest.fn((_tenantId, where) => where),
  sanitizePayload: jest.fn((body) => ({ ...body })),
}));

jest.mock('../../../utils/studioLocationUtils', () => ({
  applyStudioLocationFilter: jest.fn((_req, where) => where),
}));

jest.mock('../../../utils/shopUtils', () => ({
  applyShopReadFilter: jest.fn((_req, where) => where),
  attachScopedToPayload: jest.fn((_req, payload) => ({
    ...payload,
    studioLocationId: _req.studioLocationFilterId || null,
    shopId: _req.shopFilterId || null,
  })),
  assertShopRecordAccess: jest.fn(),
  getShopReadSqlFragment: jest.fn(() => ({ sql: '', replacements: {} })),
}));

jest.mock('../../../utils/paginationUtils', () => ({
  getPagination: jest.fn(),
}));

jest.mock('../../../middleware/cache', () => ({
  invalidateCustomerListCache: jest.fn(),
}));

jest.mock('../../../utils/customerUniquenessUtils', () => ({
  assertCustomerContactUnique: jest.fn(),
}));

jest.mock('../../../services/businessEvents', () => ({
  emitBusinessEvent: jest.fn(),
}));

const { Customer } = require('../../../models');
const { assertCustomerContactUnique } = require('../../../utils/customerUniquenessUtils');
const { attachScopedToPayload } = require('../../../utils/shopUtils');
const { getPagination } = require('../../../utils/paginationUtils');
const { Op } = require('sequelize');
const { emitBusinessEvent } = require('../../../services/businessEvents');
const customerController = require('../../../controllers/customerController');

describe('customerController createCustomer', () => {
  const mockRes = () => {
    const res = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
  };

  beforeEach(() => {
    jest.clearAllMocks();
    assertCustomerContactUnique.mockResolvedValue(undefined);
    Customer.create.mockResolvedValue({ id: 'cust-1', name: 'Jane', phone: '+233244123456' });
  });

  it('creates customer in studio B when same phone exists in studio A', async () => {
    const req = {
      tenantId: 'tenant-1',
      studioLocationScoped: true,
      studioLocationFilterId: 'studio-b',
      body: { name: 'Jane', phone: '0244123456' },
    };
    const res = mockRes();
    const next = jest.fn();

    await customerController.createCustomer(req, res, next);

    expect(assertCustomerContactUnique).toHaveBeenCalledWith(req, {
      phone: '0244123456',
      email: undefined,
    });
    expect(attachScopedToPayload).toHaveBeenCalled();
    expect(Customer.create).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-1',
        phone: '0244123456',
        studioLocationId: 'studio-b',
      })
    );
    expect(res.status).toHaveBeenCalledWith(201);
    expect(emitBusinessEvent).toHaveBeenCalledWith('tenant-1', 'customer.created', { customerId: 'cust-1' });
    expect(next).not.toHaveBeenCalled();
  });

  it('forwards duplicate phone errors from uniqueness check', async () => {
    const dupErr = new Error('Phone number already exists');
    dupErr.statusCode = 400;
    assertCustomerContactUnique.mockRejectedValue(dupErr);

    const req = {
      tenantId: 'tenant-1',
      studioLocationScoped: true,
      studioLocationFilterId: 'studio-a',
      body: { name: 'Jane', phone: '0244123456' },
    };
    const res = mockRes();
    const next = jest.fn();

    await customerController.createCustomer(req, res, next);

    expect(Customer.create).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledWith(dupErr);
  });

  it('normalizes dateOfBirth to fixed-year day+month on create', async () => {
    const req = {
      tenantId: 'tenant-1',
      body: { name: 'Kojo', dateOfBirth: '1990-07-15' },
    };
    const res = mockRes();
    const next = jest.fn();

    await customerController.createCustomer(req, res, next);

    expect(Customer.create).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: 'tenant-1',
        name: 'Kojo',
        dateOfBirth: '2000-07-15',
      })
    );
    expect(next).not.toHaveBeenCalled();
  });
});

describe('customerController getCustomers search', () => {
  const run = async (search) => {
    getPagination.mockReturnValue({ page: 1, limit: 20, offset: 0 });
    Customer.findAndCountAll.mockResolvedValue({ count: 0, rows: [] });
    const res = { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() };
    const next = jest.fn();
    await customerController.getCustomers({ tenantId: 'tenant-1', query: { search } }, res, next);
    expect(next).not.toHaveBeenCalled();
    const { where } = Customer.findAndCountAll.mock.calls[0][0];
    return where[Op.and][1][Op.or];
  };

  beforeEach(() => jest.clearAllMocks());

  it('finds a phone saved with the country code when searched with a leading 0', async () => {
    const matches = await run('0244 123 456');

    expect(matches).toContainEqual({ phone: { [Op.iLike]: '%0244 123 456%' } });
    expect(matches).toContainEqual({
      left: { fn: 'regexp_replace', args: [{ col: 'phone' }, '[^0-9]', '', 'g'] },
      right: { [Op.like]: '%244123456%' },
    });
  });

  it('searches names without the phone digits match', async () => {
    const matches = await run('Ama');

    expect(matches).toHaveLength(4);
    expect(matches).toContainEqual({ name: { [Op.iLike]: '%Ama%' } });
  });
});
