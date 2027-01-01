'use strict';
// qr.js : petit générateur de QR code (mode octet, correction L, versions 1 à 5), rendu en SVG.
// Suffisant pour une adresse de 106 caractères au plus.

const VERSIONS = [null, [19, 7], [34, 10], [55, 15], [80, 20], [108, 26]]; // [octets de données, octets de correction]

// Tables du corps de Galois GF(256).
const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = x; LOG[x] = i;
  x <<= 1;
  if (x & 256) x ^= 0x11d;
}
for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

// Code correcteur de Reed-Solomon.
function correction(donnees, n) {
  let gen = [1];
  for (let i = 0; i < n; i++) {
    const g = new Array(gen.length + 1).fill(0);
    gen.forEach((c, j) => { g[j] ^= c; g[j + 1] ^= mul(c, EXP[i]); });
    gen = g;
  }
  const reste = [...donnees, ...new Array(n).fill(0)];
  for (let i = 0; i < donnees.length; i++) {
    const c = reste[i];
    if (c) gen.forEach((g, j) => { reste[i + j] ^= mul(g, c); });
  }
  return reste.slice(donnees.length);
}

const MASQUES = [
  (l, c) => (l + c) % 2 === 0, (l) => l % 2 === 0, (l, c) => c % 3 === 0, (l, c) => (l + c) % 3 === 0,
  (l, c) => (Math.floor(l / 2) + Math.floor(c / 3)) % 2 === 0, (l, c) => ((l * c) % 2) + ((l * c) % 3) === 0,
  (l, c) => (((l * c) % 2) + ((l * c) % 3)) % 2 === 0, (l, c) => (((l + c) % 2) + ((l * c) % 3)) % 2 === 0,
];

// Note un masque : plus elle est basse, plus le code est facile à lire.
function penalite(g) {
  const n = g.length;
  let p = 0;
  let noirs = 0;
  for (const lire of [(a, b) => g[a][b], (a, b) => g[b][a]]) {
    for (let a = 0; a < n; a++) {
      let suite = 0;
      let bits = '';
      for (let b = 0; b < n; b++) {
        bits += lire(a, b);
        suite = b && lire(a, b) === lire(a, b - 1) ? suite + 1 : 1;
        if (suite === 5) p += 3;
        else if (suite > 5) p++;
      }
      p += 40 * (bits.match(/(?=10111010000|00001011101)/g) || []).length;
    }
  }
  for (let l = 0; l < n; l++) {
    for (let c = 0; c < n; c++) {
      noirs += g[l][c];
      if (l && c && g[l][c] === g[l - 1][c] && g[l][c] === g[l][c - 1] && g[l][c] === g[l - 1][c - 1]) p += 3;
    }
  }
  return p + 10 * Math.floor(Math.abs((noirs * 20) / (n * n) - 10));
}

function grille(texte) {
  const octets = Buffer.from(texte, 'utf8');
  const v = VERSIONS.findIndex((x) => x && octets.length + 2 <= x[0]);
  if (v < 0) throw new Error('Adresse trop longue pour un QR code.');
  const [nbDonnees, nbCorrection] = VERSIONS[v];

  // Flux de bits : mode, longueur, données, fin, remplissage.
  let bits = '0100' + octets.length.toString(2).padStart(8, '0');
  for (const o of octets) bits += o.toString(2).padStart(8, '0');
  bits += '0'.repeat(Math.min(4, nbDonnees * 8 - bits.length));
  bits = bits.padEnd(Math.ceil(bits.length / 8) * 8, '0');
  const donnees = bits.match(/.{8}/g).map((b) => parseInt(b, 2));
  for (let i = 0; donnees.length < nbDonnees; i++) donnees.push(i % 2 ? 0x11 : 0xec);
  const flux = [...donnees, ...correction(donnees, nbCorrection)].map((o) => o.toString(2).padStart(8, '0')).join('');

  const n = 17 + 4 * v;
  const base = Array.from({ length: n }, () => new Array(n).fill(null));
  const poser = (l, c, x) => { if (l >= 0 && c >= 0 && l < n && c < n) base[l][c] = x; };
  // Trois grands repères et leur marge.
  for (const [L, C] of [[0, 0], [0, n - 7], [n - 7, 0]]) {
    for (let l = -1; l < 8; l++) {
      for (let c = -1; c < 8; c++) {
        const d = Math.max(Math.abs(l - 3), Math.abs(c - 3));
        poser(L + l, C + c, d === 3 || d < 2 ? 1 : 0);
      }
    }
  }
  if (v > 1) { // petit repère d'alignement
    for (let l = -2; l < 3; l++) for (let c = -2; c < 3; c++) poser(n - 7 + l, n - 7 + c, Math.max(Math.abs(l), Math.abs(c)) === 1 ? 0 : 1);
  }
  for (let i = 8; i < n - 8; i++) { base[6][i] = base[i][6] = i % 2 ? 0 : 1; }
  const format = (g, masque) => {
    const d = (1 << 3) | masque; // 01 = correction L
    let r = d << 10;
    for (let i = 14; i >= 10; i--) if ((r >> i) & 1) r ^= 0x537 << (i - 10);
    const f = ((d << 10) | r) ^ 0x5412;
    for (let i = 0; i < 15; i++) {
      const b = (f >> i) & 1;
      if (i < 6) g[i][8] = b; else if (i < 8) g[i + 1][8] = b; else g[n - 15 + i][8] = b;
      if (i < 8) g[8][n - 1 - i] = b; else if (i < 9) g[8][7] = b; else g[8][14 - i] = b;
    }
    g[n - 8][8] = 1;
  };
  format(base, 0); // réserve les cases

  let meilleure;
  for (let m = 0; m < 8; m++) {
    const g = base.map((l) => [...l]);
    let k = 0;
    for (let c = n - 1, haut = true; c > 0; c -= 2, haut = !haut) {
      if (c === 6) c--;
      for (let i = 0; i < n; i++) {
        const l = haut ? n - 1 - i : i;
        for (const x of [c, c - 1]) {
          if (base[l][x] !== null) continue;
          g[l][x] = Number(flux[k++] || 0) ^ Number(MASQUES[m](l, x));
        }
      }
    }
    format(g, m);
    const p = penalite(g);
    if (!meilleure || p < meilleure.p) meilleure = { p, g };
  }
  return meilleure.g;
}

function qrSVG(texte) {
  const g = grille(texte);
  const n = g.length + 8;
  let d = '';
  g.forEach((l, y) => l.forEach((x, c) => { if (x) d += `M${c + 4} ${y + 4}h1v1h-1z`; }));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges"><path fill="#fff" d="M0 0h${n}v${n}H0z"/><path d="${d}"/></svg>`;
}

module.exports = { qrSVG };
