/**
 * Bounded structural preflight for the baseline JPEGs produced by Android.
 * Not a JPEG decoder, malware scan, or proof of a valid payment.
 */
export function isBoundedBaselineJpeg(bytes: Uint8Array): boolean {
  const n = bytes.length;
  if (n < 20 || n > 255000 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return false;
  const word = (i: number) => (bytes[i] << 8) | bytes[i + 1];
  let p = 2, segments = 0, components = 0;
  const frame = new Map<number,number>();
  const quantization = new Set<number>(), huffman = new Set<number>();
  while (p < n && ++segments <= 128) {
    if (bytes[p++] !== 0xff) return false;
    while (p < n && bytes[p] === 0xff) p++;
    if (p >= n) return false;
    const marker = bytes[p++];
    if (p + 2 > n) return false;
    const length = word(p);
    if (length < 2 || p + length > n) return false;
    const start = p + 2, end = p + length;
    if (marker === 0xc0) {
      if (components || length < 11 || bytes[start] !== 8) return false;
      const h = word(start + 1), w = word(start + 3);
      components = bytes[start + 5];
      if (w < 1 || h < 1 || w > 2048 || h > 2048 || w * h > 4_194_304 ||
          ![1, 3].includes(components) || length !== 8 + 3 * components) return false;
      const ids = new Set<number>();
      for (let i = 0; i < components; i++) {
        const k = start + 6 + 3 * i;
        if (ids.has(bytes[k]) || (bytes[k+1] >> 4) < 1 || (bytes[k+1] >> 4) > 4 ||
            (bytes[k+1] & 15) < 1 || (bytes[k+1] & 15) > 4 || bytes[k+2] > 3) return false;
        ids.add(bytes[k]);
        frame.set(bytes[k],bytes[k+2]);
      }
    } else if (marker === 0xdb) {
      if (length < 67) return false;
      for (let k = start; k < end;) {
        const selector = bytes[k++];
        // Baseline uses 8-bit quantization and selectors 0..3.
        if (selector > 3 || k + 64 > end) return false;
        for (let i = 0; i < 64; i++) if (bytes[k+i] === 0) return false;
        quantization.add(selector);
        k += 64;
      }
    } else if (marker === 0xc4) {
      if (length < 20) return false;
      for (let k = start; k < end;) {
        const selector = bytes[k++];
        if ((selector >> 4) > 1 || (selector & 15) > 3 || k + 16 > end) return false;
        let count = 0, slots = 1;
        for (let i = 0; i < 16; i++) {
          slots = 2 * slots - bytes[k+i];
          count += bytes[k+i];
          if (slots < 0) return false;
        }
        k += 16;
        if (count < 1 || count > 256 || k + count > end) return false;
        const symbols = new Set<number>();
        for (let i = 0; i < count; i++) {
          const symbol = bytes[k+i];
          if (symbols.has(symbol)) return false;
          if ((selector >> 4) === 0 ? symbol > 11 :
            ((symbol & 15) > 10 || ((symbol & 15) === 0 && symbol !== 0 && symbol !== 0xf0)))
            return false;
          symbols.add(symbol);
        }
        huffman.add(selector);
        k += count;
      }
    } else if (marker === 0xda) {
      if (!components || !quantization.size || !huffman.size || length !== 6 + 2 * components ||
          bytes[start] !== components || bytes[end-3] !== 0 || bytes[end-2] !== 63 ||
          bytes[end-1] !== 0) return false;
      const scan = new Set<number>();
      for (let i = 0; i < components; i++) {
        const component = bytes[start+1+2*i], selector = bytes[start+2+2*i];
        const quant = frame.get(component);
        if (quant === undefined || scan.has(component) || !quantization.has(quant) ||
            !huffman.has(selector >> 4) || !huffman.has(0x10 | (selector & 15))) return false;
        scan.add(component);
      }
      // Single interleaved baseline scan; require entropy bytes and a final EOI.
      let entropy = 0;
      for (let i = end; i < n; i++) {
        if (bytes[i] !== 0xff) { entropy++; continue; }
        if (++i >= n) return false;
        while (i < n && bytes[i] === 0xff) i++;
        if (i >= n) return false;
        if (bytes[i] === 0x00) { entropy++; continue; }
        if (bytes[i] >= 0xd0 && bytes[i] <= 0xd7) continue;
        return bytes[i] === 0xd9 && i === n - 1 && entropy > 0;
      }
      return false;
    } else if (marker === 0xdd) {
      if (length !== 4) return false;
    } else if (!(marker >= 0xe0 && marker <= 0xef) && marker !== 0xfe) {
      return false;
    }
    p = end;
  }
  return false;
}
