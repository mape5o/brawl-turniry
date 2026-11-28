CREATE TABLE IF NOT EXISTS teams (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  color TEXT DEFAULT '#6c3df0'
);
CREATE TABLE IF NOT EXISTS players (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  team_id INTEGER NOT NULL,
  nick TEXT NOT NULL,
  tag TEXT DEFAULT '',
  role TEXT DEFAULT 'Основа',
  main TEXT DEFAULT '',
  trophies INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS matches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  team1 INTEGER NOT NULL,
  team2 INTEGER NOT NULL,
  score1 INTEGER DEFAULT 0,
  score2 INTEGER DEFAULT 0,
  tournament TEXT DEFAULT '',
  played_at TEXT DEFAULT ''
);

-- Примеры (можно удалить потом через админку)
INSERT INTO teams (name, color) VALUES ('Night Owls', '#6c3df0'), ('Красные Кактусы', '#e8336d');
INSERT INTO players (team_id, nick, tag, role, main, trophies) VALUES
 (1, 'Owl_Prime', '#2PQ8L9', 'Капитан', 'Мортис', 41200),
 (1, 'Silent', '#8YRC02', 'Основа', 'Кроу', 37800),
 (1, 'Pixel', '#9LQ2VP', 'Основа', 'Пайпер', 35100),
 (2, 'Спайк_Лорд', '#PJ0U8C', 'Капитан', 'Спайк', 39900),
 (2, 'Колючка', '#Y9G2QR', 'Основа', 'Эль Примо', 36400),
 (2, 'Дикарь', '#2CV0LP', 'Основа', 'Булл', 34800);
INSERT INTO matches (team1, team2, score1, score2, tournament, played_at) VALUES (1, 2, 2, 1, 'Открытый кубок', '2026-11-20');
