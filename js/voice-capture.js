/* global AudioWorkletProcessor, registerProcessor, sampleRate */

class VoiceCapture extends AudioWorkletProcessor {
  constructor({ processorOptions }) {
    super();
    this.width = sampleRate / processorOptions.rate;
    this.size = processorOptions.samples;
    this.frame = new Float32Array(this.size);
    this.index = 0;
    this.weight = 0;
    this.sum = 0;
    this.energy = 0;
    this.release = 0;
  }

  process(inputs) {
    const channel = inputs[0]?.[0];
    if (!channel) return true;
    for (const sample of channel) {
      let remaining = 1;
      while (remaining > 1e-7) {
        const weight = Math.min(remaining, this.width - this.weight);
        this.sum += sample * weight;
        this.weight += weight;
        remaining -= weight;
        if (this.weight < this.width - 1e-7) continue;

        const value = this.sum / this.width;
        this.frame[this.index++] = value;
        this.energy += value * value;
        this.sum = this.weight = 0;
        if (this.index !== this.size) continue;

        if (this.energy / this.size > .000008) this.release = 8;
        if (this.release > 0) {
          this.release--;
          this.port.postMessage(this.frame, [this.frame.buffer]);
          this.frame = new Float32Array(this.size);
        }
        this.index = this.energy = 0;
      }
    }
    return true;
  }
}

registerProcessor('arcade-voice-capture', VoiceCapture);
