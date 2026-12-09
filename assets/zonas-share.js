// zonas-share.js: the parts of sharing that need no DOM (tested with node --test).
// - mastodonHost: the visitor's instance, from whatever they typed
// - mastodonShareUrl: the instance's own /share page with the text filled in
// - buildPdf: a one-page PDF around a JPEG (the same picture as the PNG)

const HOST_RE = /^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

// Accepts "bolha.us", "https://bolha.us/", "@guto@bolha.us", "guto@bolha.us".
// Returns the bare host name, or null when it is not one.
export function mastodonHost(input) {
  let s = String(input || '').trim().toLowerCase();
  if (!s) return null;
  if (s.includes('@')) s = s.slice(s.lastIndexOf('@') + 1);
  s = s.replace(/^https?:\/\//, '').replace(/\/+$/, '');
  if (!HOST_RE.test(s)) return null;
  let u;
  try { u = new URL(`https://${s}`); } catch { return null; }
  if (u.hostname !== s || u.port || u.username || u.password || u.pathname !== '/' || u.search || u.hash) return null;
  return s;
}

export function mastodonShareUrl(host, text) {
  return `https://${host}/share?text=${encodeURIComponent(text)}`;
}

// The page is the picture's own shape (width 842 pt, A4's long side), so there is no
// margin in a colour the picture does not have.
export function buildPdf(jpeg, wPx, hPx) {
  const W = 842;
  const H = Math.round((W * hPx) / wPx * 100) / 100;
  const enc = new TextEncoder();
  const chunks = [];
  const offsets = [];
  let pos = 0;
  const put = (x) => { const b = typeof x === 'string' ? enc.encode(x) : x; chunks.push(b); pos += b.length; };
  const obj = (n, body) => { offsets[n] = pos; put(`${n} 0 obj\n`); body(); put('\nendobj\n'); };

  put('%PDF-1.4\n');
  obj(1, () => put('<< /Type /Catalog /Pages 2 0 R >>'));
  obj(2, () => put('<< /Type /Pages /Kids [3 0 R] /Count 1 >>'));
  obj(3, () => put(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`));
  obj(4, () => {
    put(`<< /Type /XObject /Subtype /Image /Width ${wPx} /Height ${hPx} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`);
    put(jpeg);
    put('\nendstream');
  });
  const draw = `q ${W} 0 0 ${H} 0 0 cm /Im0 Do Q`;
  obj(5, () => put(`<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`));
  const xref = pos;
  put(`xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`);
  put(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);

  const out = new Uint8Array(pos);
  let i = 0;
  for (const c of chunks) { out.set(c, i); i += c.length; }
  return out;
}
