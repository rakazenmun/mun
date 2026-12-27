const fs = require("node:fs");
const { syncBuiltinESMExports } = require("node:module");

const { native } = fs.realpathSync;
const later = fs.realpath.native;
const { realpath } = fs.promises;
const shut = (err) => err?.code === "EPERM";

// the wall refuses the call behind these, so they walk the path like fs.realpath does
fs.realpathSync.native = (p, opts) => {
  try {
    return native(p, opts);
  } catch (err) {
    if (!shut(err)) throw err;
    return fs.realpathSync(p, opts);
  }
};

fs.realpath.native = (p, opts, done = opts) => {
  const how = typeof opts === "function" ? undefined : opts;
  later(p, how, (err, got) => (shut(err) ? fs.realpath(p, how, done) : done(err, got)));
};

fs.promises.realpath = (p, opts) => realpath(p, opts).catch((err) => {
  if (!shut(err)) throw err;
  return new Promise((done, fail) => fs.realpath(p, opts, (e, got) => (e ? fail(e) : done(got))));
});

syncBuiltinESMExports();
