const stock = new Map();

export function setStock(sku, qty) {
  if (!Number.isInteger(qty) || qty < 0) throw new RangeError(`invalid stock for ${sku}`);
  stock.set(sku, qty);
}

export function getStock(sku) {
  return stock.get(sku) ?? 0;
}

export function canFulfil(items) {
  return items.every((item) => getStock(item.sku) >= item.qty);
}

export function reserve(items) {
  if (!canFulfil(items)) return false;
  for (const item of items) stock.set(item.sku, getStock(item.sku) - item.qty);
  return true;
}

export function release(items) {
  for (const item of items) stock.set(item.sku, getStock(item.sku) + item.qty);
}

export function lowStock(threshold = 5) {
  return [...stock].filter(([, qty]) => qty <= threshold).map(([sku]) => sku).sort();
}
