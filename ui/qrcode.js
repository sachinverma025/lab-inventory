/* Pure-JS Offline QR Code (ISO/IEC 18004, Byte mode, ECC-M, Versions 1-6) & Code39 Barcode SVG Generator */
(function (global) {
  "use strict";

  // GF(256) with primitive polynomial 0x11D
  const EXP = new Uint8Array(512);
  const LOG = new Uint8Array(256);
  (function initGF() {
    let x = 1;
    for (let i = 0; i < 255; i++) {
      EXP[i] = x;
      LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
  })();

  function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return EXP[LOG[a] + LOG[b]];
  }

  function rsGenerator(degree) {
    let poly = [1];
    for (let i = 0; i < degree; i++) {
      const next = new Array(poly.length + 1).fill(0);
      const factor = EXP[i];
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], factor);
      }
      poly = next;
    }
    return poly;
  }

  function rsEncode(data, ecCount) {
    const gen = rsGenerator(ecCount);
    const res = data.slice();
    for (let i = 0; i < ecCount; i++) res.push(0);
    for (let i = 0; i < data.length; i++) {
      const coef = res[i];
      if (coef !== 0) {
        for (let j = 1; j < gen.length; j++) {
          res[i + j] ^= gfMul(gen[j], coef);
        }
      }
    }
    return res.slice(data.length);
  }

  // Version specs for ECC-M: [version, size, dataCodewords, ecPerBlock, blocks, alignmentCenters]
  const QR_SPECS_M = [
    [1, 21, 16, 10, 1, []],
    [2, 25, 28, 16, 1, [6, 18]],
    [3, 29, 44, 26, 1, [6, 22]],
    [4, 33, 64, 18, 2, [6, 26]],
    [5, 37, 86, 24, 2, [6, 30]],
    [6, 41, 108, 16, 4, [6, 34]],
  ];

  function encodeQRBytes(text) {
    const bytes = new TextEncoder().encode(text);
    let spec = null;
    for (const s of QR_SPECS_M) {
      // 4-bit mode + 8-bit len + data + 4-bit terminator
      if (bytes.length + 2 <= s[2]) {
        spec = s;
        break;
      }
    }
    if (!spec) spec = QR_SPECS_M[QR_SPECS_M.length - 1];

    const [version, size, totalDataCw, ecPerBlock, numBlocks, alignPos] = spec;
    const maxBytes = totalDataCw - 2;
    const payload = bytes.slice(0, maxBytes);

    const bits = [];
    const pushBits = (val, len) => {
      for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
    };

    pushBits(0b0100, 4); // Byte mode
    pushBits(payload.length, 8);
    for (const b of payload) pushBits(b, 8);

    const totalDataBits = totalDataCw * 8;
    const termLen = Math.min(4, totalDataBits - bits.length);
    pushBits(0, termLen);
    while (bits.length % 8 !== 0) bits.push(0);

    const dataCw = [];
    for (let i = 0; i < bits.length; i += 8) {
      let v = 0;
      for (let j = 0; j < 8; j++) v = (v << 1) | bits[i + j];
      dataCw.push(v);
    }
    const padBytes = [0xec, 0x11];
    let p = 0;
    while (dataCw.length < totalDataCw) {
      dataCw.push(padBytes[p % 2]);
      p++;
    }

    // Split into blocks & compute RS
    const baseLen = Math.floor(totalDataCw / numBlocks);
    const extra = totalDataCw % numBlocks;
    const dataBlocks = [];
    const ecBlocks = [];
    let offset = 0;
    for (let b = 0; b < numBlocks; b++) {
      const len = baseLen + (b >= numBlocks - extra ? 1 : 0);
      const blk = dataCw.slice(offset, offset + len);
      offset += len;
      dataBlocks.push(blk);
      ecBlocks.push(rsEncode(blk, ecPerBlock));
    }

    const finalCw = [];
    const maxDataBlkLen = baseLen + (extra > 0 ? 1 : 0);
    for (let i = 0; i < maxDataBlkLen; i++) {
      for (let b = 0; b < numBlocks; b++) {
        if (i < dataBlocks[b].length) finalCw.push(dataBlocks[b][i]);
      }
    }
    for (let i = 0; i < ecPerBlock; i++) {
      for (let b = 0; b < numBlocks; b++) finalCw.push(ecBlocks[b][i]);
    }

    const finalBits = [];
    for (const cw of finalCw) {
      for (let i = 7; i >= 0; i--) finalBits.push((cw >> i) & 1);
    }
    // Remainder bits (V2-V6 need 7)
    const remBits = version >= 2 ? 7 : 0;
    for (let i = 0; i < remBits; i++) finalBits.push(0);

    // Build matrix
    const mat = Array.from({ length: size }, () => new Int8Array(size).fill(-1));
    const reserved = Array.from({ length: size }, () => new Uint8Array(size));

    function setFunc(r, c, val) {
      if (r >= 0 && r < size && c >= 0 && c < size) {
        mat[r][c] = val;
        reserved[r][c] = 1;
      }
    }

    function placeFinder(top, left) {
      for (let r = -1; r <= 7; r++) {
        for (let c = -1; c <= 7; c++) {
          const rr = top + r;
          const cc = left + c;
          if (rr < 0 || rr >= size || cc < 0 || cc >= size) continue;
          const inOuter = r >= 0 && r <= 6 && c >= 0 && c <= 6;
          const isDark =
            inOuter &&
            (r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4));
          setFunc(rr, cc, isDark ? 1 : 0);
        }
      }
    }

    placeFinder(0, 0);
    placeFinder(0, size - 7);
    placeFinder(size - 7, 0);

    // Alignment patterns
    for (const r of alignPos) {
      for (const c of alignPos) {
        if (reserved[r][c]) continue;
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            const dark = Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0);
            setFunc(r + dr, c + dc, dark ? 1 : 0);
          }
        }
      }
    }

    // Timing patterns
    for (let i = 8; i < size - 8; i++) {
      if (!reserved[6][i]) setFunc(6, i, i % 2 === 0 ? 1 : 0);
      if (!reserved[i][6]) setFunc(i, 6, i % 2 === 0 ? 1 : 0);
    }

    // Dark module + reserve format info
    setFunc(size - 8, 8, 1);
    for (let i = 0; i < 9; i++) {
      if (!reserved[8][i]) { reserved[8][i] = 1; mat[8][i] = 0; }
      if (!reserved[i][8]) { reserved[i][8] = 1; mat[i][8] = 0; }
    }
    for (let i = 0; i < 8; i++) {
      reserved[8][size - 1 - i] = 1; mat[8][size - 1 - i] = 0;
      reserved[size - 1 - i][8] = 1; mat[size - 1 - i][8] = 0;
    }

    // Place data bits (zigzag)
    let bitIdx = 0;
    let upward = true;
    for (let col = size - 1; col >= 1; col -= 2) {
      if (col === 6) col--;
      for (let step = 0; step < size; step++) {
        const r = upward ? size - 1 - step : step;
        for (let dc = 0; dc < 2; dc++) {
          const c = col - dc;
          if (!reserved[r][c]) {
            mat[r][c] = bitIdx < finalBits.length ? finalBits[bitIdx++] : 0;
          }
        }
      }
      upward = !upward;
    }

    // Apply Mask 0 ((r + c) % 2 === 0) vs test best mask 0..7
    function makeMasked(maskId) {
      const m = mat.map((row) => row.slice());
      for (let r = 0; r < size; r++) {
        for (let c = 0; c < size; c++) {
          if (reserved[r][c]) continue;
          let inv = false;
          if (maskId === 0) inv = (r + c) % 2 === 0;
          else if (maskId === 1) inv = r % 2 === 0;
          else if (maskId === 2) inv = c % 3 === 0;
          else if (maskId === 3) inv = (r + c) % 3 === 0;
          else if (maskId === 4) inv = (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
          else if (maskId === 5) inv = ((r * c) % 2) + ((r * c) % 3) === 0;
          else if (maskId === 6) inv = (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
          else inv = (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
          if (inv) m[r][c] ^= 1;
        }
      }
      // Write format info for ECC-M (00) + maskId
      const fmtData = (0b00 << 3) | maskId;
      let rem = fmtData << 10;
      const poly = 0b10100110111;
      for (let i = 14; i >= 10; i--) {
        if ((rem >> i) & 1) rem ^= poly << (i - 10);
      }
      const fmt = ((fmtData << 10) | rem) ^ 0b101010000010010;
      const fmtBits = [];
      for (let i = 14; i >= 0; i--) fmtBits.push((fmt >> i) & 1);

      const coordsA = [
        [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
        [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
      ];
      const coordsB = [
        [size - 1, 8], [size - 2, 8], [size - 3, 8], [size - 4, 8],
        [size - 5, 8], [size - 6, 8], [size - 7, 8], [8, size - 8],
        [8, size - 7], [8, size - 6], [8, size - 5], [8, size - 4],
        [8, size - 3], [8, size - 2], [8, size - 1],
      ];
      for (let i = 0; i < 15; i++) {
        m[coordsA[i][0]][coordsA[i][1]] = fmtBits[i];
        m[coordsB[i][0]][coordsB[i][1]] = fmtBits[i];
      }
      return m;
    }

    function scorePenalty(m) {
      let pen = 0;
      for (let r = 0; r < size; r++) {
        let run = 1;
        for (let c = 1; c < size; c++) {
          if (m[r][c] === m[r][c - 1]) {
            run++;
            if (run === 5) pen += 3;
            else if (run > 5) pen += 1;
          } else run = 1;
        }
      }
      for (let c = 0; c < size; c++) {
        let run = 1;
        for (let r = 1; r < size; r++) {
          if (m[r][c] === m[r - 1][c]) {
            run++;
            if (run === 5) pen += 3;
            else if (run > 5) pen += 1;
          } else run = 1;
        }
      }
      for (let r = 0; r < size - 1; r++) {
        for (let c = 0; c < size - 1; c++) {
          const s = m[r][c] + m[r + 1][c] + m[r][c + 1] + m[r + 1][c + 1];
          if (s === 0 || s === 4) pen += 3;
        }
      }
      return pen;
    }

    let bestMat = makeMasked(0);
    let bestScore = scorePenalty(bestMat);
    for (let id = 1; id < 8; id++) {
      const cand = makeMasked(id);
      const sc = scorePenalty(cand);
      if (sc < bestScore) {
        bestScore = sc;
        bestMat = cand;
      }
    }
    return bestMat;
  }

  function renderQRSvg(text, pxSize = 96) {
    const mat = encodeQRBytes(String(text || ""));
    const n = mat.length;
    const quiet = 2;
    const total = n + quiet * 2;
    let paths = "";
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (mat[r][c] === 1) {
          paths += `M${c + quiet},${r + quiet}h1v1h-1z`;
        }
      }
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="${pxSize}" height="${pxSize}" shape-rendering="crispEdges"><rect width="${total}" height="${total}" fill="#ffffff"/><path d="${paths}" fill="#0f172a"/></svg>`;
  }

  // Code 39 1D Barcode patterns (9 elements: bar/space alternating, 'w' = wide(3), 'n' = narrow(1))
  const CODE39 = {
    "0": "nnnwwnwnn", "1": "wnnwnnnnw", "2": "nnwwnnnnw", "3": "wnwwnnnnn",
    "4": "nnnwwnnnw", "5": "wnnwwnnnn", "6": "nnwwwnnnn", "7": "nnnwnnwnw",
    "8": "wnnwnnwnn", "9": "nnwwnnwnn", "A": "wnnnnwnnw", "B": "nnwnnwnnw",
    "C": "wnwnnwnnn", "D": "nnnnwwnnw", "E": "wnnnwwnnn", "F": "nnwnwwnnn",
    "G": "nnnnnwwnw", "H": "wnnnnwwnn", "I": "nnwnnwwnn", "J": "nnnnwwwnn",
    "K": "wnnnnnnww", "L": "nnwnnnnww", "M": "wnwnnnnwn", "N": "nnnnwnnww",
    "O": "wnnnwnnwn", "P": "nnwnwnnwn", "Q": "nnnnnnwww", "R": "wnnnnnwwn",
    "S": "nnwnnnwwn", "T": "nnnnwnwwn", "U": "wwnnnnnnw", "V": "nwwnnnnnw",
    "W": "wwwnnnnnn", "X": "nwnnwnnnw", "Y": "wwnnwnnnn", "Z": "nwwnwnnnn",
    "-": "nwnnnnwnw", ".": "wwnnnnwnn", " ": "nwwnnnwnn", "$": "nwnwnwnnn",
    "/": "nwnwnnnwn", "+": "nwnnnwnwn", "%": "nnnwnwnwn", "*": "nwnnwnwnn",
  };

  function renderCode39Svg(text, height = 28) {
    const clean = "*" + String(text || "").toUpperCase().replace(/[^0-9A-Z\-. $/+%]/g, "-") + "*";
    let x = 4;
    let rects = "";
    for (let i = 0; i < clean.length; i++) {
      const pat = CODE39[clean[i]] || CODE39["-"];
      for (let j = 0; j < 9; j++) {
        const w = pat[j] === "w" ? 3 : 1;
        if (j % 2 === 0) {
          rects += `<rect x="${x}" y="0" width="${w}" height="${height}" fill="#0f172a"/>`;
        }
        x += w;
      }
      x += 1; // inter-character narrow space
    }
    const totalW = x + 4;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalW} ${height}" width="100%" height="${height}" preserveAspectRatio="none"><rect width="${totalW}" height="${height}" fill="#ffffff"/>${rects}</svg>`;
  }

  global.LabCodes = {
    renderQRSvg,
    renderCode39Svg,
  };
})(window);
