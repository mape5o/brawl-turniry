// API сайта. Cloudflare Pages Functions + база D1 (привязка DB).
// Пароль админки: переменная ADMIN_PASSWORD.
const json = (d, s = 200) => new Response(JSON.stringify(d), {
  status: s, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
});
const int = v => Number.parseInt(v, 10) || 0;
const str = (v, n = 80) => String(v ?? "").trim().slice(0, n);
const IMG = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
const STATUS = ["open", "live", "done"];

export async function onRequest({ request, env, params }) {
  const parts = params.path || [];
  const path = parts.join("/");
  const db = env.DB;
  if (!db) return json({ error: "База D1 не подключена (binding DB)" }, 500);
  try {
    if (request.method === "GET" && parts[0] === "img") {
      const row = await db.prepare("SELECT image FROM tournaments WHERE id = ?").bind(int(parts[1])).first();
      const m = row?.image?.match(/^data:(image\/(?:png|jpeg|webp));base64,(.+)$/);
      if (!m) return new Response("Not found", { status: 404 });
      const bin = Uint8Array.from(atob(m[2]), c => c.charCodeAt(0));
      return new Response(bin, { headers: { "content-type": m[1], "cache-control": "public, max-age=86400", "x-content-type-options": "nosniff" } });
    }
    if (request.method === "GET" && path === "data") {
      const [teams, players, matches, tournaments] = await Promise.all([
        db.prepare("SELECT * FROM teams ORDER BY id").all(),
        db.prepare("SELECT * FROM players ORDER BY id").all(),
        db.prepare("SELECT * FROM matches ORDER BY played_at DESC, id DESC").all(),
        db.prepare("SELECT id, name, status, prize, contact, starts_at, info, CASE WHEN image <> '' THEN 1 ELSE 0 END AS has_image FROM tournaments ORDER BY id DESC")
          .all().catch(() => ({ results: [] }))
      ]);
      return json({ teams: teams.results, players: players.results, matches: matches.results, tournaments: tournaments.results });
    }
    if (request.method === "POST" && path === "admin") {
      if (!env.ADMIN_PASSWORD || request.headers.get("x-admin-password") !== env.ADMIN_PASSWORD)
        return json({ error: "Неверный пароль" }, 401);
      const b = await request.json();
      switch (b.action) {
        case "check": break;
        case "addTeam":
          if (!str(b.name)) return json({ error: "Введите название" }, 400);
          await db.prepare("INSERT INTO teams (name, color) VALUES (?, ?)")
            .bind(str(b.name), /^#[0-9a-fA-F]{6}$/.test(b.color) ? b.color : "#6c3df0").run(); break;
        case "addPlayer":
          if (!str(b.nick) || !int(b.team_id)) return json({ error: "Нужны ник и команда" }, 400);
          await db.prepare("INSERT INTO players (team_id, nick, tag, role, main, trophies) VALUES (?,?,?,?,?,?)")
            .bind(int(b.team_id), str(b.nick), str(b.tag, 20), str(b.role, 30), str(b.main, 30), int(b.trophies)).run(); break;
        case "addMatch":
          if (!int(b.team1) || !int(b.team2) || int(b.team1) === int(b.team2))
            return json({ error: "Выберите две разные команды" }, 400);
          await db.prepare("INSERT INTO matches (team1, team2, score1, score2, tournament, played_at) VALUES (?,?,?,?,?,?)")
            .bind(int(b.team1), int(b.team2), int(b.score1), int(b.score2), str(b.tournament), str(b.played_at, 10)).run(); break;
        case "addTournament": {
          if (!str(b.name)) return json({ error: "Введите название" }, 400);
          const img = typeof b.image === "string" ? b.image : "";
          if (img && (img.length > 700000 || !IMG.test(img))) return json({ error: "Картинка не подошла" }, 400);
          await db.prepare("INSERT INTO tournaments (name, status, prize, contact, starts_at, info, image) VALUES (?,?,?,?,?,?,?)")
            .bind(str(b.name), STATUS.includes(b.status) ? b.status : "open", str(b.prize), str(b.contact, 40), str(b.starts_at, 10), str(b.info, 2000), img).run(); break;
        }
        case "setStatus":
          if (!STATUS.includes(b.status)) return json({ error: "Неизвестный статус" }, 400);
          await db.prepare("UPDATE tournaments SET status = ? WHERE id = ?").bind(b.status, int(b.id)).run(); break;
        case "delete": {
          const id = int(b.id);
          if (b.table === "teams") {
            await db.batch([
              db.prepare("DELETE FROM players WHERE team_id = ?").bind(id),
              db.prepare("DELETE FROM matches WHERE team1 = ? OR team2 = ?").bind(id, id),
              db.prepare("DELETE FROM teams WHERE id = ?").bind(id)
            ]);
          } else if (b.table === "players") await db.prepare("DELETE FROM players WHERE id = ?").bind(id).run();
          else if (b.table === "matches") await db.prepare("DELETE FROM matches WHERE id = ?").bind(id).run();
          else if (b.table === "tournaments") await db.prepare("DELETE FROM tournaments WHERE id = ?").bind(id).run();
          else return json({ error: "Неизвестная таблица" }, 400);
          break;
        }
        default: return json({ error: "Неизвестное действие" }, 400);
      }
      return json({ ok: true });
    }
    return json({ error: "Не найдено" }, 404);
  } catch (e) {
    return json({ error: "Ошибка сервера" }, 500);
  }
}

