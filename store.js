// Storage + helpers shared by the app page and the service worker (IndexedDB works in both).
const Store = {
  _db: null,

  open() {
    if (!this._db) {
      this._db = new Promise((resolve, reject) => {
        const r = indexedDB.open("phd-saver", 1);
        r.onupgradeneeded = () => r.result.createObjectStore("kv");
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => reject(r.error);
      });
    }
    return this._db;
  },

  async get(key, fallback) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const req = db.transaction("kv").objectStore("kv").get(key);
      req.onsuccess = () => resolve(req.result === undefined ? fallback : req.result);
      req.onerror = () => reject(req.error);
    });
  },

  async set(key, value) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("kv", "readwrite");
      tx.objectStore("kv").put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  },

  // Raw list includes deleted "tombstones" (needed for sync); getLinks() hides them.
  getRaw() { return this.get("links", []); },
  setRaw(links) { return this.set("links", links); },
  async getLinks() { return (await this.getRaw()).filter((l) => !l.deleted); },

  _syncing: null,
  // Sync with the laptop through GitHub (needs sync.js loaded). Returns {ok, error, skipped}.
  syncNow() {
    if (typeof GistSync === "undefined") return Promise.resolve({ skipped: true });
    if (this._syncing) return this._syncing;
    this._syncing = (async () => {
      const s = await this.getSettings();
      if (!s.syncToken) return { skipped: true };
      try {
        const local = await this.getRaw();
        const { links, gistId } = await GistSync.sync(s.syncToken, await this.get("syncGistId", ""), local);
        await this.set("syncGistId", gistId);
        if (JSON.stringify(links) !== JSON.stringify(local)) await this.setRaw(links);
        await this.set("syncStatus", { at: new Date().toISOString(), error: "" });
        return { ok: true };
      } catch (e) {
        const error = GistSync.errorText(e);
        await this.set("syncStatus", { at: (await this.get("syncStatus", {})).at || "", error });
        return { ok: false, error };
      }
    })().finally(() => (this._syncing = null));
    return this._syncing;
  },

  async getSettings() {
    return { reminderTime: "21:00", ...(await this.get("settings", {})) };
  },
  async saveSettings(patch) {
    return this.set("settings", { ...(await this.getSettings()), ...patch });
  },

  normUrl(u) {
    try { const x = new URL(u); x.hash = ""; return x.href; } catch { return u; }
  },

  // Pull the first link out of a WhatsApp message / shared text.
  extractUrl(text) {
    const m = String(text || "").match(/https?:\/\/[^\s<>"']+/i);
    return m ? m[0].replace(/[).,;!?]+$/, "") : "";
  },

  hostOf(u) {
    try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return ""; }
  },

  async add({ url, title, note = "", deadline = "", source = "phone" }) {
    const links = await this.getRaw();
    const n = this.normUrl(url);
    const now = new Date().toISOString();
    let item = links.find((l) => !l.deleted && this.normUrl(l.url) === n);
    if (item) {
      Object.assign(item, { title: title || item.title, note, deadline, updatedAt: now });
    } else {
      item = {
        id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
        url, title: title || this.hostOf(url) || url, note, deadline,
        status: "pending", source, savedAt: now, updatedAt: now,
      };
      links.unshift(item);
    }
    await this.setRaw(links);
    return item;
  },

  async update(id, patch) {
    const links = await this.getRaw();
    const item = links.find((l) => l.id === id);
    if (item) Object.assign(item, patch, { updatedAt: new Date().toISOString() });
    await this.setRaw(links);
  },

  async remove(id) {
    await this.update(id, { deleted: true });
  },

  daysLeft(deadline) {
    if (!deadline) return null;
    const [y, m, d] = deadline.split("-").map(Number);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    return Math.round((new Date(y, m - 1, d) - today) / 86400000);
  },

  formatTime(hhmm) {
    const [h, m] = hhmm.split(":").map(Number);
    return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
  },

  todayStr() {
    const d = new Date();
    return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
  },

  // Shows the evening reminder if it's past reminder time and we haven't shown it today.
  async maybeRemind(registration) {
    const { reminderTime } = await this.getSettings();
    const [h, m] = reminderTime.split(":").map(Number);
    const now = new Date();
    if (now.getHours() * 60 + now.getMinutes() < h * 60 + m) return false;
    if ((await this.get("lastNotified", "")) === this.todayStr()) return false;
    const pending = (await this.getLinks()).filter((l) => l.status === "pending");
    await this.set("lastNotified", this.todayStr());
    if (!pending.length) return false;
    await this.showReminder(registration, pending);
    return true;
  },

  async showReminder(registration, pending) {
    const urgent = pending.filter((l) => { const d = this.daysLeft(l.deadline); return d !== null && d <= 3; });
    const lines = (urgent.length ? urgent : pending).slice(0, 3).map((l) => {
      const d = this.daysLeft(l.deadline);
      const tag = d === null ? "" : d < 0 ? " (deadline passed)" : d === 0 ? " (due TODAY)" : ` (${d}d left)`;
      return "• " + l.title.slice(0, 50) + tag;
    });
    await registration.showNotification(
      pending.length
        ? `🎓 ${pending.length} PhD application${pending.length > 1 ? "s" : ""} waiting`
        : "PhD Saver",
      {
        body: pending.length
          ? (urgent.length ? `⚠ ${urgent.length} deadline${urgent.length > 1 ? "s" : ""} soon!\n` : "") + lines.join("\n")
          : "Notifications are working ✔",
        icon: "icons/icon-192.png",
        badge: "icons/icon-192.png",
        tag: "phd-daily",
        requireInteraction: true,
      }
    );
  },
};
