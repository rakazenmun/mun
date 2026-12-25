export const round = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

export function format(n, currency = "USD") {
  return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(n);
}
