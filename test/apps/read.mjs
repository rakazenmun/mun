import fs from "node:fs";

// a test can be halfway through writing the file
export function read(file, tries = 200) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (err) {
    if (!tries) throw err;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
    return read(file, tries - 1);
  }
}
