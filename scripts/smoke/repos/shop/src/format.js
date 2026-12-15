export function formatEUR(cents) {
  return `${(cents / 100).toFixed(2)} EUR`;
}

export function formatLine(item) {
  return `${item.qty} x ${item.sku} @ ${formatEUR(item.priceCents)}`;
}
