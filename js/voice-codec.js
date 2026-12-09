export const VOICE_RATE = 16000;
export const VOICE_SAMPLES = 320;
export const VOICE_FRAME_BYTES = 3 + Math.ceil((VOICE_SAMPLES - 1) / 2);

// IMA ADPCM. Each frame carries a fresh predictor and step index so a dropped
// frame never affects decoding of the next one.
const steps = [7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31,
  34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107, 118, 130, 143, 157,
  173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494, 544, 598, 658,
  724, 796, 876, 963, 1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272,
  2499, 2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894, 6484, 7132,
  7845, 8630, 9493, 10442, 11487, 12635, 13899, 15289, 16818, 18500, 20350,
  22385, 24623, 27086, 29794, 32767];
const changes = [-1, -1, -1, -1, 2, 4, 6, 8];
const pcm = sample => Math.max(-32768, Math.min(32767, Math.round(sample * 32768)));

function update(state, code) {
  const step = steps[state.index];
  const delta = (step >> 3) + (code & 4 ? step : 0) + (code & 2 ? step >> 1 : 0) + (code & 1 ? step >> 2 : 0);
  const next = state.sample + (code & 8 ? -delta : delta);
  state.sample = Math.max(-32768, Math.min(32767, next));
  state.index = Math.max(0, Math.min(steps.length - 1, state.index + changes[code & 7]));
}

export function encodeVoice(samples) {
  const bytes = new Uint8Array(VOICE_FRAME_BYTES);
  const state = { sample: pcm(samples[0]), index: 16 };
  bytes[0] = state.sample & 255;
  bytes[1] = state.sample >> 8;
  bytes[2] = state.index;
  for (let i = 1; i < VOICE_SAMPLES; i++) {
    const diff = pcm(samples[i]) - state.sample;
    const step = steps[state.index];
    let abs = Math.abs(diff);
    let code = diff < 0 ? 8 : 0;
    if (abs >= step) { code |= 4; abs -= step; }
    if (abs >= step >> 1) { code |= 2; abs -= step >> 1; }
    if (abs >= step >> 2) code |= 1;
    update(state, code);
    bytes[3 + ((i - 1) >> 1)] |= code << (i % 2 ? 0 : 4);
  }
  return bytes;
}

export function decodeVoice(bytes) {
  const samples = new Float32Array(VOICE_SAMPLES);
  const first = ((bytes[1] << 24) | (bytes[0] << 16)) >> 16;
  const state = { sample: first, index: Math.min(steps.length - 1, bytes[2]) };
  samples[0] = first / 32768;
  for (let i = 1; i < VOICE_SAMPLES; i++) {
    const code = (bytes[3 + ((i - 1) >> 1)] >> (i % 2 ? 0 : 4)) & 15;
    update(state, code);
    samples[i] = state.sample / 32768;
  }
  return samples;
}
