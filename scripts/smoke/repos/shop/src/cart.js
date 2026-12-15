import { bulkDiscountCents, applyPromo } from './pricing.js';

export function lineCents(item) {
  return item.priceCents * item.qty;
}

export function subtotalCents(items) {
  return items.reduce((sum, item) => sum + lineCents(item), 0);
}

export function taxCents(amountCents) {
  return Math.round(amountCents * 0.2);
}

export function discountedSubtotalCents(items, promo) {
  const bulk = items.reduce((sum, item) => sum + bulkDiscountCents(item.qty, item.priceCents), 0);
  const afterBulk = subtotalCents(items) - bulk;
  return applyPromo(afterBulk, promo);
}

export function totalCents(items, promo) {
  const discounted = discountedSubtotalCents(items, promo);
  return discounted + taxCents(discounted);
}
