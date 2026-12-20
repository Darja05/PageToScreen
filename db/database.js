const Database = require('better-sqlite3');
const path = require('path');

const db = new Database(path.join(__dirname, 'pagetoscreen.sqlite'));

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS shelf_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    work_id TEXT NOT NULL,
    book_title TEXT NOT NULL,
    book_author TEXT,
    book_cover TEXT,
    book_status TEXT DEFAULT 'planned' CHECK(book_status IN ('planned', 'reading', 'completed')),
    book_rating INTEGER CHECK(book_rating BETWEEN 1 AND 5),
    screen_id TEXT,
    screen_title TEXT,
    screen_type TEXT, -- 'movie' or 'tv'
    screen_poster TEXT,
    screen_status TEXT DEFAULT 'planned' CHECK(screen_status IN ('planned', 'watching', 'completed')),
    screen_rating INTEGER CHECK(screen_rating BETWEEN 1 AND 5),
    notes TEXT,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    UNIQUE(user_id, work_id)
  );

  CREATE TABLE IF NOT EXISTS votes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    work_id TEXT NOT NULL,
    book_title TEXT NOT NULL,
    choice TEXT NOT NULL CHECK(choice IN ('book', 'screen', 'both_good', 'both_bad')),
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    UNIQUE(user_id, work_id)
  );

  CREATE TABLE IF NOT EXISTS comments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    work_id TEXT NOT NULL,
    user_id INTEGER NOT NULL,
    content TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS api_cache (
    cache_key TEXT PRIMARY KEY,
    response_json TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_shelf_user ON shelf_items(user_id);
  CREATE INDEX IF NOT EXISTS idx_votes_work ON votes(work_id);
  CREATE INDEX IF NOT EXISTS idx_cache_expires ON api_cache(expires_at);
`);

// Migration for databases created before avatars were added
const hasAvatarColumn = db
  .prepare('PRAGMA table_info(users)')
  .all()
  .some((col) => col.name === 'avatar_url');

if (!hasAvatarColumn) {
  db.exec('ALTER TABLE users ADD COLUMN avatar_url TEXT');
}

module.exports = db;
