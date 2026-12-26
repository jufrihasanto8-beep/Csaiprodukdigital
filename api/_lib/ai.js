/**
 * AI — panggilAI (primary + cadangan) dan callClaude.
 * Diambil dari Botwa api/_lib/ai.js (bagian umum saja; fungsi alamat/wilayah dibuang).
 * Kunci: products.ai_api_key (+ ai_provider) kalau diisi, kalau tidak env ANTHROPIC_KEY.
 */

const ANTHROPIC_BASE = 'https://api.anthropic.com';
const MWAPI_BASE     = 'https://api.mwapi.dev';
const FABLEAI_BASE   = 'https://api.fableaiapi.com';
const PROVIDER_BASE  = { mwapi: MWAPI_BASE, fableai: FABLEAI_BASE };


function resolveAI(product) {
  const envKey = process.env.ANTHROPIC_KEY || null;
  if (product?.ai_api_key) {
    const base = PROVIDER_BASE[product.ai_provider] || ANTHROPIC_BASE;
    const fallback = (base !== ANTHROPIC_BASE && envKey) ? { key: envKey, base: ANTHROPIC_BASE } : null;
    return { key: product.ai_api_key, base, fallback };
  }
  return { key: envKey, base: ANTHROPIC_BASE, fallback: null };
}

/* ── PANGGIL AI + CADANGAN (dipakai SEMUA panggilan AI) ─────────────────────
 * Urutan:
 *   1. Primary (MWAPI/FableAI/Anthropic produk), model sesuai pemanggil (biasanya Haiku).
 *   2. Cadangan Sonnet MWAPI: HANYA kalau primary = MWAPI + model Haiku, dan primary
 *      gagal dengan balasan HTTP (429 limit, 5xx, 529). Key dan base sama, cuma model
 *      diganti ke MWAPI_SONNET_MODEL (default claude-sonnet-5). Timeout/putus jaringan
 *      TIDAK ke Sonnet (MWAPI-nya sendiri yang lambat, Sonnet pasti ikut lambat).
 *      Matikan tanpa ubah kode: env MWAPI_SONNET_MODEL=off.
 *   3. Anthropic direct (key Settings user), kalau user punya.
 *
 * "Istirahat": model yang kena limit/timeout/server error dilewati 60 detik di
 * instance ini (per key + model) → panggilan berikutnya langsung ke tingkat
 * berikutnya tanpa nunggu gagal lagi. 400/413/422 (request-nya sendiri
 * bermasalah) tidak bikin istirahat.
 *
 * Total waktu satu panggilan tidak lebih dari timeoutMs + fallbackTimeoutMs
 * (sama seperti sebelum ada Sonnet), jadi tetap di bawah batas Vercel 60 detik.
 */
const PRIMARY_ISTIRAHAT_MS = 60 * 1000;
const _istirahatSampai = new Map(); // `${base}|${key}|${model}` → { sampai, http }

const MWAPI_SONNET_MODEL = (process.env.MWAPI_SONNET_MODEL || 'claude-sonnet-5').trim();
const SONNET_MIN_MS = 5000; // kalau sisa waktu di bawah ini, Sonnet dilewati

function kunciIstirahat(base, key, model) {
  return `${base}|${key}|${model || '-'}`;
}

function cekIstirahat(kunci) {
  const t = _istirahatSampai.get(kunci);
  if (!t) return null;
  if (Date.now() >= t.sampai) { _istirahatSampai.delete(kunci); return null; }
  return t;
}

function setIstirahat(kunci, r) {
  if (!r.ok && r.istirahat) {
    _istirahatSampai.set(kunci, { sampai: Date.now() + PRIMARY_ISTIRAHAT_MS, http: r.status > 0 });
  }
}

function bersihBase(base) {
  return String(base || '').replace(/\/+$/, '');
}

// Body versi Sonnet kalau primary MWAPI + Haiku, selain itu null
function bodySonnetMwapi(base, body) {
  if (!MWAPI_SONNET_MODEL || /^(off|0|false|none)$/i.test(MWAPI_SONNET_MODEL)) return null;
  if (bersihBase(base) !== MWAPI_BASE) return null;
  let obj = body;
  if (typeof body === 'string') { try { obj = JSON.parse(body); } catch { return null; } }
  if (!obj || typeof obj !== 'object' || !/haiku/i.test(String(obj.model || ''))) return null;
  return { ...obj, model: MWAPI_SONNET_MODEL };
}

