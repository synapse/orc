import { totalCents, subtotalCents } from './cart.js';
import { shippingCents } from './shipping.js';
import { reserve } from './inventory.js';
import { validateOrder } from './validate.js';
import { recordOrder } from './customers.js';

export function placeOrder(order, { promo, express = false } = {}) {
  const problems = validateOrder(order);
  if (problems.length) return { ok: false, problems };
  if (!reserve(order.items)) return { ok: false, problems: ['insufficient stock'] };
  const shipping = shippingCents(subtotalCents(order.items), { express });
  const total = totalCents(order.items, promo) + shipping;
  recordOrder(order.customerId);
  return { ok: true, totalCents: total, shippingCents: shipping };
}
