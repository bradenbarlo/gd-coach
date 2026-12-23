import { DurableObject } from "cloudflare:workers";
import { ask, buildMessages, networkOf, readRequest } from "./chat.js";

const MAX_BODY = 8192;
const WAIT_MS = 3000;

// Counts replies. There is one of these for the whole server, so the totals are exact.
export class Limiter extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.lastAsk = new Map();
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS uses (day TEXT, who TEXT, n INTEGER, PRIMARY KEY (day, who))");
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS salt (day TEXT PRIMARY KEY, value TEXT)");
  }

  count(day, who) {
    return this.ctx.storage.sql.exec("SELECT n FROM uses WHERE day = ? AND who = ?", day, who).toArray()[0]?.n ?? 0;
  }

  add(day, who, n) {
    this.ctx.storage.sql.exec(
      "INSERT INTO uses VALUES (?, ?, MAX(0, ?)) ON CONFLICT (day, who) DO UPDATE SET n = MAX(0, n + ?)", day, who, n, n
    );
  }

  // Addresses are only stored scrambled, with a key that is thrown away every day.
  async hash(day, network) {
    const sql = this.ctx.storage.sql;
    if (!sql.exec("SELECT 1 FROM salt WHERE day = ?", day).toArray().length) {
      sql.exec("DELETE FROM salt");
      sql.exec("DELETE FROM uses WHERE day <> ?", day);
      sql.exec("INSERT INTO salt VALUES (?, ?)", day, crypto.randomUUID());
      this.lastAsk.clear();
    }
    const salt = sql.exec("SELECT value FROM salt WHERE day = ?", day).one().value;
    const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(salt + network));
    return "p" + [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }

  async take(network, playerMax, totalMax) {
    const day = new Date().toISOString().slice(0, 10);
    const who = await this.hash(day, network);
    const now = Date.now();
    if (now - (this.lastAsk.get(who) ?? 0) < WAIT_MS) return { error: "slow_down" };
    const used = this.count(day, who);
    if (used >= playerMax) return { error: "player_limit" };
    if (this.count(day, "all") >= totalMax) return { error: "daily_limit" };
    this.lastAsk.set(who, now);
    this.add(day, who, 1);
    this.add(day, "all", 1);
    return { day, who, left: playerMax - used - 1 };
  }

  // A reply that failed shouldn't cost the player anything.
  giveBack(day, who) {
    this.add(day, who, -1);
    this.add(day, "all", -1);
  }
}

const json = (data, status = 200) => Response.json(data, { status, headers: { "cache-control": "no-store" } });

export default {
  async fetch(request, env) {
    if (new URL(request.url).pathname !== "/chat") return json({ error: "not_found" }, 404);
    if (request.method !== "POST") return json({ error: "use_post" }, 405);
    const size = Number(request.headers.get("content-length") ?? NaN);
    if (!(size <= MAX_BODY)) return json({ error: "too_big" }, 413);

    let chat = null;
    try {
      chat = readRequest(await request.json());
    } catch {}
    if (!chat) return json({ error: "bad_request" }, 400);

    const limiter = env.LIMITER.get(env.LIMITER.idFromName("all"));
    const network = networkOf(request.headers.get("cf-connecting-ip") ?? "unknown");
    const spot = await limiter.take(network, Number(env.PLAYER_DAILY), Number(env.TOTAL_DAILY));
    if (spot.error) return json({ error: spot.error }, 429);

    try {
      const reply = await ask(env, buildMessages(chat));
      if (!reply) throw new Error("empty reply");
      return json({ reply, left: spot.left });
    } catch (e) {
      // the error only, never what the player wrote
      console.error("AI failed:", e?.message);
      await limiter.giveBack(spot.day, spot.who);
      return json({ error: "unavailable" }, 503);
    }
  },
};
