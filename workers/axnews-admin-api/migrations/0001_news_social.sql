CREATE TABLE IF NOT EXISTS news_likes (
  news_id TEXT NOT NULL,
  visitor_hash TEXT NOT NULL,
  ip_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (news_id, visitor_hash)
);

CREATE INDEX IF NOT EXISTS news_likes_ip_created
  ON news_likes (ip_hash, created_at);

CREATE TABLE IF NOT EXISTS news_comments (
  id TEXT PRIMARY KEY,
  news_id TEXT NOT NULL,
  author TEXT NOT NULL,
  body TEXT NOT NULL,
  ip_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  hidden INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0, 1))
);

CREATE INDEX IF NOT EXISTS news_comments_article_created
  ON news_comments (news_id, hidden, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS news_comments_ip_created
  ON news_comments (ip_hash, created_at);
