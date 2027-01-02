/**
 * Local QR generator for the staging affiliate admin page.
 * Byte mode, error correction M, mask 0. No network calls.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.letterVaultAffiliateQr = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var EXP = new Array(512);
  var LOG = new Array(256);
  (function () {
    var value = 1;
    for (var i = 0; i < 255; i += 1) {
      EXP[i] = value;
      LOG[value] = i;
      value <<= 1;
      if (value & 256) value ^= 0x11d;
    }
    for (var j = 255; j < 512; j += 1) EXP[j] = EXP[j - 255];
  })();

  function mul(left, right) {
    if (left === 0 || right === 0) return 0;
    return EXP[LOG[left] + LOG[right]];
  }

  function ecc(data, ecLen) {
    var poly = [1];
    for (var i = 0; i < ecLen; i += 1) {
      var next = new Array(poly.length + 1);
      var alpha = EXP[i];
      for (var n = 0; n < next.length; n += 1) next[n] = 0;
      for (var j = 0; j < poly.length; j += 1) {
        next[j] ^= mul(poly[j], alpha);
        next[j + 1] ^= poly[j];
      }
      poly = next;
    }
    var gen = poly.reverse();
    var rest = data.concat(new Array(ecLen).fill(0));
    for (var at = 0; at < data.length; at += 1) {
      var factor = rest[at];
      if (!factor) continue;
      for (var k = 1; k < gen.length; k += 1) rest[at + k] ^= mul(gen[k], factor);
    }
    return rest.slice(data.length);
  }

  // Version 1–6, ECC M. [blocks, data per block, ec per block]
  var VERSIONS = {
    1: [1, 16, 10],
    2: [1, 28, 16],
    3: [1, 44, 26],
    4: [2, 32, 18],
    5: [2, 43, 24],
    6: [4, 27, 16],
  };
  var ALIGN = {
    2: [6, 18],
    3: [6, 22],
    4: [6, 26],
    5: [6, 30],
    6: [6, 34],
  };

  function bytesFor(text) {
    var data = [];
    for (var i = 0; i < text.length; i += 1) {
      var code = text.charCodeAt(i);
      if (code > 255) throw new Error("qr_text_not_byte");
      data.push(code);
    }
    var bits = [0, 1, 0, 0];
    for (var shift = 7; shift >= 0; shift -= 1) bits.push((data.length >>> shift) & 1);
    data.forEach(function (byte) {
      for (var bit = 7; bit >= 0; bit -= 1) bits.push((byte >>> bit) & 1);
    });
    var version = 1;
    var capacity = 0;
    while (version <= 6) {
      var spec = VERSIONS[version];
      capacity = spec[0] * spec[1] * 8;
      if (bits.length + 4 <= capacity) break;
      version += 1;
    }
    if (version > 6) throw new Error("qr_text_too_long");
    var terminator = Math.min(4, capacity - bits.length);
    for (var t = 0; t < terminator; t += 1) bits.push(0);
    while (bits.length % 8 !== 0) bits.push(0);
    var pad = 0xec;
    while (bits.length < capacity) {
      for (var b = 7; b >= 0; b -= 1) bits.push((pad >>> b) & 1);
      pad = pad === 0xec ? 0x11 : 0xec;
    }
    var bytes = [];
    for (var p = 0; p < bits.length; p += 8) {
      var value = 0;
      for (var q = 0; q < 8; q += 1) value = (value << 1) | bits[p + q];
      bytes.push(value);
    }
    return { version: version, bytes: bytes };
  }

  function interleave(version, bytes) {
    var spec = VERSIONS[version];
    var blocks = spec[0];
    var dataLen = spec[1];
    var ecLen = spec[2];
    var dataBlocks = [];
    var ecBlocks = [];
    for (var i = 0; i < blocks; i += 1) {
      var block = bytes.slice(i * dataLen, (i + 1) * dataLen);
      dataBlocks.push(block);
      ecBlocks.push(ecc(block, ecLen));
    }
    var out = [];
    for (var col = 0; col < dataLen; col += 1) {
      for (var blockNo = 0; blockNo < blocks; blockNo += 1) out.push(dataBlocks[blockNo][col]);
    }
    for (var ecCol = 0; ecCol < ecLen; ecCol += 1) {
      for (var ecBlock = 0; ecBlock < blocks; ecBlock += 1) out.push(ecBlocks[ecBlock][ecCol]);
    }
    return out;
  }

  function blank(size) {
    var rows = [];
    for (var y = 0; y < size; y += 1) {
      rows.push(new Array(size).fill(false));
    }
    return rows;
  }

  function reserve(grid, x, y) {
    grid[y][x] = true;
  }

  function paintFinder(modules, reserved, x, y) {
    for (var dy = -1; dy <= 7; dy += 1) {
      for (var dx = -1; dx <= 7; dx += 1) {
        var xx = x + dx;
        var yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= modules.length || yy >= modules.length) continue;
        var edge = dx === -1 || dy === -1 || dx === 7 || dy === 7;
        var ring = dx === 0 || dy === 0 || dx === 6 || dy === 6;
        var core = dx >= 2 && dx <= 4 && dy >= 2 && dy <= 4;
        modules[yy][xx] = !edge && (ring || core);
        reserve(reserved, xx, yy);
      }
    }
  }

  function matrix(text) {
    var packed = bytesFor(String(text));
    var version = packed.version;
    var size = 17 + version * 4;
    var modules = blank(size);
    var reserved = blank(size);
    paintFinder(modules, reserved, 0, 0);
    paintFinder(modules, reserved, size - 7, 0);
    paintFinder(modules, reserved, 0, size - 7);
    for (var i = 0; i < size; i += 1) {
      if (!reserved[6][i]) modules[6][i] = i % 2 === 0;
      if (!reserved[i][6]) modules[i][6] = i % 2 === 0;
      reserve(reserved, i, 6);
      reserve(reserved, 6, i);
    }
    var centers = ALIGN[version] || [];
    centers.forEach(function (cy) {
      centers.forEach(function (cx) {
        if (reserved[cy][cx]) return;
        for (var dy = -2; dy <= 2; dy += 1) {
          for (var dx = -2; dx <= 2; dx += 1) {
            var outside = Math.abs(dx) === 2 || Math.abs(dy) === 2;
            modules[cy + dy][cx + dx] = outside || (dx === 0 && dy === 0);
            reserve(reserved, cx + dx, cy + dy);
          }
        }
      });
    });
    modules[4 * version + 9][8] = true;
    reserve(reserved, 8, 4 * version + 9);
    // Mask 0 and ECC M. The low bit is format bit 0.
    var format = 0x5412;
    var formatPositions = [];
    for (var a = 0; a <= 5; a += 1) formatPositions.push([8, a]);
    formatPositions.push([8, 7], [8, 8], [7, 8]);
    for (var b = 9; b < 15; b += 1) formatPositions.push([14 - b, 8]);
    for (var c = 0; c < 8; c += 1) formatPositions.push([size - 1 - c, 8]);
    for (var d = 8; d < 15; d += 1) formatPositions.push([8, size - 15 + d]);
    formatPositions.forEach(function (pos, index) {
      var bit = (format >>> (index % 15)) & 1;
      modules[pos[1]][pos[0]] = bit === 1;
      reserve(reserved, pos[0], pos[1]);
    });
    var codewords = interleave(version, packed.bytes);
    var bitCount = codewords.length * 8;
    var cursor = 0;
    for (var right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (var vert = 0; vert < size; vert += 1) {
        for (var col = 0; col < 2; col += 1) {
          var x = right - col;
          var upward = ((right + 1) & 2) === 0;
          var y = upward ? size - 1 - vert : vert;
          if (reserved[y][x]) continue;
          var dark = false;
          if (cursor < bitCount) {
            dark = ((codewords[cursor >>> 3] >>> (7 - (cursor & 7))) & 1) === 1;
            cursor += 1;
          }
          if (((x + y) & 1) === 0) dark = !dark;
          modules[y][x] = dark;
        }
      }
    }
    return modules;
  }

  return { matrix: matrix };
});
