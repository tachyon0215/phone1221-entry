// Phone normalizer: one pass over the raw input bytes, no per-line strings.
// Digits go into a small reused array, noise is skipped, a single leading
// + is noted, and the first letter or # starts an extension tail that is
// validated in place and dropped. The digits are then read by the seven
// steps of the rules: prefix (+, 00, 011, bare trunk 0, bare North
// American ten digits, or a bare calling code), calling-code lookup in
// flat tables indexed by the first two or three digits, one trunk 0
// dropped where allowed, national length checked against a bit mask.
// Answers are written straight into a preallocated output buffer.

import { readdirSync, readFileSync, writeFileSync } from "node:fs";

const inDir = process.env.MAKEFUN_INPUT_DIR || "/input";
const outDir = process.env.MAKEFUN_OUTPUT_DIR || "/output";
const name = readdirSync(inDir)[0];
const buf = readFileSync(inDir + "/" + name);

// Calling codes as flat [code, value] pairs. Value: bits 0..11 are the
// allowed national lengths (bit L = length L allowed), bit 12 means trunk
// prefix 0, bit 13 marks Italy (+39), whose national number may begin
// with 0 and keeps it. E.g. 44 (trunk 0, lengths 9 and 10) is 0x1600.
const rows = [
  20, 0x1700, 27, 0x1200, 30, 0x400, 31, 0x1200, 32, 0x1300, 33, 0x1200,
  34, 0x200, 39, 0x2FC0, 40, 0x1200, 41, 0x1200, 44, 0x1600, 45, 0x100,
  46, 0x1380, 47, 0x100, 48, 0x200, 49, 0x1FC0, 51, 0x1300, 52, 0x400,
  55, 0x1C00, 56, 0x200, 60, 0x1700, 61, 0x1200, 64, 0x1700, 65, 0x100,
  66, 0x1300, 81, 0x1600, 82, 0x1700, 84, 0x1600, 86, 0x1C00, 90, 0x1400,
  91, 0x1400, 92, 0x1600, 94, 0x1200, 212, 0x1200, 234, 0x1500, 254, 0x1200,
  351, 0x200, 353, 0x1380, 380, 0x1200, 420, 0x200, 852, 0x100, 886, 0x1300,
  966, 0x1200, 971, 0x1300, 972, 0x1300,
];
const two = new Int16Array(100).fill(-1);
const three = new Int16Array(1000).fill(-1);
for (let i = 0; i < rows.length; i += 2) {
  if (rows[i] < 100) two[rows[i]] = rows[i + 1];
  else three[rows[i]] = rows[i + 1];
}

const digits = new Uint8Array(64);
const out = Buffer.allocUnsafe(buf.length * 8 + 16);
let o = 0;
const n = buf.length;
let pos = 0;

while (pos < n) {
  let e = buf.indexOf(10, pos);
  if (e < 0) e = n;
  let end = e;
  if (end > pos && buf[end - 1] === 13) end--;

  let nd = 0;
  let plus = 0;
  let bad = 0;

  for (let i = pos; i < end; i++) {
    const c = buf[i];
    if (c >= 48 && c <= 57) {
      digits[nd++] = c - 48;
    } else if (c === 32 || c === 9 || c === 45 || c === 46 || c === 47 ||
               c === 40 || c === 41) {
      // noise: space, tab, hyphen, dot, slash, brackets
    } else if (c === 43) {
      if (plus || nd > 0) { bad = 1; break; }
      plus = 1;
    } else if (c === 35 || (c >= 65 && c <= 90) || (c >= 97 && c <= 122)) {
      // Extension tail from i to end: marker, blanks, 1-6 digits, blanks.
      let q = i;
      const m = c | 32;
      if (c === 35 || m === 120) { // # or x
        q = i + 1;
      } else if (m === 101 && i + 2 < end &&
                 (buf[i + 1] | 32) === 120 && (buf[i + 2] | 32) === 116) {
        // ext, ext. or extension
        q = i + 3;
        if (q < end && buf[q] === 46) {
          q++;
        } else if (i + 8 < end &&
                   (buf[i + 3] | 32) === 101 && (buf[i + 4] | 32) === 110 &&
                   (buf[i + 5] | 32) === 115 && (buf[i + 6] | 32) === 105 &&
                   (buf[i + 7] | 32) === 111 && (buf[i + 8] | 32) === 110) {
          q = i + 9;
        }
      } else {
        bad = 1;
        break;
      }
      while (q < end && (buf[q] === 32 || buf[q] === 9)) q++;
      let extDigits = 0;
      while (q < end && buf[q] >= 48 && buf[q] <= 57) { q++; extDigits++; }
      while (q < end && (buf[q] === 32 || buf[q] === 9)) q++;
      if (extDigits < 1 || extDigits > 6 || q !== end) bad = 1;
      break;
    } else {
      bad = 1;
      break;
    }
  }

  // Decide the answer from the collected digits.
  let s = 0; // start of calling code within digits
  if (!bad && nd > 0) {
    if (!plus) {
      if (nd >= 2 && digits[0] === 0 && digits[1] === 0) {
        s = 2;
      } else if (nd >= 3 && digits[0] === 0 && digits[1] === 1 &&
                 digits[2] === 1) {
        s = 3;
      } else if (digits[0] === 0) {
        bad = 1;
      } else if (nd === 10 && digits[0] >= 2) {
        // Bare North American number: +1 and the ten digits, done.
        out[o++] = 43;
        out[o++] = 49;
        for (let k = 0; k < 10; k++) out[o++] = digits[k] + 48;
        out[o++] = 10;
        pos = e + 1;
        continue;
      }
    }
  } else {
    bad = 1;
  }

  if (!bad) {
    const r = nd - s;
    let cl = 0;
    let v = -1;
    if (r >= 1 && digits[s] === 1) {
      cl = 1;
      v = 0x400; // +1: no trunk, national length 10
    } else if (r >= 2 && (v = two[digits[s] * 10 + digits[s + 1]]) >= 0) {
      cl = 2;
    } else if (r >= 3 &&
               (v = three[digits[s] * 100 + digits[s + 1] * 10 +
                          digits[s + 2]]) >= 0) {
      cl = 3;
    }
    if (cl === 0) {
      bad = 1;
    } else {
      let nat = s + cl;
      if ((v & 4096) && nat < nd && digits[nat] === 0) nat++;
      const natLen = nd - nat;
      if (natLen > 11 || ((v >> natLen) & 1) === 0) {
        bad = 1;
      } else if (digits[nat] === 0 && !(v & 8192)) {
        bad = 1; // national number begins with 0 (Italy excepted)
      } else if (cl === 1 && digits[nat] < 2) {
        bad = 1; // +1 national number must begin 2-9
      } else {
        out[o++] = 43;
        for (let k = s; k < s + cl; k++) out[o++] = digits[k] + 48;
        for (let k = nat; k < nd; k++) out[o++] = digits[k] + 48;
        out[o++] = 10;
      }
    }
  }
  if (bad) {
    out[o++] = 73; out[o++] = 78; out[o++] = 86; out[o++] = 65;
    out[o++] = 76; out[o++] = 73; out[o++] = 68; out[o++] = 10;
  }
  pos = e + 1;
}

const outName = name.endsWith(".in") ? name.slice(0, -3) + ".out"
                                    : name + ".out";
writeFileSync(outDir + "/" + outName, out.subarray(0, o));
