const { Op } = require('sequelize');
const { Customer } = require('../models');
const { formatToE164 } = require('./phoneUtils');

/**
 * Normalize phone for duplicate lookups (E.164 when possible).
 * @param {string|null|undefined} phone
 * @returns {string|null}
 */
const normalizePhoneForLookup = (phone) => {
  if (!phone || typeof phone !== 'string') return null;
  const trimmed = phone.trim();
  if (!trimmed) return null;
  try {
    return formatToE164(trimmed) || trimmed;
  } catch {
    return trimmed;
  }
};

/**
 * Build Sequelize where clause for the customer contact uniqueness scope.
 * Studio/shop tenants: unique within branch; others: tenant-wide (null scope columns).
 * @param {object} req
 * @param {string} tenantId
 * @returns {object}
 */
const buildCustomerContactScopeWhere = (req, tenantId) => {
  const base = { tenantId };

  if (req.studioLocationScoped) {
    const studioLocationId = req.studioLocationFilterId || req.defaultStudioLocationId;
    if (studioLocationId) {
      return { ...base, studioLocationId };
    }
  }

  if (req.shopScoped) {
    const shopId = req.shopFilterId || req.defaultShopId;
    if (shopId) {
      return { ...base, shopId };
    }
  }

  return {
    ...base,
    studioLocationId: null,
    shopId: null,
  };
};

/**
 * Phone match conditions (normalized + legacy raw formats).
 * @param {string} phone
 * @returns {object}
 */
const phoneMatchCondition = (phone) => {
  const normalized = normalizePhoneForLookup(phone);
  if (!normalized) return null;

  const rawTrimmed = phone.trim().replace(/[\s\-()]/g, '');
  const variants = [...new Set([normalized, rawTrimmed, phone.trim()].filter(Boolean))];

  return {
    phone: variants.length === 1 ? variants[0] : { [Op.in]: variants },
  };
};

/**
 * Error naming the customer who already has this phone number or email, so the person can find
 * them instead of adding them twice.
 * @param {{ name?: string, company?: string }} existing
 * @param {'phone number'|'email'} what
 * @param {boolean} isUpdate - Editing a customer rather than adding one
 * @returns {Error}
 */
const duplicateContactError = (existing, what, isUpdate) => {
  const name = String(existing.name || '').trim();
  const company = String(existing.company || '').trim();
  const who = name ? `${name}${company ? ` (${company})` : ''}` : 'another customer';
  const message = isUpdate
    ? `This ${what} already belongs to ${who}.`
    : `${who.charAt(0).toUpperCase()}${who.slice(1)} already has this ${what}. Search for them in your customers instead of adding them again.`;
  const err = new Error(message);
  err.statusCode = 400;
  return err;
};

/**
 * Reject when phone or email already exists in the current uniqueness scope.
 * @param {object} req
 * @param {{ phone?: string|null, email?: string|null, excludeCustomerId?: string }} options
 * @throws {Error} statusCode 400
 */
const assertCustomerContactUnique = async (req, { phone, email, excludeCustomerId } = {}) => {
  const tenantId = req.tenantId;
  if (!tenantId) return;

  const scopeWhere = buildCustomerContactScopeWhere(req, tenantId);
  const exclude = excludeCustomerId ? { id: { [Op.ne]: excludeCustomerId } } : {};

  if (phone) {
    const phoneWhere = phoneMatchCondition(phone);
    if (phoneWhere) {
      const existing = await Customer.findOne({
        where: { ...scopeWhere, ...phoneWhere, ...exclude },
        attributes: ['id', 'name', 'company'],
      });
      if (existing) {
        throw duplicateContactError(existing, 'phone number', Boolean(excludeCustomerId));
      }
    }
  }

  const normalizedEmail =
    email && typeof email === 'string' ? email.trim().toLowerCase() : null;
  if (normalizedEmail) {
    const existing = await Customer.findOne({
      where: {
        ...scopeWhere,
        email: normalizedEmail,
        ...exclude,
      },
      attributes: ['id', 'name', 'company'],
    });
    if (existing) {
      throw duplicateContactError(existing, 'email', Boolean(excludeCustomerId));
    }
  }
};

module.exports = {
  normalizePhoneForLookup,
  buildCustomerContactScopeWhere,
  phoneMatchCondition,
  assertCustomerContactUnique,
};
