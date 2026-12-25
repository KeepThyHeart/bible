/** Decode a 16-bit PCM WAV (what Android `synthesizeToFile` writes) to mono Float32. */

export function decodeWav16(buf: ArrayBuffer): { pcm: Float32Array; sampleRate: number } {
  const v = new DataView(buf);
  const tag = (o: number) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
  if (buf.byteLength < 12 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('Not a WAV file');
  let o = 12;
  let sampleRate = 0;
  let channels = 1;
  let bits = 0;
  let format = 0;
  while (o + 8 <= buf.byteLength) {
    const id = tag(o);
    let size = v.getUint32(o + 4, true);
    const body = o + 8;
    if (id === 'fmt ') {
      format = v.getUint16(body, true);
      channels = v.getUint16(body + 2, true);
      sampleRate = v.getUint32(body + 4, true);
      bits = v.getUint16(body + 14, true);
    } else if (id === 'data') {
      if (format !== 1 || bits !== 16 || !sampleRate || channels < 1) throw new Error('Unsupported WAV format');
      // A streamed file may carry a bogus (0 or oversize) data length: clamp to what is there.
      size = Math.min(size === 0 ? buf.byteLength - body : size, buf.byteLength - body);
      const frames = Math.floor(size / (2 * channels));
      const pcm = new Float32Array(frames);
      for (let i = 0; i < frames; i++) {
        let sum = 0;
        for (let c = 0; c < channels; c++) sum += v.getInt16(body + (i * channels + c) * 2, true);
        pcm[i] = sum / channels / 32768;
      }
      return { pcm, sampleRate };
    }
    o = body + size + (size & 1);
  }
  throw new Error('WAV has no data chunk');
}
