// Phone <-> laptop sync through one secret GitHub Gist.
// The same file is used by the phone app and the laptop extension.
const GistSync = {
  FILE: "phd-links.json",
  DESC: "PhD Link Saver sync (do not delete)",
  TOMBSTONE_DAYS: 60,

  async api(token, path, opts = {}) {
    const headers = { Authorization: "Bearer " + token, Accept: "application/vnd.github+json" };
    if (opts.body) headers["Content-Type"] = "application/json";
    const r = await fetch("https://api.github.com" + path, { ...opts, headers, cache: "no-store" });
    if (r.status === 401) throw new Error("bad-token");
    if (r.status === 403 || r.status === 404) {
      if (path.startsWith("/gists/") && r.status === 404) throw new Error("gist-missing");
      throw new Error(r.status === 403 ? "no-permission" : "GitHub error 404");
    }
    if (!r.ok) throw new Error("GitHub error " + r.status);
    return r.json();
  },

  async findGist(token) {
    for (let page = 1; page <= 10; page++) {
      const gists = await this.api(token, `/gists?per_page=100&page=${page}`);
      const g = gists.find((x) => x.files && x.files[this.FILE]);
      if (g) return g.id;
      if (gists.length < 100) return null;
    }
    return null;
  },

  async read(token, id) {
    const g = await this.api(token, `/gists/${id}`);
    const f = g.files[this.FILE];
    if (!f) return [];
    const text = f.truncated ? await (await fetch(f.raw_url, { cache: "no-store" })).text() : f.content;
    try { return JSON.parse(text).links || []; } catch { return []; }
  },

  body(links) {
    return JSON.stringify({ files: { [this.FILE]: { content: JSON.stringify({ links, updatedAt: new Date().toISOString() }, null, 1) } } });
  },

  async write(token, id, links) {
    await this.api(token, `/gists/${id}`, { method: "PATCH", body: this.body(links) });
  },

  async create(token, links) {
    const b = JSON.parse(this.body(links));
    const g = await this.api(token, "/gists", {
      method: "POST",
      body: JSON.stringify({ description: this.DESC, public: false, files: b.files }),
    });
    return g.id;
  },

  stamp(l) {
    return l.updatedAt || l.savedAt || "";
  },

  normUrl(u) {
    try { const x = new URL(u); x.hash = ""; return x.href; } catch { return u; }
  },

  // Newest change wins per link. Deleted links stay as "tombstones" for a while
  // so the other device learns about the delete.
  merge(a, b) {
    const byId = new Map();
    for (const l of [...a, ...b]) {
      if (!l || !l.id) continue;
      const cur = byId.get(l.id);
      if (!cur) byId.set(l.id, { ...l });
      else if (this.stamp(l) > this.stamp(cur)) byId.set(l.id, { ...cur, ...l });
      else byId.set(l.id, { ...l, ...cur });
    }

    // The same URL saved separately on phone and laptop: keep one.
    const out = [];
    const byUrl = new Map();
    for (const l of byId.values()) {
      if (l.deleted) { out.push(l); continue; }
      const k = this.normUrl(l.url);
      const o = byUrl.get(k);
      if (!o) byUrl.set(k, l);
      else {
        const lWins = this.stamp(l) > this.stamp(o) || (this.stamp(l) === this.stamp(o) && l.id > o.id);
        const [win, lose] = lWins ? [l, o] : [o, l];
        byUrl.set(k, { ...lose, ...win, hasSnapshot: win.hasSnapshot || lose.hasSnapshot });
      }
    }
    out.push(...byUrl.values());

    const cutoff = new Date(Date.now() - this.TOMBSTONE_DAYS * 86400000).toISOString();
    return out
      .filter((l) => !(l.deleted && this.stamp(l) < cutoff))
      .sort((x, y) => (y.savedAt || "").localeCompare(x.savedAt || ""));
  },

  // Returns { links, gistId }.
  async sync(token, gistId, local) {
    if (!gistId) gistId = await this.findGist(token);
    if (!gistId) return { links: local, gistId: await this.create(token, local) };
    let remote;
    try {
      remote = await this.read(token, gistId);
    } catch (e) {
      if (e.message !== "gist-missing") throw e;
      return { links: local, gistId: await this.create(token, local) };
    }
    const merged = this.merge(local, remote);
    if (JSON.stringify(merged) !== JSON.stringify(this.merge(remote, []))) await this.write(token, gistId, merged);
    return { links: merged, gistId };
  },

  errorText(e) {
    const m = e && e.message;
    if (m === "bad-token") return "The key is wrong or expired. Create a new one and paste it again.";
    if (m === "no-permission") return "The key doesn't have the 'gist' permission. Create a new one with 'gist' ticked.";
    if (m === "Failed to fetch") return "No internet. Will sync when you're back online.";
    return "Sync problem: " + (m || "unknown");
  },

  TOKEN_URL: "https://github.com/settings/tokens/new?scopes=gist&description=PhD%20Link%20Saver%20sync",
};
