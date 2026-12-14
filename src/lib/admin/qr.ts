/**
 * A QR code (ISO/IEC 18004) for the authenticator set-up link: byte mode,
 * error correction level M, versions 1–15 (412 bytes). Pure, and run on the
 * server, so the secret goes to no third party and needs no dependency.
 */

const ECC_PER_BLOCK = [10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24] as const;
const BLOCKS = [1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10] as const;
const MAX_VERSION = ECC_PER_BLOCK.length;

/** GF(256) multiplication modulo x^8 + x^4 + x^3 + x^2 + 1. */
function multiply(a: number, b: number) {
  let product = 0;
  for (let bit = 7; bit >= 0; bit--) {
    product = (product << 1) ^ ((product >>> 7) * 0x11d);
    product ^= ((b >>> bit) & 1) * a;
  }
  return product & 255;
}

function generatorPolynomial(degree: number) {
  const coefficients = new Array<number>(degree).fill(0);
  coefficients[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) coefficients[j] = multiply(coefficients[j]!, root) ^ (coefficients[j + 1] ?? 0);
    root = multiply(root, 2);
  }
  return coefficients;
}

function errorCorrection(data: readonly number[], generator: readonly number[]) {
  const remainder = new Array<number>(generator.length).fill(0);
  for (const byte of data) {
    const factor = byte ^ remainder.shift()!;
    remainder.push(0);
    generator.forEach((coefficient, index) => { remainder[index]! ^= multiply(coefficient, factor); });
  }
  return remainder;
}

/** Modules left for data and error correction once the fixed patterns are placed. */
function rawModules(version: number) {
  let modules = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const aligned = Math.floor(version / 7) + 2;
    modules -= (25 * aligned - 10) * aligned - 55;
    if (version >= 7) modules -= 36;
  }
  return modules;
}

const dataCodewords = (version: number) => Math.floor(rawModules(version) / 8) - ECC_PER_BLOCK[version - 1]! * BLOCKS[version - 1]!;
const lengthBits = (version: number) => (version < 10 ? 8 : 16);

function alignmentCentres(version: number) {
  if (version === 1) return [];
  const count = Math.floor(version / 7) + 2;
  const step = Math.ceil((version * 4 + 4) / (count * 2 - 2)) * 2;
  const last = version * 4 + 10;
  return [6, ...Array.from({ length: count - 1 }, (_, index) => last - step * (count - 2 - index))];
}

function codewords(bytes: Uint8Array, version: number) {
  const bits: number[] = [];
  const put = (value: number, length: number) => { for (let bit = length - 1; bit >= 0; bit--) bits.push((value >>> bit) & 1); };
  put(0b0100, 4);
  put(bytes.length, lengthBits(version));
  bytes.forEach((byte) => put(byte, 8));
  const capacity = dataCodewords(version) * 8;
  put(0, Math.min(4, capacity - bits.length));
  put(0, (8 - (bits.length % 8)) % 8);
  for (let pad = 0xec; bits.length < capacity; pad ^= 0xec ^ 0x11) put(pad, 8);
  const data = Array.from({ length: capacity / 8 }, (_, index) => parseInt(bits.slice(index * 8, index * 8 + 8).join(""), 2));

  const blockCount = BLOCKS[version - 1]!;
  const eccLength = ECC_PER_BLOCK[version - 1]!;
  const total = Math.floor(rawModules(version) / 8);
  const shortBlocks = blockCount - (total % blockCount);
  const shortData = Math.floor(total / blockCount) - eccLength;
  const generator = generatorPolynomial(eccLength);
  let offset = 0;
  const blocks = Array.from({ length: blockCount }, (_, index) => {
    const part = data.slice(offset, offset += shortData + (index < shortBlocks ? 0 : 1));
    return { part, ecc: errorCorrection(part, generator) };
  });
  const interleaved: number[] = [];
  for (let index = 0; index <= shortData; index++) for (const block of blocks) if (index < block.part.length) interleaved.push(block.part[index]!);
  for (let index = 0; index < eccLength; index++) for (const block of blocks) interleaved.push(block.ecc[index]!);
  return interleaved;
}

