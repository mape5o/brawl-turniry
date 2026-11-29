// API сайта. Cloudflare Pages Functions + база D1 (привязка DB).
// Пароль админки: переменная ADMIN_PASSWORD.
const json = (d, s = 200) => new Response(JSON.stringify(d), {
  status: s, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
});
const int = v => Number.parseInt(v, 10) || 0;
const str = (v, n = 80) => String(v ?? "").trim().slice(0, n);
const IMG = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
const okImg = (v, max) => typeof v === "string" && v.length <= max && IMG.test(v);
const STATUS = ["open", "live", "done"];
const color = c => /^#[0-9a-fA-F]{6}$/.test(c) ? c : "#6c3df0";
const bad = msg => json({ error: msg }, 400);

async function serveImg(db, [table, col], id, priv = false) {
  const row = await db.prepare(`SELECT ${col} AS img FROM ${table} WHERE id = ?`).bind(id).first();
  const m = row?.img?.match(/^data:(image\/(?:png|jpeg|webp));base64,(.+)$/);
  if (!m) return new Response("Not found", { status: 404 });
  const bin = Uint8Array.from(atob(m[2]), c => c.charCodeAt(0));
  return new Response(bin, { headers: { "content-type": m[1], "cache-control": priv ? "private, no-store" : "public, max-age=86400", "x-content-type-options": "nosniff" } });
}

