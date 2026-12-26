const TICK = Number(process.env.MUN_LOOK_MS) || 5000;
const LONG = TICK * 12;
const ears = new Set();
let timer = null;
let last = 0;

function look() {
  const slept = Date.now() - last > LONG;
  last = Date.now();
  if (slept) for (const fn of ears) fn();
}

function onWake(fn) {
  ears.add(fn);
  last = Date.now();
  timer ||= setInterval(look, TICK).unref();
  return () => {
    ears.delete(fn);
    if (ears.size) return;
    clearInterval(timer);
    timer = null;
  };
}

// the other end hung up while the computer slept, and nothing says so for five minutes
export async function sleepless(signal, fn) {
  const cut = new AbortController();
  let n = 0;
  let wait;
  const off = onWake(() => {
    const was = n;
    clearTimeout(wait);
    wait = setTimeout(() => was === n && cut.abort(), TICK * 2);
  });
  try {
    return await fn(AbortSignal.any([signal, cut.signal]), () => n++);
  } catch (err) {
    if (cut.signal.aborted && !signal.aborted) throw Object.assign(new Error("The computer slept."), { code: "ETIMEDOUT" });
    throw err;
  } finally {
    off();
    clearTimeout(wait);
  }
}
