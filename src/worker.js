import { DurableObject } from "cloudflare:workers";
import page from "../rebrand-planner.html";
import login from "./login.html";
import client from "./client.txt";

const COOKIE = "__Host-planner";
const YEAR = 400 * 86400; // browsers cap cookies at 400 days
const MAX_DOC = 1_000_000;
const MAX_PICTURE = 10_000_000;
const CHUNK = 1_500_000; // a stored row can hold at most 2 MB
const PICTURES = ["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif"];

const swap = (html, from, to) => {
  if (!html.includes(from)) throw new Error("Planner page changed, text not found: " + from);
  return html.replace(from, () => to);
};
let PAGE = swap(page, "<script>", `<script>${client}</script>\n<script>`);
PAGE = swap(PAGE, "Check that you’re online and signed in to Claude.", "Check that you’re online.");
PAGE = swap(PAGE, "Sign in to Claude and open this page again.", "Open this page again.");
PAGE = swap(PAGE, "'Saved to your account.'", "'Saved.'");
PAGE = PAGE.replace(/<meta name="claude:search"[^>]*>/, '<meta name="robots" content="noindex">');

// Review copy: the same page without the storage client, so entries stay in each visitor's own browser.
let REVIEW = swap(page, "You’re looking at the file on its own, so entries save in this browser only.", "This is a review copy. What you write stays in this browser, and nobody else can see it.");
REVIEW = swap(REVIEW, "Pictures work in the published planner.", "Pictures are switched off in this review copy.");
REVIEW = REVIEW.replace(/<meta name="claude:search"[^>]*>/, '<meta name="robots" content="noindex">');

const enc = new TextEncoder();
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const sha = (s) => crypto.subtle.digest("SHA-256", enc.encode(s));
const passcode = (env) => ((env.PASSCODE || "").trim().length >= 8 ? env.PASSCODE.trim() : null);

function html(body, status, host, extra = {}) {
  return new Response(body, {
    status,
    headers: {
      "content-type": "text/html;charset=utf-8",
      "cache-control": "no-store",
      "referrer-policy": "same-origin",
      "x-content-type-options": "nosniff",
      "x-robots-tag": "noindex",
      "content-security-policy":
        "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline' https://fonts.googleapis.com; " +
        `font-src https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self' wss://${host}; ` +
        "form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
      ...extra,
    },
  });
}
const loginPage = (host, error, status = 200) =>
  html(
    login.replace("<!--BODY-->", () =>
      `<h1>My 2027 rebrand</h1>${error ? `<p class="e" role="alert">${error}</p>` : "<p>Enter your passcode to open your planner.</p>"}` +
      `<form method="post" action="/login"><label>Passcode<input type="password" name="passcode" autocomplete="current-password" required autofocus></label><button>Open my planner</button></form>`),
    status, host);

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const code = passcode(env);
    const home = url.pathname === "/" && request.method === "GET";
    const review = env.REVIEW === "on"; // while on, "/" is open to everyone and the owner signs in at /login
    if (!code && review && home) return html(REVIEW, 200, url.host);
    if (!code)
      return html(login.replace("<!--BODY-->", () => "<h1>Almost ready</h1><p>This planner stays locked until its owner sets a passcode of at least 8 characters.</p>"), 503, url.host);

    const store = env.PLANNER.getByName("planner");
    const post = request.method === "POST";
    const socket = request.headers.get("upgrade") === "websocket";
    // Only this site's own pages may write or open the live connection.
    if ((post || socket) && request.headers.get("origin") !== url.origin) return new Response("Forbidden", { status: 403 });

    if (post && url.pathname === "/login") {
      if (Number(request.headers.get("content-length") || 0) > 5000) return new Response("Too large", { status: 413 });
      const form = await request.formData().catch(() => null);
      const token = await store.signIn(String(form?.get("passcode") || "").trim(), code, request.headers.get("cf-connecting-ip") || "local");
      if (token === "wait") return loginPage(url.host, "Too many tries. Wait 15 minutes, then try again.", 429);
      if (!token) return loginPage(url.host, "That passcode didn’t match. Try again.", 401);
      return new Response(null, {
        status: 303,
        headers: { location: "/", "cache-control": "no-store", "set-cookie": `${COOKIE}=${token}; Path=/; Max-Age=${YEAR}; HttpOnly; Secure; SameSite=Lax` },
      });
    }

    const token = (request.headers.get("cookie") || "").split(/;\s*/).find((c) => c.startsWith(COOKIE + "="))?.slice(COOKIE.length + 1);
    if (!token || !(await store.check(token, code))) {
      if (home && review) return html(REVIEW, 200, url.host);
      return home || (url.pathname === "/login" && !post) ? loginPage(url.host) : new Response("Sign in first", { status: 401 });
    }
    if (url.pathname === "/login") return new Response(null, { status: 303, headers: { location: "/" } });

    if (home) return html(PAGE, 200, url.host);
    if (url.pathname === "/api/me") return new Response("ok", { headers: { "cache-control": "no-store" } });
    if (url.pathname === "/api/live" && socket) return store.fetch(request);
    if (url.pathname === "/api/doc" && post) {
      const text = await request.text();
      if (text.length > MAX_DOC) return new Response("Too large", { status: 413 });
      let body;
      try { body = JSON.parse(text); } catch { return new Response("Bad request", { status: 400 }); }
      const { id, patch } = body || {};
      if (!/^[a-z][\w-]{0,40}$/.test(id) || !isMap(patch)) return new Response("Bad request", { status: 400 });
      const saved = await store.save(id, patch);
      return saved ? new Response(saved, { headers: { "content-type": "application/json" } }) : new Response("Too large", { status: 413 });
    }
    if (url.pathname === "/api/picture" && post) {
      const type = request.headers.get("content-type");
      if (!PICTURES.includes(type)) return new Response("Unsupported type", { status: 415 });
      if (Number(request.headers.get("content-length") || 0) > MAX_PICTURE) return new Response("Too large", { status: 413 });
      const data = await request.arrayBuffer();
      if (!data.byteLength || data.byteLength > MAX_PICTURE) return new Response("Too large", { status: 413 });
      return Response.json({ id: await store.addPicture(type, data) });
    }
    const pic = url.pathname.match(/^\/_blob\/([\w-]+)$/);
    if (pic && request.method === "GET") {
      const found = await store.picture(pic[1]);
      if (!found) return new Response("Not found", { status: 404 });
      return new Response(found.data, {
        headers: { "content-type": found.type, "cache-control": "private, max-age=31536000, immutable", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox" },
      });
    }
    return new Response("Not found", { status: 404 });
  },
};

