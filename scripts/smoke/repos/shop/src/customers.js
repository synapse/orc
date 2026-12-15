const customers = new Map();

export function addCustomer(id, name, { tier = 'standard' } = {}) {
  if (customers.has(id)) throw new Error(`customer ${id} already exists`);
  customers.set(id, { id, name, tier, orders: 0 });
  return customers.get(id);
}

export function getCustomer(id) {
  return customers.get(id);
}

export function recordOrder(id) {
  const customer = customers.get(id);
  if (!customer) throw new Error(`unknown customer ${id}`);
  customer.orders += 1;
  if (customer.orders >= 10) customer.tier = 'gold';
  return customer;
}

export function tierOf(id) {
  return customers.get(id)?.tier ?? 'standard';
}
