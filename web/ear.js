registerProcessor("ear", class extends AudioWorkletProcessor {
  constructor() {
    super();
    this.on = true;
    this.fill();
    this.port.onmessage = () => {
      this.on = false;
      this.give();
      this.port.postMessage(null);
    };
  }

  fill() {
    this.part = new Int16Array(Math.round(sampleRate / 5));
    this.n = 0;
  }

  give() {
    const part = this.part.slice(0, this.n);
    this.fill();
    this.port.postMessage(part, [part.buffer]);
  }

  process([[x]]) {
    if (x) for (const v of x) {
      this.part[this.n++] = Math.max(-1, Math.min(1, v)) * 32767;
      if (this.n === this.part.length) this.give();
    }
    return this.on;
  }
});
