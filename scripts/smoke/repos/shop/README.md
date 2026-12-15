# shop

Small order-pricing library used by the storefront and the back office.

## Pricing rules

- Prices are integer cents. Never use floats for money.
- Tax is 20% and is applied to the discounted subtotal.
- Orders of 10 or more units of one product get a 10% bulk discount.
- Promo codes: `SAVE5` takes 500 cents off, `HALF` takes 50% off (one code per order).

## Shipping

- Orders over 50 EUR ship free; otherwise a flat 499 cents applies.
- Express shipping adds 999 cents on top.

## Development

Run `npm test`. Tests use the built-in `node:test` runner.