function namaModel(body) {
  if (body && typeof body === 'object') return body.model;
  try { return JSON.parse(body).model; } catch { return undefined; }
}

// Satu request ke /v1/messages. Timeout juga menutup baca body (bukan cuma header).
async function kirimSekali(base, key, body, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${base}/v1/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
      signal: controller.signal,
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data || data.error) {
      const pesan = data?.error?.message || data?.error?.type || 'tanpa pesan';
      return {
        ok: false, status: res.status,
        alasan: `error HTTP ${res.status}: ${pesan}`,
        istirahat: ![400, 413, 422].includes(res.status),
      };
    }
    return { ok: true, status: res.status, data };
  } catch (e) {
    const timeout = e.name === 'AbortError' || /abort/i.test(e.message || '');
    return { ok: false, status: 0, alasan: `exception: ${timeout ? `timeout ${timeoutMs}ms` : e.message}`, istirahat: true };
  } finally {
    clearTimeout(timer);
  }
}

function teksPertama(data) {
  return data?.content?.find?.(b => b.type === 'text')?.text || '';
}

function alasanTidakTerpakai(data) {
  const raw = (data?.content || []).filter(b => b.type === 'text').map(b => b.text || '').join(' ');
  return `jawaban kosong/tidak terpakai (stop_reason=${data?.stop_reason || '-'}, ${raw.length} char): ${raw.slice(0, 150).replace(/\s+/g, ' ')}`;
}

/**
 * @param {object} o
 * @param {string} o.key           key primary
 * @param {string} [o.base]        base primary (default Anthropic)
 * @param {{key,base}|null} [o.fallback]  cadangan Anthropic direct (dari resolveAI)
 * @param {object|string} o.body   body /v1/messages (model, max_tokens, messages, ...)
 * @param {number} [o.timeoutMs]   timeout primary (juga batas Sonnet)
 * @param {number} [o.fallbackTimeoutMs] timeout cadangan Anthropic (default = timeoutMs)
 * @param {string} [o.label]       prefix log
 * @param {(data)=>boolean} [o.cek] true kalau jawaban bisa dipakai (default: ada teks)
 * @returns {Promise<{data, sumber:'primary'|'sonnet_mwapi'|'fallback'}|null>}
 */
async function panggilAI({ key, base, fallback = null, body, timeoutMs = 10000, fallbackTimeoutMs, label = 'ai', cek }) {
  const bisaDipakai = cek || (data => !!teksPertama(data).trim());
  const adaCadangan = !!(fallback?.key && fallback.key !== key);
  const tFallback = fallbackTimeoutMs || timeoutMs;
  const basePrimary = base || ANTHROPIC_BASE;
  const sonnetBody = key ? bodySonnetMwapi(basePrimary, body) : null;
  const adaJalanLain = adaCadangan || !!sonnetBody;

  const mulai = Date.now();
  const anggaran = timeoutMs + tFallback; // total sama seperti sebelum ada Sonnet
  const sisa = () => anggaran - (Date.now() - mulai);

  let keSonnet = false;
  if (key) {
    const kPrimary = kunciIstirahat(basePrimary, key, namaModel(body));
    // Lewati primary yang lagi istirahat hanya kalau memang ada tingkat berikutnya yang dipakai
    const ist = cekIstirahat(kPrimary);
    if (ist && (adaCadangan || (sonnetBody && ist.http))) {
      console.log(`[${label}] Primary lagi istirahat (baru gagal) → langsung cadangan`);
      keSonnet = !!(sonnetBody && ist.http);
    } else {
      const r = await kirimSekali(basePrimary, key, body, timeoutMs);
      if (r.ok && bisaDipakai(r.data)) return { data: r.data, sumber: 'primary' };
      const alasan = r.ok ? alasanTidakTerpakai(r.data) : r.alasan;
      if (!adaJalanLain) {
        console.error(`[${label}] Primary ${alasan} (tidak ada cadangan)`);
        return null;
      }
      console.log(`[${label}] Primary ${alasan}`);
      setIstirahat(kPrimary, r);
      keSonnet = !!(sonnetBody && !r.ok && r.istirahat && r.status > 0);
    }
  }

  // ── Tingkat 2: Sonnet di MWAPI (key sama) ──
  if (keSonnet) {
    const kSonnet = kunciIstirahat(basePrimary, key, sonnetBody.model);
    const tSonnet = Math.min(timeoutMs, sisa() - (adaCadangan ? tFallback : 0));
    if (adaCadangan && cekIstirahat(kSonnet)) {
      console.log(`[${label}] Sonnet MWAPI juga lagi istirahat → lewati`);
    } else if (tSonnet < SONNET_MIN_MS) {
      console.log(`[${label}] Sisa waktu ${tSonnet}ms, Sonnet MWAPI dilewati`);
    } else {
      console.log(`[${label}] 🔁 Cadangan Sonnet MWAPI (${sonnetBody.model}, timeout ${tSonnet}ms)...`);
      const t0 = Date.now();
      const s = await kirimSekali(basePrimary, key, sonnetBody, tSonnet);
      if (s.ok && bisaDipakai(s.data)) {
        console.log(`[${label}] ✅ Dijawab cadangan Sonnet MWAPI (${Date.now() - t0}ms)`);
        return { data: s.data, sumber: 'sonnet_mwapi' };
      }
      const alasanS = s.ok ? alasanTidakTerpakai(s.data) : s.alasan;
      setIstirahat(kSonnet, s);
      if (!adaCadangan) {
        console.error(`[${label}] Sonnet MWAPI juga gagal: ${alasanS} (tidak ada cadangan Anthropic)`);
        return null;
      }
      console.log(`[${label}] Sonnet MWAPI gagal: ${alasanS}`);
    }
  }

  // ── Tingkat 3: Anthropic direct ──
  if (!adaCadangan) {
    console.error(`[${label}] Tidak ada cadangan yang bisa dipakai`);
    return null;
  }
  const tFb = Math.max(Math.min(tFallback, sisa()), 3000);
  console.log(`[${label}] ⚡ Fallback ke Anthropic direct...`);
  const f = await kirimSekali(fallback.base || ANTHROPIC_BASE, fallback.key, body, tFb);
  if (f.ok && bisaDipakai(f.data)) {
    console.log(`[${label}] ✅ Fallback berhasil`);
    return { data: f.data, sumber: 'fallback' };
  }
  console.error(`[${label}] Fallback juga gagal: ${f.ok ? alasanTidakTerpakai(f.data) : f.alasan}`);
  return null;
}

