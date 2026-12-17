(() => {
  const API = window.AXNEWS_API_BASE || "https://axnews-admin-api.axie999666.workers.dev";
  const STRINGS = {
    zh: {
      like: "点赞", liked: "已点赞", comments: "评论", share: "转发", copied: "新闻链接已复制",
      shared: "已打开分享菜单", systemShare: "分享到其他软件", copyManual: "请复制这个链接：", copy: "复制链接", mail: "邮件", unavailable: "互动服务暂时不可用",
      loading: "正在读取评论…", empty: "还没有评论，来写第一条吧。", name: "称呼（可选）",
      namePlaceholder: "访客", body: "评论内容", bodyPlaceholder: "写下你的看法（最多 500 字）…",
      send: "发表评论", sending: "正在发送…", more: "查看更多评论", close: "收起评论",
      limit: "评论每次最多 500 字。请勿填写个人敏感信息。", retry: "请稍后重试"
    },
    en: {
      like: "Like", liked: "Liked", comments: "Comments", share: "Share", copied: "Article link copied",
      shared: "Share menu opened", systemShare: "Share to apps", copyManual: "Copy this link:", copy: "Copy link", mail: "Email", unavailable: "Interactions are unavailable right now",
      loading: "Loading comments…", empty: "No comments yet. Be the first to write one.", name: "Name (optional)",
      namePlaceholder: "Visitor", body: "Comment", bodyPlaceholder: "Share your thoughts (up to 500 characters)…",
      send: "Post comment", sending: "Sending…", more: "More comments", close: "Hide comments",
      limit: "Comments can be up to 500 characters. Please do not include sensitive personal information.", retry: "Please try again later"
    },
    ja: {
      like: "いいね", liked: "いいね済み", comments: "コメント", share: "共有", copied: "記事のリンクをコピーしました",
      shared: "共有メニューを開きました", systemShare: "アプリで共有", copyManual: "このリンクをコピーしてください：", copy: "リンクをコピー", mail: "メール", unavailable: "現在、交流機能を利用できません",
      loading: "コメントを読み込み中…", empty: "コメントはまだありません。最初のコメントをどうぞ。", name: "名前（任意）",
      namePlaceholder: "訪問者", body: "コメント", bodyPlaceholder: "ご意見を入力してください（最大500字）…",
      send: "投稿する", sending: "送信中…", more: "さらに表示", close: "コメントを閉じる",
      limit: "コメントは最大500字です。個人情報は入力しないでください。", retry: "しばらくしてから再試行してください"
    }
  };
  const stats = new Map();
  const comments = new Map();
  const open = new Set();
  const drafts = new Map();
  let visitorId = "";
  try {
    visitorId = localStorage.getItem("axnews-social-visitor") || "";
    if (!/^[a-f0-9]{32}$/.test(visitorId)) {
      visitorId = crypto.randomUUID().replaceAll("-", "");
      localStorage.setItem("axnews-social-visitor", visitorId);
    }
  } catch {
    visitorId = crypto.randomUUID().replaceAll("-", "");
  }

  const t = language => STRINGS[language] || STRINGS.zh;
  const cardFor = id => document.getElementById("news-" + id);
  const statusFor = id => cardFor(id)?.querySelector(".social-status");
  const textCount = number => Number.isFinite(number) ? String(number) : "—";
  async function api(path, options = {}) {
    const response = await axieApiFetch(API + path, options);
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.success) throw new Error(data.error || t(document.documentElement.lang).unavailable);
    return data;
  }
  function updateButtons(id, language) {
    const card = cardFor(id);
    if (!card) return;
    const s = stats.get(id) || {};
    const words = t(language);
    const like = card.querySelector(".social-like");
    const comment = card.querySelector(".social-open");
    like.textContent = `${s.liked ? words.liked : words.like} · ${textCount(s.likes)}`;
    like.disabled = Boolean(s.liked);
    like.setAttribute("aria-pressed", String(Boolean(s.liked)));
    comment.textContent = `${open.has(id) ? words.close : words.comments} · ${textCount(s.comments)}`;
    comment.setAttribute("aria-expanded", String(open.has(id)));
  }
  async function loadCounts(news) {
    const newsIds = news.map(item => item.id).filter(id => /^[a-z0-9]{8}$/.test(id));
    if (!newsIds.length) return;
    try {
      const result = await api("/social/summary", {
        method: "POST", headers: {"Content-Type": "application/json"},
        body: JSON.stringify({newsIds, visitorId})
      });
      for (const [id, value] of Object.entries(result.stats || {})) {
        stats.set(id, value);
        updateButtons(id, document.documentElement.lang);
      }
    } catch (error) {
      console.warn("AXNews interaction counts unavailable", error);
    }
  }
  async function loadComments(id, reset = false) {
    const state = comments.get(id) || {items: [], hasMore: false, loading: false};
    if (state.loading) return;
    if (reset) { state.items = []; state.hasMore = false; }
    state.loading = true;
    state.error = "";
    comments.set(id, state);
    renderPanel(id, document.documentElement.lang);
    try {
      const result = await api(`/social/comments?newsId=${encodeURIComponent(id)}&offset=${state.items.length}`);
      state.items.push(...result.comments);
      state.hasMore = Boolean(result.hasMore);
    } catch (error) {
      state.error = error.message;
    } finally {
      state.loading = false;
      renderPanel(id, document.documentElement.lang);
    }
  }
  function renderPanel(id, language) {
    const panel = cardFor(id)?.querySelector(".social-comments");
    if (!panel || !open.has(id)) return;
    const words = t(language);
    const state = comments.get(id) || {items: [], hasMore: false, loading: true};
    const draft = drafts.get(id) || {author: "", body: ""};
    panel.replaceChildren();
    const list = document.createElement("div");
    list.className = "social-comment-list";
    if (state.loading && !state.items.length) {
      const p = document.createElement("p"); p.className = "social-muted"; p.textContent = words.loading; list.append(p);
    } else if (!state.items.length && !state.error) {
      const p = document.createElement("p"); p.className = "social-muted"; p.textContent = words.empty; list.append(p);
    }
    for (const item of state.items) {
      const article = document.createElement("article");
      article.className = "social-comment";
      const heading = document.createElement("div");
      heading.className = "social-comment-heading";
      const name = document.createElement("strong"); name.textContent = item.author;
      const date = document.createElement("time");
      date.dateTime = new Date(item.createdAt).toISOString();
      date.textContent = new Intl.DateTimeFormat(language === "ja" ? "ja-JP" : language === "en" ? "en-US" : "zh-CN", {
        timeZone: "Asia/Tokyo", year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit"
      }).format(new Date(item.createdAt));
      heading.append(name, date);
      const body = document.createElement("p"); body.textContent = item.body;
      article.append(heading, body); list.append(article);
    }
    panel.append(list);
    if (state.hasMore) {
      const more = document.createElement("button"); more.type = "button"; more.className = "social-more";
      more.textContent = words.more; more.disabled = Boolean(state.loading);
      more.addEventListener("click", () => loadComments(id)); panel.append(more);
    }
    if (state.error) {
      const error = document.createElement("p"); error.className = "social-error"; error.textContent = state.error; panel.append(error);
    }
    const form = document.createElement("form"); form.className = "social-form";
    const nameLabel = document.createElement("label"); nameLabel.textContent = words.name;
    const name = document.createElement("input"); name.name = "author"; name.maxLength = 30;
    name.placeholder = words.namePlaceholder; name.value = draft.author;
    name.addEventListener("input", () => { draft.author = name.value; drafts.set(id, draft); });
    nameLabel.append(name);
    const bodyLabel = document.createElement("label"); bodyLabel.textContent = words.body;
    const body = document.createElement("textarea"); body.name = "body"; body.maxLength = 500; body.required = true;
    body.placeholder = words.bodyPlaceholder; body.value = draft.body;
    body.addEventListener("input", () => { draft.body = body.value; drafts.set(id, draft); });
    bodyLabel.append(body);
    const note = document.createElement("small"); note.className = "social-muted"; note.textContent = words.limit;
    const send = document.createElement("button"); send.type = "submit"; send.className = "social-send"; send.textContent = words.send;
    form.append(nameLabel, bodyLabel, note, send);
    form.addEventListener("submit", async event => {
      event.preventDefault();
      if (!body.value.trim()) return;
      send.disabled = true; send.textContent = words.sending;
      try {
        const result = await api("/social/comments", {
          method: "POST", headers: {"Content-Type": "application/json"},
          body: JSON.stringify({newsId: id, author: name.value, body: body.value})
        });
        drafts.set(id, {author: name.value, body: ""});
        const current = stats.get(id) || {};
        stats.set(id, {...current, comments: result.count});
        updateButtons(id, language);
        await loadComments(id, true);
      } catch (error) {
        const status = statusFor(id); if (status) status.textContent = error.message || words.retry;
        send.disabled = false; send.textContent = words.send;
      }
    });
    panel.append(form);
  }
  function mount(card, news, shown, language) {
    const id = news.id;
    if (!/^[a-z0-9]{8}$/.test(id)) return;
    card.id = "news-" + id;
    const words = t(language);
    const actions = document.createElement("div"); actions.className = "social-actions";
    const like = document.createElement("button"); like.type = "button"; like.className = "social-action social-like";
    const comment = document.createElement("button"); comment.type = "button"; comment.className = "social-action social-open";
    const share = document.createElement("button"); share.type = "button"; share.className = "social-action social-share"; share.textContent = words.share;
    actions.append(like, comment, share);
    const status = document.createElement("div"); status.className = "social-status"; status.setAttribute("role", "status");
    const shareOptions = document.createElement("div"); shareOptions.className = "social-share-options"; shareOptions.hidden = true;
    const panel = document.createElement("section"); panel.className = "social-comments"; panel.hidden = !open.has(id);
    panel.setAttribute("aria-label", words.comments);
    card.append(actions, status, shareOptions, panel);
    updateButtons(id, language);
    if (open.has(id)) renderPanel(id, language);
    like.addEventListener("click", async () => {
      like.disabled = true; status.textContent = "";
      try {
        const result = await api("/social/like", {
          method: "POST", headers: {"Content-Type": "application/json"},
          body: JSON.stringify({newsId: id, visitorId})
        });
        stats.set(id, {...stats.get(id), likes: result.likes, liked: result.liked});
        updateButtons(id, language);
      } catch (error) {
        status.textContent = error.message || words.unavailable;
        like.disabled = false;
      }
    });
    comment.addEventListener("click", () => {
      if (open.has(id)) open.delete(id); else open.add(id);
      panel.hidden = !open.has(id);
      updateButtons(id, language);
      if (open.has(id)) {
        if (comments.has(id)) renderPanel(id, language);
        else loadComments(id, true);
      }
    });
    share.addEventListener("click", () => {
      const url = new URL("AXNews.html", location.href);
      url.search = ""; url.searchParams.set("lang", language); url.hash = "news-" + id;
      status.textContent = "";
      if (!shareOptions.hidden) { shareOptions.hidden = true; share.setAttribute("aria-expanded", "false"); return; }
      const message = `${shown.title}\n${url.href}`;
      const telegram = new URL("https://t.me/share/url");
      telegram.searchParams.set("url", url.href); telegram.searchParams.set("text", shown.title);
      const whatsapp = new URL("https://api.whatsapp.com/send"); whatsapp.searchParams.set("text", message);
      const email = new URL("mailto:"); email.searchParams.set("subject", shown.title); email.searchParams.set("body", message);
      shareOptions.replaceChildren();
      if (navigator.share) {
        const native = document.createElement("button"); native.type = "button"; native.textContent = words.systemShare;
        native.addEventListener("click", async () => {
          try { await navigator.share({title: shown.title, url: url.href}); status.textContent = words.shared; }
          catch (error) { if (error.name !== "AbortError") status.textContent = words.copyManual + " " + url.href; }
        });
        shareOptions.append(native);
      }
      for (const [label, href] of [["Telegram", telegram.href], ["WhatsApp", whatsapp.href], [words.mail, email.href]]) {
        const link = document.createElement("a"); link.href = href; link.textContent = label;
        if (!href.startsWith("mailto:")) { link.target = "_blank"; link.rel = "noopener noreferrer"; link.referrerPolicy = "no-referrer"; }
        shareOptions.append(link);
      }
      const copy = document.createElement("button"); copy.type = "button"; copy.textContent = words.copy;
      copy.addEventListener("click", async () => {
        try { await navigator.clipboard.writeText(url.href); status.textContent = words.copied; }
        catch { status.textContent = `${words.copyManual} ${url.href}`; }
      });
      shareOptions.append(copy);
      shareOptions.hidden = false;
      share.setAttribute("aria-expanded", "true");
    });
  }
  function scrollToDeepLink() {
    const id = location.hash.slice(1);
    if (!/^news-[a-z0-9]{8}$/.test(id)) return;
    requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({block: "start"}));
  }
  window.AXNewsSocial = {mount, loadCounts, scrollToDeepLink};
})();
