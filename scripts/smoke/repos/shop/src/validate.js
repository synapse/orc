export function validateItem(item) {
  const problems = [];
  if (typeof item.sku !== 'string' || !item.sku) problems.push('sku is required');
  if (!Number.isInteger(item.priceCents) || item.priceCents < 0) problems.push('priceCents must be a non-negative integer');
  if (!Number.isInteger(item.qty) || item.qty < 1) problems.push('qty must be a positive integer');
  return problems;
}

export function validateOrder(order) {
  const problems = [];
  if (!Array.isArray(order.items) || order.items.length === 0) problems.push('an order needs at least one item');
  else order.items.forEach((item, i) => validateItem(item).forEach((p) => problems.push(`item ${i}: ${p}`)));
  if (!order.customerId) problems.push('customerId is required');
  return problems;
}