/* ── STRIP THINKING LEAK — hapus reasoning yang bocor ke output ── */
function stripThinkingLeak(text) {
  if (!text) return text;

  // Kalau ada "Final answer:" → pakai teks setelahnya saja (itu jawaban yang sudah direvisi)
  const finalMatch = text.match(/\n\n\s*Final answer:\s*\n+([\s\S]+)$/i);
  if (finalMatch) {
    const final = finalMatch[1].trim();
    if (final.length >= 10) {
      console.log(`[stripThinking] Pakai "Final answer" (${text.length} → ${final.length} chars)`);
      return final;
    }
  }

  // Strip pola thinking: "Wait,", "Let me think", "Actually,", "Hmm,", dll
  const thinkingPattern = /\n\n(?:Wait|Actually|Hmm|Let me|I need to|I should|I think|No,|Also,|Hold on|Okay so|The aturan|However,|But wait)[^\n]*(?:\n(?![\n])[^\n]*)*/gi;
  let cleaned = text.replace(thinkingPattern, '');
  cleaned = cleaned.replace(/\n{3,}/g, '\n\n').trim();
  if (cleaned !== text) {
    console.log(`[stripThinking] Stripped ${text.length - cleaned.length} chars of leaked reasoning`);
  }
  return cleaned;
}

/* ── CALL CLAUDE ──────────────────────────────────────────── */
async function callClaude(systemPrompt, messages, model = 'claude-haiku-5-5', apiKey = null, baseUrl = null, fallback = null) {
  const key = apiKey;
  if (!key) throw new Error('API key AI belum diset (cek Settings atau Product)');

  // Primary 25 detik, cadangan 25 detik (Vercel limit 60 detik).
  // Normal (log 18 Des): balasan utama MWAPI 6–10 detik; 429 MWAPI balik ~0,2 detik.
  const hasil = await panggilAI({
    key, base: baseUrl || ANTHROPIC_BASE, fallback,
    body: { model, max_tokens: 2048, system: systemPrompt, messages },
    timeoutMs: 25000, fallbackTimeoutMs: 25000, label: 'callClaude',
  });
  const text = teksPertama(hasil?.data);
  return text ? stripThinkingLeak(text) : '';
}


module.exports = { resolveAI, panggilAI, callClaude, teksPertama, ANTHROPIC_BASE };
