const FREE_SHIPPING_OVER_CENTS = 7500;
const FLAT_CENTS = 499;
const EXPRESS_EXTRA_CENTS = 999;

export function shippingCents(subtotalCents, { express = false } = {}) {
  const base = subtotalCents > FREE_SHIPPING_OVER_CENTS ? 0 : FLAT_CENTS;
  return express ? base + EXPRESS_EXTRA_CENTS : base;
}

export function describeShipping(subtotalCents, options) {
  const cents = shippingCents(subtotalCents, options);
  return cents === 0 ? 'free shipping' : `shipping ${(cents / 100).toFixed(2)} EUR`;
}