export async function onRequest({ request, env, params }) {
  const parts = params.path || [];
  const path = parts.join("/");
  const isAdmin = !!env.ADMIN_PASSWORD && request.headers.get("x-admin-password") === env.ADMIN_PASSWORD;
  const db = env.DB;
  if (!db) return json({ error: "База D1 не подключена (binding DB)" }, 500);
  try {
    if (request.method === "GET" && (parts[0] === "shot" || parts[0] === "applogo")) {
      if (!isAdmin) return json({ error: "Неверный пароль" }, 401);   // скриншоты видит только админ
      return serveImg(db, parts[0] === "shot" ? ["app_players", "shot"] : ["applications", "logo"], int(parts[1]), true);
    }
    if (request.method === "GET" && parts[0] === "img") return serveImg(db, ["tournaments", "image"], int(parts[1]));
    if (request.method === "GET" && parts[0] === "logo") return serveImg(db, ["teams", "logo"], int(parts[1]));
    if (request.method === "GET" && path === "data") {
      const [teams, players, matches, tournaments] = await Promise.all([
        db.prepare("SELECT id, name, color, LENGTH(logo) AS logo_v FROM teams ORDER BY id").all()
          .catch(() => db.prepare("SELECT * FROM teams ORDER BY id").all()),
        db.prepare("SELECT * FROM players ORDER BY id").all(),
        db.prepare("SELECT * FROM matches ORDER BY played_at DESC, id DESC").all(),
        db.prepare("SELECT id, name, status, prize, contact, starts_at, info, CASE WHEN image <> '' THEN 1 ELSE 0 END AS has_image, LENGTH(image) AS image_v FROM tournaments ORDER BY id DESC")
          .all().catch(() => ({ results: [] }))
      ]);
      return json({ teams: teams.results, players: players.results, matches: matches.results, tournaments: tournaments.results });
    }
    if (request.method === "POST" && path === "apply") {
      const b = await request.json().catch(() => null);
      if (!b || typeof b !== "object") return bad("Некорректная заявка");
      if (str(b.website)) return json({ ok: true });                  // ловушка для ботов
      const name = str(b.name, 40);
      const pl = Array.isArray(b.players) ? b.players.slice(0, 8) : [];
      const nicks = pl.map(p => str(p && p.nick, 40));
      if (name.length < 2 || !pl.length) return bad("Заполните название и игроков");
      if (nicks.some(n => !n) || new Set(nicks.map(n => n.toLowerCase())).size !== nicks.length) return bad("Ники не подходят");
      if (pl.some(p => !okImg(p && p.shot, 350000))) return bad("Нужны скриншоты профилей");
      const cap = int(b.captain);
      if (cap < 0 || cap >= pl.length) return bad("Выберите капитана");
      const tg = String(b.contact ?? "").trim().replace(/^(https?:\/\/)?t\.me\//i, "").replace(/^@/, "");
      if (!/^[A-Za-z0-9_]{5,32}$/.test(tg)) return bad("Укажите Telegram");
      const logo = typeof b.logo === "string" ? b.logo : "";
      if (logo && !okImg(logo, 300000)) return bad("Логотип не подошёл");
      // защита от спама: не больше 3 заявок в час с одного адреса и не больше 200 в очереди
      const ipRaw = request.headers.get("cf-connecting-ip") || "";
      const dig = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(ipRaw + (env.ADMIN_PASSWORD || "")));
      const iph = [...new Uint8Array(dig)].map(x => x.toString(16).padStart(2, "0")).join("").slice(0, 32);
      const recent = await db.prepare("SELECT COUNT(*) AS c FROM applications WHERE ip = ? AND created_at > ?").bind(iph, new Date(Date.now() - 3600000).toISOString()).first();
      const total = await db.prepare("SELECT COUNT(*) AS c FROM applications").first();
      if ((recent?.c || 0) >= 3 || (total?.c || 0) >= 200) return json({ error: "Слишком много заявок" }, 429);
      const r = await db.prepare("INSERT INTO applications (name, color, logo, contact, captain, ip, created_at) VALUES (?,?,?,?,?,?,?)")
        .bind(name, color(b.color), logo, "@" + tg, cap, iph, new Date().toISOString()).run();
      const appId = r.meta.last_row_id;
      try {
        await db.batch(pl.map((p, i) => db.prepare("INSERT INTO app_players (app_id, pos, nick, shot) VALUES (?,?,?,?)").bind(appId, i, nicks[i], p.shot)));
      } catch (e) {
        await db.prepare("DELETE FROM applications WHERE id = ?").bind(appId).run();
        throw e;
      }
      return json({ ok: true });
    }
    if (request.method === "POST" && path === "admin") {
      if (!env.ADMIN_PASSWORD || request.headers.get("x-admin-password") !== env.ADMIN_PASSWORD)
        return json({ error: "Неверный пароль" }, 401);
      const b = await request.json();
      const id = int(b.id);
      const logo = typeof b.logo === "string" ? b.logo : "";
      const img = typeof b.image === "string" ? b.image : "";
      switch (b.action) {
        case "check": break;
        case "addTeam":
          if (!str(b.name)) return bad("Введите название");
          if (logo && !okImg(logo, 300000)) return bad("Логотип не подошёл");
          await db.prepare("INSERT INTO teams (name, color, logo) VALUES (?, ?, ?)").bind(str(b.name), color(b.color), logo).run(); break;
        case "addPlayer":
          if (!str(b.nick) || !int(b.team_id)) return bad("Нужны ник и команда");
          await db.prepare("INSERT INTO players (team_id, nick, tag, role, main, trophies) VALUES (?,?,?,?,?,?)")
            .bind(int(b.team_id), str(b.nick), str(b.tag, 20), str(b.role, 30), str(b.main, 30), int(b.trophies)).run(); break;
        case "addMatch":
          if (!int(b.team1) || !int(b.team2) || int(b.team1) === int(b.team2)) return bad("Выберите две разные команды");
          await db.prepare("INSERT INTO matches (team1, team2, score1, score2, tournament, played_at) VALUES (?,?,?,?,?,?)")
            .bind(int(b.team1), int(b.team2), int(b.score1), int(b.score2), str(b.tournament), str(b.played_at, 10)).run(); break;
        case "addTournament":
          if (!str(b.name)) return bad("Введите название");
          if (img && !okImg(img, 700000)) return bad("Картинка не подошла");
          await db.prepare("INSERT INTO tournaments (name, status, prize, contact, starts_at, info, image) VALUES (?,?,?,?,?,?,?)")
            .bind(str(b.name), STATUS.includes(b.status) ? b.status : "open", str(b.prize), str(b.contact, 40), str(b.starts_at, 10), str(b.info, 2000), img).run(); break;
        case "update":
          if (b.table === "teams") {
            if (!str(b.name)) return bad("Введите название");
            if (logo && !okImg(logo, 300000)) return bad("Логотип не подошёл");
            await db.prepare("UPDATE teams SET name = ?, color = ? WHERE id = ?").bind(str(b.name), color(b.color), id).run();
            if (logo) await db.prepare("UPDATE teams SET logo = ? WHERE id = ?").bind(logo, id).run();
          } else if (b.table === "players") {
            if (!str(b.nick) || !int(b.team_id)) return bad("Нужны ник и команда");
            await db.prepare("UPDATE players SET team_id = ?, nick = ?, tag = ?, role = ?, trophies = ? WHERE id = ?")
              .bind(int(b.team_id), str(b.nick), str(b.tag, 20), str(b.role, 30), int(b.trophies), id).run();
          } else if (b.table === "matches") {
            if (!int(b.team1) || !int(b.team2) || int(b.team1) === int(b.team2)) return bad("Выберите две разные команды");
            await db.prepare("UPDATE matches SET team1 = ?, team2 = ?, score1 = ?, score2 = ?, tournament = ?, played_at = ? WHERE id = ?")
              .bind(int(b.team1), int(b.team2), int(b.score1), int(b.score2), str(b.tournament), str(b.played_at, 10), id).run();
          } else if (b.table === "tournaments") {
            if (!str(b.name)) return bad("Введите название");
            if (img && !okImg(img, 700000)) return bad("Картинка не подошла");
            await db.prepare("UPDATE tournaments SET name = ?, status = ?, prize = ?, contact = ?, starts_at = ?, info = ? WHERE id = ?")
              .bind(str(b.name), STATUS.includes(b.status) ? b.status : "open", str(b.prize), str(b.contact, 40), str(b.starts_at, 10), str(b.info, 2000), id).run();
            if (img) await db.prepare("UPDATE tournaments SET image = ? WHERE id = ?").bind(img, id).run();
          } else return bad("Неизвестная таблица");
          break;
        case "listApps": {
          const apps = (await db.prepare("SELECT id, name, color, contact, captain, created_at, CASE WHEN logo <> '' THEN 1 ELSE 0 END AS has_logo FROM applications ORDER BY id").all()).results;
          const pls = (await db.prepare("SELECT id, app_id, pos, nick FROM app_players ORDER BY app_id, pos").all()).results;
          return json({ ok: true, apps: apps.map(a => ({ ...a, players: pls.filter(x => x.app_id === a.id) })) });
        }
        case "acceptApp": {
          const a = await db.prepare("SELECT * FROM applications WHERE id = ?").bind(id).first();
          if (!a) return bad("Заявка не найдена");
          const pls = (await db.prepare("SELECT * FROM app_players WHERE app_id = ? ORDER BY pos").bind(id).all()).results;
          const r = await db.prepare("INSERT INTO teams (name, color, logo) VALUES (?,?,?)").bind(a.name, a.color, a.logo).run();
          const tid = r.meta.last_row_id;
          await db.batch([
            ...pls.map(x => db.prepare("INSERT INTO players (team_id, nick, tag, role, main, trophies) VALUES (?,?,?,?,?,?)").bind(tid, x.nick, "", x.pos === a.captain ? "Капитан" : "Основа", "", 0)),
            db.prepare("DELETE FROM app_players WHERE app_id = ?").bind(id),
            db.prepare("DELETE FROM applications WHERE id = ?").bind(id)
          ]);
          break;
        }
        case "rejectApp":
          await db.batch([db.prepare("DELETE FROM app_players WHERE app_id = ?").bind(id), db.prepare("DELETE FROM applications WHERE id = ?").bind(id)]);
          break;
        case "setStatus":
          if (!STATUS.includes(b.status)) return bad("Неизвестный статус");
          await db.prepare("UPDATE tournaments SET status = ? WHERE id = ?").bind(b.status, id).run(); break;
        case "delete":
          if (b.table === "teams") {
            await db.batch([
              db.prepare("DELETE FROM players WHERE team_id = ?").bind(id),
              db.prepare("DELETE FROM matches WHERE team1 = ? OR team2 = ?").bind(id, id),
              db.prepare("DELETE FROM teams WHERE id = ?").bind(id)
            ]);
          } else if (["players", "matches", "tournaments"].includes(b.table)) await db.prepare(`DELETE FROM ${b.table} WHERE id = ?`).bind(id).run();
          else return bad("Неизвестная таблица");
          break;
        default: return bad("Неизвестное действие");
      }
      return json({ ok: true });
    }
    return json({ error: "Не найдено" }, 404);
  } catch (e) {
    return json({ error: "Ошибка сервера" }, 500);
  }
}