const MASKS: ReadonlyArray<(x: number, y: number) => boolean> = [
  (x, y) => (x + y) % 2 === 0, (_, y) => y % 2 === 0, (x) => x % 3 === 0, (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

/** The four penalty rules: long runs, 2×2 blocks, finder look-alikes, and dark/light balance. Lower reads more reliably. */
function penalty(grid: readonly (readonly boolean[])[]) {
  const size = grid.length;
  let score = 0;
  let dark = 0;
  for (const vertical of [false, true]) {
    for (let line = 0; line < size; line++) {
      const cells = Array.from({ length: size }, (_, index) => (vertical ? grid[index]![line]! : grid[line]![index]!));
      for (let start = 0; start < size;) {
        let end = start + 1;
        while (end < size && cells[end] === cells[start]) end++;
        if (end - start >= 5) score += end - start - 2;
        start = end;
      }
      const text = cells.map((cell) => (cell ? "1" : "0")).join("");
      for (const pattern of ["10111010000", "00001011101"]) for (let at = text.indexOf(pattern); at >= 0; at = text.indexOf(pattern, at + 1)) score += 40;
      if (!vertical) dark += cells.filter(Boolean).length;
    }
  }
  for (let y = 0; y < size - 1; y++) for (let x = 0; x < size - 1; x++) {
    const cell = grid[y]![x];
    if (cell === grid[y]![x + 1] && cell === grid[y + 1]![x] && cell === grid[y + 1]![x + 1]) score += 3;
  }
  return score + Math.floor(Math.abs((dark * 20) / (size * size) - 10)) * 10;
}

/** The code's modules, row by row (true is dark), without the quiet zone; null when the text does not fit. */
export function qrMatrix(text: string): boolean[][] | null {
  const bytes = new TextEncoder().encode(text);
  let version = 1;
  while (version <= MAX_VERSION && 4 + lengthBits(version) + bytes.length * 8 > dataCodewords(version) * 8) version++;
  if (version > MAX_VERSION) return null;

  const size = version * 4 + 17;
  const grid = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const fixed = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const set = (x: number, y: number, dark: boolean) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    grid[y]![x] = dark;
    fixed[y]![x] = true;
  };

  for (let index = 0; index < size; index++) { set(6, index, index % 2 === 0); set(index, 6, index % 2 === 0); }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]] as const) {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const ring = Math.max(Math.abs(dx), Math.abs(dy));
      set(cx + dx, cy + dy, ring !== 2 && ring !== 4);
    }
  }
  const centres = alignmentCentres(version);
  centres.forEach((cy, row) => centres.forEach((cx, column) => {
    const last = centres.length - 1;
    if ((row === 0 && column === 0) || (row === 0 && column === last) || (row === last && column === 0)) return;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }));
  if (version >= 7) {
    let remainder = version;
    for (let i = 0; i < 12; i++) remainder = (remainder << 1) ^ ((remainder >>> 11) * 0x1f25);
    const bits = (version << 12) | remainder;
    for (let i = 0; i < 18; i++) {
      const along = Math.floor(i / 3);
      const across = size - 11 + (i % 3);
      set(across, along, ((bits >>> i) & 1) === 1);
      set(along, across, ((bits >>> i) & 1) === 1);
    }
  }
  const drawFormat = (mask: number) => {
    let remainder = mask; // Level M is 00, so the five data bits are the mask alone.
    for (let i = 0; i < 10; i++) remainder = (remainder << 1) ^ ((remainder >>> 9) * 0x537);
    const bits = ((mask << 10) | remainder) ^ 0x5412;
    const bit = (index: number) => ((bits >>> index) & 1) === 1;
    for (let i = 0; i <= 5; i++) set(8, i, bit(i));
    set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
    for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
    set(8, size - 8, true);
  };
  drawFormat(0);

  const stream = codewords(bytes, version);
  let index = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vertical = 0; vertical < size; vertical++) for (const x of [right, right - 1]) {
      const y = ((right + 1) & 2) === 0 ? size - 1 - vertical : vertical;
      if (fixed[y]![x] || index >= stream.length * 8) continue;
      grid[y]![x] = ((stream[index >>> 3]! >>> (7 - (index & 7))) & 1) === 1;
      index++;
    }
  }

  const unmasked = grid.map((row) => [...row]);
  const draw = (mask: number) => {
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fixed[y]![x]) grid[y]![x] = unmasked[y]![x]! !== MASKS[mask]!(x, y);
    drawFormat(mask);
  };
  let best = { mask: 0, score: Infinity };
  for (let mask = 0; mask < MASKS.length; mask++) {
    draw(mask);
    const score = penalty(grid);
    if (score < best.score) best = { mask, score };
  }
  draw(best.mask);
  return grid;
}

/** An SVG path of the dark modules, and the viewBox side including the four-module quiet zone scanners need. */
export function qrPath(text: string): { side: number; path: string } | null {
  const grid = qrMatrix(text);
  if (!grid) return null;
  const quiet = 4;
  const path = grid.flatMap((row, y) => row.flatMap((dark, x) => (dark ? [`M${x + quiet} ${y + quiet}h1v1h-1z`] : []))).join("");
  return { side: grid.length + quiet * 2, path };
}