const isMap = (x) => x !== null && typeof x === "object" && !Array.isArray(x);
function merge(a, b) {
  const out = isMap(a) ? { ...a } : {};
  for (const [k, v] of Object.entries(b)) if (k !== "__proto__") out[k] = isMap(v) ? merge(out[k], v) : v;
  return out;
}

/** Holds the whole planner: one row per day, week or month, plus uploaded pictures. */
export class Planner extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS docs (id TEXT PRIMARY KEY, data TEXT NOT NULL, rev INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS pictures (id TEXT, part INTEGER, type TEXT, data BLOB, PRIMARY KEY (id, part));
      CREATE TABLE IF NOT EXISTS tries (ip TEXT, at INTEGER);
      CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);`);
    this.sql.exec("INSERT OR IGNORE INTO meta VALUES ('key', ?)", hex(crypto.getRandomValues(new Uint8Array(32))));
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  // The passcode is part of the key, so changing it signs every device out.
  async key(code) {
    const secret = this.sql.exec("SELECT v FROM meta WHERE k='key'").one().v;
    return crypto.subtle.importKey("raw", await sha(secret + ":" + code), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
  }
  async signIn(given, code, ip) {
    const now = Date.now();
    this.sql.exec("DELETE FROM tries WHERE at < ?", now - 15 * 60_000);
    const mine = this.sql.exec("SELECT count(*) n FROM tries WHERE ip = ?", ip).one().n;
    const all = this.sql.exec("SELECT count(*) n FROM tries").one().n;
    if (mine >= 8 || all >= 200) return "wait";
    this.sql.exec("INSERT INTO tries VALUES (?, ?)", ip, now); // counted first, so parallel guesses can't slip through
    if (!crypto.subtle.timingSafeEqual(await sha(given), await sha(code))) return null;
    this.sql.exec("DELETE FROM tries WHERE ip = ?", ip);
    const until = String(now + YEAR * 1000);
    return until + "." + hex(await crypto.subtle.sign("HMAC", await this.key(code), enc.encode(until)));
  }
  async check(token, code) {
    const [until, sig] = token.split(".");
    if (!/^\d+$/.test(until) || Number(until) < Date.now() || !/^[0-9a-f]{64}$/.test(sig || "")) return false;
    const bytes = Uint8Array.from(sig.match(/../g), (h) => parseInt(h, 16));
    return crypto.subtle.verify("HMAC", await this.key(code), bytes, enc.encode(until));
  }

  save(id, patch) {
    const row = this.sql.exec("SELECT data, rev FROM docs WHERE id = ?", id).toArray()[0];
    const data = JSON.stringify(merge(row ? JSON.parse(row.data) : {}, patch));
    if (data.length > MAX_DOC) return null;
    const rev = (row?.rev || 0) + 1;
    this.sql.exec("INSERT INTO docs VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data, rev = excluded.rev", id, data, rev);
    const message = `{"id":${JSON.stringify(id)},"rev":${rev},"data":${data}}`;
    for (const ws of this.ctx.getWebSockets()) try { ws.send(message); } catch {}
    return message;
  }

  addPicture(type, data) {
    const id = crypto.randomUUID();
    this.ctx.storage.transactionSync(() => {
      for (let i = 0; i * CHUNK < data.byteLength; i++)
        this.sql.exec("INSERT INTO pictures VALUES (?, ?, ?, ?)", id, i, type, data.slice(i * CHUNK, (i + 1) * CHUNK));
    });
    return id;
  }
  picture(id) {
    const rows = this.sql.exec("SELECT type, data FROM pictures WHERE id = ? ORDER BY part", id).toArray();
    if (!rows.length) return null;
    const data = new Uint8Array(rows.reduce((n, r) => n + r.data.byteLength, 0));
    let at = 0;
    for (const r of rows) { data.set(new Uint8Array(r.data), at); at += r.data.byteLength; }
    return { type: rows[0].type, data };
  }

  fetch() {
    const [browser, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    const all = this.sql.exec("SELECT id, data, rev FROM docs").toArray();
    server.send(`{"all":[${all.map((r) => `{"id":${JSON.stringify(r.id)},"rev":${r.rev},"data":${r.data}}`).join(",")}]}`);
    return new Response(null, { status: 101, webSocket: browser });
  }
  webSocketMessage() {}
  webSocketClose(ws) { try { ws.close(); } catch {} }
}
