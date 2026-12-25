const codes = [
  { code: "TEN", percent: 10 },
  { code: "HALF", percent: 50, min: 100 },
  { code: "FIVER", off: 5 },
];

export function findCode(code) {
  return codes.find((c) => c.code === String(code).trim().toUpperCase());
}
