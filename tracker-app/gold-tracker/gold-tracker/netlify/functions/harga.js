// Mengambil harga emas Antam (jual & buyback per gram) dengan beberapa sumber cadangan.
// Urutan prioritas: halaman logammulia.com -> situs harga emas lain -> berita (Google News RSS) -> emas dunia (opsional, perlu GOLDAPI_KEY)
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36";
const HDR = { "user-agent": UA, "accept-language": "id-ID,id;q=0.9", accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8" };
const NEWS = "https://news.google.com/rss/search?q=harga+emas+antam+hari+ini+when:3d&hl=id&gl=ID&ceid=ID:id";
const PAGES = [
  ["logammulia.com", "https://logammulia.com/harga-emas"],
  ["logammulia.com (versi id)", "https://www.logammulia.com/id/harga-emas-hari-ini"],
  ["harga-emas.org", "https://harga-emas.org/"],
  ["galeri24.co.id", "https://galeri24.co.id/harga-emas"],
];
const num = (s) => Number(String(s).replace(/\./g, ""));
const okp = (n) => n >= 500000 && n <= 20000000;
const RP = "([0-9]{1,3}(?:\\.[0-9]{3}){2})";

async function get(url) {
  const r = await fetch(url, { headers: HDR, signal: AbortSignal.timeout(5000) });
  if (!r.ok) throw new Error("HTTP " + r.status);
  return r.text();
}
const clean = (h) => h.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ");

function parsePage(text) {
  const mj = text.match(new RegExp("\\b1\\s*(?:gr|gram)\\b[^0-9]{0,40}" + RP, "i"));
  const mb = text.match(new RegExp("buy\\s*back[^0-9]{0,200}" + RP, "i"));
  const jual = mj ? num(mj[1]) : 0, bb = mb ? num(mb[1]) : 0;
  return { jual, buyback: okp(bb) && bb < jual && bb > jual * 0.8 ? bb : 0, tipe: "antam" };
}

const prices = (t) => {
  const out = [];
  for (const m of t.matchAll(/Rp\s?([0-9]{1,3}(?:\.[0-9]{3})+)/g)) { const n = num(m[1]); if (okp(n)) out.push(n); }
  for (const m of t.matchAll(/Rp\s?([0-9]),([0-9]{3})\s*juta/gi)) out.push(Math.round(Number(m[1] + "." + m[2]) * 1e6));
  return out;
};
function parseNews(xml) {
  const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => {
    const t = ((m[1].match(/<title>([\s\S]*?)<\/title>/) || [])[1] || "").replace(/<!\[CDATA\[|\]\]>/g, "").replace(/&amp;/g, "&");
    const d = Date.parse((m[1].match(/<pubDate>([\s\S]*?)<\/pubDate>/) || [])[1] || "") || 0;
    return { t, d };
  }).sort((a, b) => b.d - a.d).slice(0, 25);
  let jual = 0, bb = 0;
  for (const { t } of items) {
    if (!/antam/i.test(t) || /pegadaian|ubs|galeri|hartadinata|dunia/i.test(t)) continue;
    const P = prices(t), isB = /buyback/i.test(t);
    if (!P.length) continue;
    if (!jual && (!isB || P.length > 1)) jual = Math.max(...P);
    if (!bb && isB) bb = Math.min(...P);
  }
  return { jual, buyback: bb && bb < jual && bb > jual * 0.8 ? bb : 0, tipe: "berita" };
}

async function spot() {
  const k = process.env.GOLDAPI_KEY;
  if (!k) throw new Error("GOLDAPI_KEY belum diisi");
  const r = await fetch("https://www.goldapi.io/api/XAU/IDR", { headers: { "x-access-token": k }, signal: AbortSignal.timeout(5000) });
  const j = await r.json();
  const g = Math.round(j.price_gram_24k);
  if (!okp(g)) throw new Error("data tidak valid");
  return { jual: g, buyback: 0, tipe: "emas dunia" };
}

exports.handler = async () => {
  const out = (code, o) => ({ statusCode: code, headers: { "content-type": "application/json", "cache-control": "public, max-age=300" }, body: JSON.stringify(o) });
  const srcs = [
    ...PAGES.map(([n, u]) => [n, async () => parsePage(clean(await get(u)))]),
    ["berita (Google News)", async () => parseNews(await get(NEWS))],
    ["emas dunia (goldapi.io)", spot],
  ];
  const res = await Promise.allSettled(srcs.map(([, f]) => f())); // semua dicoba paralel agar cepat
  const percobaan = [];
  for (let i = 0; i < srcs.length; i++) {
    const r = res[i];
    if (r.status === "fulfilled" && okp(r.value.jual)) {
      percobaan.push({ sumber: srcs[i][0], ok: true });
      return out(200, { ...r.value, sumber: srcs[i][0], percobaan, waktu: new Date().toISOString() });
    }
    percobaan.push({ sumber: srcs[i][0], galat: r.status === "rejected" ? String(r.reason.message || r.reason).slice(0, 100) : "harga tidak ditemukan" });
  }
  return out(502, { error: "Semua sumber gagal", percobaan });
};
exports._t = { parsePage, parseNews };
