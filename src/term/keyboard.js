export function keyboard(input) {
  const heard = [];
  input.setRawMode(true);
  input.setEncoding("utf8");
  input.resume();
  input.on("data", (key) => heard.forEach((fn) => fn(key)));
  process.on("exit", () => input.setRawMode(false));
  return { on: (fn) => heard.push(fn) };
}
