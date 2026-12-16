const NEWS_ID = /^[a-z0-9]{8}$/;
const VISITOR_ID = /^[a-f0-9]{32}$/;
const MINUTE = 60_000;
const DAY = 86_400_000;

function reply(data, status, corsHeaders) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {...corsHeaders, "Content-Type": "application/json; charset=UTF-8"}
  });
}

function fail(status, message) {
  const error = new Error(message);
  error.status = status;
  throw error;
}

function database(env) {
  if (!env.SOCIAL_DB || !env.AXNEWS_SESSION_SECRET) fail(503, "互动服务暂不可用");
  return env.SOCIAL_DB;
}

function checkNewsId(value) {
  const id = String(value || "").trim();
  if (!NEWS_ID.test(id)) fail(400, "新闻编号无效");
  return id;
}

function checkVisitorId(value) {
  const id = String(value || "").trim();
  if (!VISITOR_ID.test(id)) fail(400, "访客标识无效，请刷新页面重试");
  return id;
}

async function readJson(request) {
  if (Number(request.headers.get("Content-Length")) > 4096) fail(413, "输入过长");
  const reader = request.body?.getReader();
  if (!reader) fail(400, "请求内容为空");
  const chunks = [];
  let size = 0;
  while (true) {
    const {done, value} = await reader.read();
    if (done) break;
    size += value.length;
    if (size > 4096) {
      await reader.cancel();
      fail(413, "输入过长");
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  try {
    const data = JSON.parse(new TextDecoder().decode(bytes));
    if (!data || typeof data !== "object" || Array.isArray(data)) fail(400, "请求格式错误");
    return data;
  }
  catch { fail(400, "请求格式错误"); }
}

function requireSiteOrigin(request, allowedOrigins) {
  if (!allowedOrigins.includes(request.headers.get("Origin"))) {
    fail(403, "只能从阿谢国网站提交互动");
  }
}

async function requirePublishedNews(newsId, env, getNewsFile) {
  const file = await getNewsFile(env);
  if (!file.news.some(item => item.id === newsId)) fail(404, "新闻不存在或已删除");
}

async function fingerprint(value, prefix, env, signText) {
  database(env);
  return signText(prefix + value, env.AXNEWS_SESSION_SECRET);
}

async function summary(request, env, corsHeaders, signText) {
  const body = await readJson(request);
  const newsIds = [...new Set(Array.isArray(body.newsIds) ? body.newsIds.map(String) : [])];
  if (!newsIds.length || newsIds.length > 100 || newsIds.some(id => !NEWS_ID.test(id))) {
    fail(400, "新闻编号列表无效");
  }
  const visitor = body.visitorId ? checkVisitorId(body.visitorId) : "";
  const db = database(env);
  const places = newsIds.map(() => "?").join(",");
  const likes = await db.prepare(`SELECT news_id, COUNT(*) AS count FROM news_likes WHERE news_id IN (${places}) GROUP BY news_id`).bind(...newsIds).all();
  const comments = await db.prepare(`SELECT news_id, COUNT(*) AS count FROM news_comments WHERE hidden = 0 AND news_id IN (${places}) GROUP BY news_id`).bind(...newsIds).all();
  const stats = Object.fromEntries(newsIds.map(id => [id, {likes: 0, comments: 0, liked: false}]));
  for (const row of likes.results || []) stats[row.news_id].likes = Number(row.count);
  for (const row of comments.results || []) stats[row.news_id].comments = Number(row.count);
  if (visitor) {
    const hash = await fingerprint(visitor, "social-visitor:", env, signText);
    const mine = await db.prepare(`SELECT news_id FROM news_likes WHERE visitor_hash = ? AND news_id IN (${places})`).bind(hash, ...newsIds).all();
    for (const row of mine.results || []) stats[row.news_id].liked = true;
  }
  return reply({success: true, stats}, 200, corsHeaders);
}

async function listComments(url, env, corsHeaders) {
  const newsId = checkNewsId(url.searchParams.get("newsId"));
  const offset = Number(url.searchParams.get("offset") || 0);
  if (!Number.isInteger(offset) || offset < 0 || offset > 1000) fail(400, "分页位置无效");
  const rows = await database(env).prepare("SELECT id, news_id, author, body, created_at FROM news_comments WHERE news_id = ? AND hidden = 0 ORDER BY created_at DESC, id DESC LIMIT 21 OFFSET ?").bind(newsId, offset).all();
  const items = (rows.results || []).slice(0, 20).map(row => ({
    id: row.id, newsId: row.news_id, author: row.author, body: row.body, createdAt: row.created_at
  }));
  return reply({success: true, comments: items, hasMore: (rows.results || []).length > 20}, 200, corsHeaders);
}

async function addLike(request, env, corsHeaders, getNewsFile, signText) {
  const body = await readJson(request);
  const newsId = checkNewsId(body.newsId);
  const visitorId = checkVisitorId(body.visitorId);
  await requirePublishedNews(newsId, env, getNewsFile);
  const db = database(env);
  const visitorHash = await fingerprint(visitorId, "social-visitor:", env, signText);
  const existing = await db.prepare("SELECT 1 AS found FROM news_likes WHERE news_id = ? AND visitor_hash = ?").bind(newsId, visitorHash).first();
  if (!existing) {
    const ipHash = await fingerprint(request.headers.get("CF-Connecting-IP") || "unknown", "social-ip:", env, signText);
    const now = Date.now();
    const result = await db.prepare(`
      INSERT INTO news_likes (news_id, visitor_hash, ip_hash, created_at)
      SELECT ?, ?, ?, ?
      WHERE (SELECT COUNT(*) FROM news_likes WHERE ip_hash = ? AND created_at >= ?) < 30
        AND (SELECT COUNT(*) FROM news_likes WHERE ip_hash = ? AND created_at >= ?) < 300
      ON CONFLICT(news_id, visitor_hash) DO NOTHING
    `).bind(newsId, visitorHash, ipHash, now, ipHash, now - MINUTE, ipHash, now - DAY).run();
    if (!result.meta?.changes) {
      const duplicate = await db.prepare("SELECT 1 AS found FROM news_likes WHERE news_id = ? AND visitor_hash = ?").bind(newsId, visitorHash).first();
      if (!duplicate) fail(429, "点赞过于频繁，请稍后再试");
    }
  }
  const row = await db.prepare("SELECT COUNT(*) AS count FROM news_likes WHERE news_id = ?").bind(newsId).first();
  return reply({success: true, likes: Number(row?.count || 0), liked: true}, 200, corsHeaders);
}

async function addComment(request, env, corsHeaders, getNewsFile, signText) {
  const data = await readJson(request);
  const newsId = checkNewsId(data.newsId);
  if (data.author != null && typeof data.author !== "string") fail(400, "称呼格式无效");
  if (typeof data.body !== "string") fail(400, "评论格式无效");
  const author = String(data.author || "访客").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  const body = String(data.body || "").replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, "").trim();
  if (!author || author.length > 30) fail(400, "称呼应为 1–30 字");
  if (!body || body.length > 500) fail(400, "评论应为 1–500 字");
  await requirePublishedNews(newsId, env, getNewsFile);
  const db = database(env);
  const ipHash = await fingerprint(request.headers.get("CF-Connecting-IP") || "unknown", "social-ip:", env, signText);
  const now = Date.now();
  const id = crypto.randomUUID();
  const result = await db.prepare(`
    INSERT INTO news_comments (id, news_id, author, body, ip_hash, created_at)
    SELECT ?, ?, ?, ?, ?, ?
    WHERE (SELECT COUNT(*) FROM news_comments WHERE ip_hash = ? AND created_at >= ?) < 3
      AND (SELECT COUNT(*) FROM news_comments WHERE ip_hash = ? AND created_at >= ?) < 20
  `).bind(id, newsId, author, body, ipHash, now, ipHash, now - MINUTE, ipHash, now - DAY).run();
  if (!result.meta?.changes) fail(429, "评论发送过于频繁，请稍后再试");
  const row = await db.prepare("SELECT COUNT(*) AS count FROM news_comments WHERE news_id = ? AND hidden = 0").bind(newsId).first();
  return reply({success: true, comment: {id, newsId, author, body, createdAt: now}, count: Number(row?.count || 0)}, 201, corsHeaders);
}

async function listAdminComments(env, corsHeaders) {
  const rows = await database(env).prepare("SELECT id, news_id, author, body, created_at, hidden FROM news_comments ORDER BY created_at DESC LIMIT 100").all();
  return reply({success: true, comments: (rows.results || []).map(row => ({
    id: row.id, newsId: row.news_id, author: row.author, body: row.body,
    createdAt: row.created_at, hidden: Boolean(row.hidden)
  }))}, 200, corsHeaders);
}

async function moderateComment(request, env, corsHeaders) {
  const data = await readJson(request);
  const id = String(data.id || "");
  if (!/^[a-f0-9-]{36}$/.test(id) || typeof data.hidden !== "boolean") fail(400, "评论操作无效");
  const result = await database(env).prepare("UPDATE news_comments SET hidden = ? WHERE id = ?").bind(data.hidden ? 1 : 0, id).run();
  if (!result.meta?.changes) fail(404, "评论不存在");
  return reply({success: true}, 200, corsHeaders);
}

export async function handleSocialRequest(request, env, corsHeaders, url, services) {
  try {
    const {allowedOrigins, requireAuth, getNewsFile, signText} = services;
    if (request.method === "POST") requireSiteOrigin(request, allowedOrigins);
    const path = url.pathname;
    if (path === "/social/summary" && request.method === "POST") return summary(request, env, corsHeaders, signText);
    if (path === "/social/comments" && request.method === "GET") return listComments(url, env, corsHeaders);
    if (path === "/social/like" && request.method === "POST") return addLike(request, env, corsHeaders, getNewsFile, signText);
    if (path === "/social/comments" && request.method === "POST") return addComment(request, env, corsHeaders, getNewsFile, signText);
    if (path === "/social/admin/comments" && request.method === "GET") {
      await requireAuth(request, env);
      return listAdminComments(env, corsHeaders);
    }
    if (path === "/social/admin/moderate" && request.method === "POST") {
      await requireAuth(request, env);
      return moderateComment(request, env, corsHeaders);
    }
    fail(404, "互动接口不存在");
  } catch (error) {
    if (!error.status) console.error("AXNews social API", error);
    return reply({success: false, error: error.status ? error.message : "互动服务暂不可用"}, error.status || 503, corsHeaders);
  }
}
