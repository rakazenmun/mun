export const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

export function backoff(n, base = 10) {
  return Math.min(base * 2 ** n, 1000);
}
