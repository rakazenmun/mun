const RATES = { CA: 0.0725, NY: 0.04, TX: 0.0625 };

export function lineTotal(item) {
  const count = item.count ?? 1;
  if (count >= 10) {
    return item.price * count * 0.95;
  }
  return item.price * count;
}

export function subtotal(items) {
  let sum = 0;
  for (const item of items) {
    if (item.gift) continue;
    sum += lineTotal(item);
  }
  return sum;
}

export function shipping(items, sum) {
  if (sum >= 75) return 0;
  const heavy = items.some((item) => item.weight > 20);
  if (heavy) {
    return 15;
  }
  return 5;
}

export function total(order) {
  const sum = subtotal(order.items);
  const ship = shipping(order.items, sum);
  const tax = sum * (RATES[order.state] || 0);
  return {
    subtotal: sum,
    shipping: ship,
    tax,
    total: sum + ship + tax,
  };
}

export function receipt(order) {
  const t = total(order);
  const lines = [];
  for (const item of order.items) {
    const count = item.count ?? 1;
    lines.push(`${count} x ${item.name}  ${lineTotal(item)}`);
  }
  lines.push(`Subtotal  ${t.subtotal}`);
  lines.push(`Shipping  ${t.shipping}`);
  lines.push(`Tax  ${t.tax}`);
  lines.push(`Total  ${t.total}`);
  return lines.join("\n");
}
