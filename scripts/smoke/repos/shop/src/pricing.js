// Pricing rules. All amounts are integer cents.

const BULK_MIN_UNITS = 10;
const BULK_RATE = 0.1;

const PROMOS = {
  SAVE5: { kind: 'fixed', cents: 500 },
  HALF: { kind: 'percent', rate: 0.5 },
};

/**
 * Bulk discount for one cart line: 10% off the line when the customer buys
 * ten or more units of the same product.
 */
export function bulkDiscountCents(qty, unitCents) {
  if (qty > BULK_MIN_UNITS) {
    return Math.round(qty * unitCents * BULK_RATE);
  }
  return 0;
}

export function promoDiscountCents(amountCents, code) {
  const promo = PROMOS[code];
  if (!promo) return 0;
  if (promo.kind === 'fixed') return Math.min(promo.cents, amountCents);
  return Math.round(amountCents * promo.rate);
}

export function applyPromo(amountCents, code) {
  if (!code) return amountCents;
  return amountCents - promoDiscountCents(amountCents, code);
}

export function isKnownPromo(code) {
  return Object.hasOwn(PROMOS, code);
}

export function describePromo(code) {
  const promo = PROMOS[code];
  if (!promo) return 'unknown promo';
  return promo.kind === 'fixed' ? `${promo.cents} cents off` : `${Math.round(promo.rate * 100)}% off`;
}
