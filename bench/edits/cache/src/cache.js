export class Cache {
  constructor({ max = 100 } = {}) {
    this.max = max;
    this.items = {};
    this.hits = 0;
    this.misses = 0;
  }

  get size() {
    return Object.keys(this.items).length;
  }

  has(key) {
    return key in this.items;
  }

  get(key) {
    if (this.has(key)) {
      this.hits++;
      return this.items[key];
    }
    this.misses++;
    return undefined;
  }

  set(key, value) {
    if (!this.has(key) && this.size >= this.max) {
      const oldest = Object.keys(this.items)[0];
      delete this.items[oldest];
    }
    this.items[key] = value;
    return value;
  }

  delete(key) {
    const had = this.has(key);
    delete this.items[key];
    return had;
  }

  clear() {
    this.items = {};
    this.hits = 0;
    this.misses = 0;
  }

  async wrap(key, make) {
    if (this.has(key)) return this.get(key);
    this.misses++;
    const value = await make();
    return this.set(key, value);
  }

  stats() {
    const all = this.hits + this.misses;
    return {
      size: this.size,
      hits: this.hits,
      misses: this.misses,
      rate: all ? this.hits / all : 0,
    };
  }
}
