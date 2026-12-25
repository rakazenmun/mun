const levels = ["debug", "info", "warn", "error"];

function stamp(date) {
  return date.toISOString().slice(11, 19);
}

function text(value) {
  if (typeof value === "string") {
    return value;
  }
  if (value instanceof Error) {
    return value.message;
  }
  return JSON.stringify(value);
}

function createLogger(options = {}) {
  const level = options.level || "info";
  const now = options.now || (() => new Date());
  const write = options.write || console.log;

  function log(name, args) {
    if (levels.indexOf(name) < levels.indexOf(level)) {
      return;
    }
    const line = `${stamp(now())} ${name.toUpperCase()} ${args.map(text).join(" ")}`;
    write(line);
  }

  const logger = {};
  for (const name of levels) {
    logger[name] = (...args) => log(name, args);
  }
  return logger;
}

module.exports = { createLogger };
