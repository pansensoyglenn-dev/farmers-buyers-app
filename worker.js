// Ani Market API. Static files are served by Cloudflare; only /api/* reaches this code.
const FIELDS = { product: [2, 80], price: [1, 40], quantity: [1, 40], farmer: [2, 80], address: [5, 160], phone: [7, 20], email: [0, 120], details: [0, 300] };
const COLS = "product, price, quantity, farmer, address, phone, email, details";
const reply = (data, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "no-store" } });

function clean(body) {
  const out = {};
  for (const [k, [min, max]] of Object.entries(FIELDS)) {
    const v = typeof body[k] === "string" ? body[k].trim() : "";
    if (v.length > max || v.length < min) return null;
    out[k] = v || null;
  }
  if (!/^[0-9+() -]+$/.test(out.phone)) return null;
  if (out.email && !/^[^@\s?&]+@[^@\s?&]+\.[^@\s?&]+$/.test(out.email)) return null;
  return body.consent === true ? out : null;
}

async function sameSecret(a, b) {
  const hash = s => crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  const [x, y] = (await Promise.all([hash(a), hash(b)])).map(h => new Uint8Array(h));
  return x.reduce((diff, byte, i) => diff | (byte ^ y[i]), 0) === 0;
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    const post = request.method === "POST";
    const body = post ? await request.json().catch(() => null) : null;
    if (post && (!body || typeof body !== "object")) return reply({ error: "bad request" }, 400);

    if (pathname === "/api/listings") {
      if (request.method === "GET") {
        const { results } = await env.DB.prepare(`SELECT ${COLS} FROM listings WHERE approved = 1 ORDER BY id DESC LIMIT 500`).all();
        return reply(results);
      }
      if (!post) return reply({ error: "not allowed" }, 405);
      if (body.website) return reply({ ok: true }, 201); // hidden field: only spam bots fill it
      const v = clean(body);
      if (!v) return reply({ error: "check your entries" }, 400);
      const waiting = await env.DB.prepare("SELECT COUNT(*) AS n FROM listings WHERE approved = 0").first();
      if (waiting.n >= 200) return reply({ error: "too many waiting, try later" }, 429);
      await env.DB.prepare(`INSERT INTO listings (${COLS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).bind(...Object.keys(FIELDS).map(k => v[k])).run();
      return reply({ ok: true }, 201);
    }

    if (pathname === "/api/admin" && post) {
      const saved = String(env.ADMIN_KEY || "").trim();
      if (!saved) return reply({ error: "no password set" }, 503);
      if (typeof body.key !== "string" || !(await sameSecret(body.key.trim(), saved))) return reply({ error: "wrong password" }, 401);
      const id = Number(body.id);
      if (body.action === "approve") await env.DB.prepare("UPDATE listings SET approved = 1 WHERE id = ?").bind(id).run();
      if (body.action === "hide") await env.DB.prepare("UPDATE listings SET approved = 0 WHERE id = ?").bind(id).run();
      if (body.action === "delete") await env.DB.prepare("DELETE FROM listings WHERE id = ?").bind(id).run();
      const { results } = await env.DB.prepare("SELECT * FROM listings ORDER BY approved, id DESC LIMIT 500").all();
      return reply(results);
    }

    return reply({ error: "not found" }, 404);
  }
};
