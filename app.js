const $ = (id) => document.getElementById(id);
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

let filter = "pending";
let editingId = null;
let swReg = null;

function toast(text) {
  $("toast").textContent = text;
  $("toast").hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => ($("toast").hidden = true), 2200);
}

function badge(l) {
  const d = Store.daysLeft(l.deadline);
  if (d === null) return { cls: "", html: "" };
  const date = new Date(l.deadline + "T00:00").toLocaleDateString(undefined, { day: "numeric", month: "short" });
  if (l.status === "applied") return { cls: "", html: `<span class="badge ok">Deadline ${date}</span>` };
  if (d < 0) return { cls: "urgent", html: `<span class="badge urgent">Deadline passed</span>` };
  if (d === 0) return { cls: "urgent", html: `<span class="badge urgent">Due TODAY</span>` };
  if (d <= 3) return { cls: "urgent", html: `<span class="badge urgent">${d} day${d > 1 ? "s" : ""} left · ${date}</span>` };
  if (d <= 10) return { cls: "soon", html: `<span class="badge soon">${d} days left · ${date}</span>` };
  return { cls: "", html: `<span class="badge">${d} days left · ${date}</span>` };
}

async function render() {
  const links = await Store.getLinks();
  const pending = links.filter((l) => l.status === "pending");
  const urgent = pending.filter((l) => { const d = Store.daysLeft(l.deadline); return d !== null && d <= 3; });
  $("cPending").textContent = `(${pending.length})`;
  $("cApplied").textContent = `(${links.length - pending.length})`;
  $("summary").textContent = pending.length
    ? `${pending.length} waiting to apply`
    : links.length ? "All caught up 🎉" : "Share a PhD link here from WhatsApp or tap ＋";
  $("alert").hidden = !urgent.length;
  $("alert").textContent = `⚠ ${urgent.length} deadline${urgent.length > 1 ? "s" : ""} within 3 days. Apply soon!`;

  const q = $("search").value.trim().toLowerCase();
  let shown = links.filter((l) => filter === "all" || l.status === filter);
  if (q) shown = shown.filter((l) => [l.title, l.note, l.url].join(" ").toLowerCase().includes(q));
  shown.sort((a, b) => (a.deadline || "9999").localeCompare(b.deadline || "9999") || b.savedAt.localeCompare(a.savedAt));

  if (!shown.length) {
    $("list").innerHTML = `<div class="empty">${
      links.length ? "Nothing here." :
      "No links yet.<br><br>In WhatsApp, long-press a message with a PhD link → <b>Share</b> → <b>PhD Saver</b>.<br>Or tap <b>＋</b> and paste a link."
    }</div>`;
    return;
  }

  $("list").innerHTML = shown.map((l) => {
    const b = badge(l);
    const saved = new Date(l.savedAt).toLocaleDateString(undefined, { day: "numeric", month: "short" });
    return `<div class="item ${l.status === "applied" ? "applied" : b.cls}" data-id="${l.id}">
      <a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.title)}</a>
      <div class="meta"><span>${esc(Store.hostOf(l.url))}</span><span>Saved ${saved}</span>${b.html}</div>
      ${l.note ? `<div class="note">${esc(l.note)}</div>` : ""}
      <div class="acts">
        ${l.status === "pending" ? `<button data-a="applied">✔ Applied</button>` : `<button data-a="pending">↩ Undo</button>`}
        <button data-a="edit">✎ Edit</button>
        <button data-a="share">↗ Share</button>
        <button data-a="del" class="del">🗑</button>
      </div>
    </div>`;
  }).join("");
}

// ---------- Save sheet (always asks before saving) ----------
function openSheet({ url = "", title = "", note = "", deadline = "", heading, id = null } = {}) {
  editingId = id;
  $("sheetTitle").textContent = heading || "Save this link to apply later?";
  $("fUrl").value = url;
  $("fTitle").value = title;
  $("fNote").value = note;
  $("fDeadline").value = deadline;
  $("fMsg").textContent = "";
  $("fSave").textContent = id ? "Save changes" : "Yes, save it";
  $("sheet").hidden = false;
}
function closeSheet() {
  $("sheet").hidden = true;
  editingId = null;
}

$("fCancel").onclick = closeSheet;
$("sheet").addEventListener("click", (e) => e.target === $("sheet") && closeSheet());

$("pasteBtn").onclick = async () => {
  try {
    const text = await navigator.clipboard.readText();
    const url = Store.extractUrl(text) || text.trim();
    $("fUrl").value = url;
    if (!$("fTitle").value) $("fTitle").value = guessTitle(text, url);
  } catch {
    $("fMsg").textContent = "Couldn't read the clipboard. Long-press the box and choose Paste.";
  }
};

$("fSave").onclick = async () => {
  let url = Store.extractUrl($("fUrl").value) || $("fUrl").value.trim();
  if (url && !/^https?:/i.test(url)) url = "https://" + url;
  try { new URL(url); if (!url.includes(".")) throw 0; } catch {
    $("fMsg").textContent = "Please enter a valid link.";
    return;
  }
  const data = {
    url,
    title: $("fTitle").value.trim() || Store.hostOf(url),
    note: $("fNote").value.trim(),
    deadline: $("fDeadline").value,
  };
  if (editingId) await Store.update(editingId, data);
  else {
    const existed = (await Store.getLinks()).some((l) => Store.normUrl(l.url) === Store.normUrl(url));
    await Store.add(data);
    if (existed) toast("Already saved. Updated it ✔");
  }
  closeSheet();
  const { reminderTime } = await Store.getSettings();
  if (!editingId) toast(`Saved ✔ Reminder at ${Store.formatTime(reminderTime)}`);
  render();
};

$("fab").onclick = () => openSheet();

// WhatsApp shares usually send "message text + link" in `text`. Use the text before the link as a title.
function guessTitle(text, url) {
  const t = String(text || "").replace(url, "").replace(/\s+/g, " ").trim();
  return t.slice(0, 120);
}

// Opened from Android's Share menu: index.html?title=...&text=...&url=...
async function handleShare() {
  const p = new URLSearchParams(location.search);
  if (!p.has("text") && !p.has("url") && !p.has("title")) return;
  const sharedText = [p.get("url"), p.get("text"), p.get("title")].filter(Boolean).join(" ");
  const url = Store.extractUrl(sharedText);
  const title = p.get("title") || guessTitle(p.get("text"), url);
  history.replaceState(null, "", location.pathname);
  const existing = url && (await Store.getLinks()).find((l) => Store.normUrl(l.url) === Store.normUrl(url));
  if (existing) {
    openSheet({ ...existing, heading: `Already saved (${existing.status === "applied" ? "applied ✔" : "waiting"}). Update it?`, id: existing.id });
    return;
  }
  openSheet({ url, title });
  if (!url) $("fMsg").textContent = "No link found in what you shared. Paste it above.";
}

// ---------- List actions ----------
$("list").addEventListener("click", async (e) => {
  const btn = e.target.closest("button[data-a]");
  if (!btn) return;
  const id = btn.closest(".item").dataset.id;
  const item = (await Store.getLinks()).find((l) => l.id === id);
  if (!item) return;
  const a = btn.dataset.a;
  if (a === "applied") { await Store.update(id, { status: "applied", appliedAt: new Date().toISOString() }); toast("Marked as applied 🎉"); }
  if (a === "pending") await Store.update(id, { status: "pending", appliedAt: null });
  if (a === "edit") return openSheet({ ...item, heading: "Edit link", id });
  if (a === "share") {
    const text = `${item.title}${item.deadline ? ` (deadline ${item.deadline})` : ""}\n${item.url}`;
    if (navigator.share) navigator.share({ title: item.title, text, url: item.url }).catch(() => {});
    else { await navigator.clipboard.writeText(text); toast("Copied"); }
    return;
  }
  if (a === "del" && confirm(`Delete "${item.title}"?`)) await Store.remove(id);
  render();
});

document.querySelectorAll(".tabs button").forEach((b) => b.addEventListener("click", () => {
  document.querySelectorAll(".tabs button").forEach((x) => x.classList.remove("on"));
  b.classList.add("on");
  filter = b.dataset.f;
  render();
}));
$("search").oninput = render;

// ---------- Reminders ----------
async function setupReminders(ask) {
  if (!("Notification" in window) || !swReg) {
    $("notifyHint").textContent = "Notifications aren't supported here. Use the Calendar reminder below.";
    return;
  }
  if (ask && Notification.permission === "default") await Notification.requestPermission();
  if (Notification.permission !== "granted") {
    $("notifyHint").textContent = Notification.permission === "denied"
      ? "Notifications are blocked. Turn them on in Android Settings → Apps → PhD Saver → Notifications."
      : "";
    return;
  }
  let periodic = false;
  try {
    if ("periodicSync" in swReg) {
      await swReg.periodicSync.register("phd-reminder", { minInterval: 60 * 60 * 1000 });
      periodic = true;
    }
  } catch {}
  $("notifyBtn").textContent = "🔔 Notifications on (tap to test)";
  $("notifyHint").textContent = periodic
    ? "On. You'll get a reminder in the evening, and whenever you open the app after reminder time. Android may delay it a little."
    : "On. You'll get a reminder whenever you open the app after reminder time. Install the app for background reminders, or add the Calendar reminder below.";
  await Store.maybeRemind(swReg);
}

$("notifyBtn").onclick = async () => {
  if ("Notification" in window && Notification.permission === "granted" && swReg) {
    const pending = (await Store.getLinks()).filter((l) => l.status === "pending");
    return Store.showReminder(swReg, pending);
  }
  setupReminders(true);
};

$("sTime").onchange = async () => {
  if (!$("sTime").value) return;
  await Store.saveSettings({ reminderTime: $("sTime").value });
  await Store.set("lastNotified", "");
  toast(`Reminder set for ${Store.formatTime($("sTime").value)}`);
};

$("calBtn").onclick = async () => {
  const { reminderTime } = await Store.getSettings();
  const [h, m] = reminderTime.split(":").map(Number);
  const pad = (n) => String(n).padStart(2, "0");
  const d = new Date();
  const day = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
  const start = `${day}T${pad(h)}${pad(m)}00`;
  const endD = new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m + 15);
  const end = `${endD.getFullYear()}${pad(endD.getMonth() + 1)}${pad(endD.getDate())}T${pad(endD.getHours())}${pad(endD.getMinutes())}00`;
  const appUrl = location.origin + location.pathname;
  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: "🎓 Apply to saved PhD links",
    details: `Open PhD Saver and apply to what you saved today:\n${appUrl}`,
    dates: `${start}/${end}`,
    ctz: Intl.DateTimeFormat().resolvedOptions().timeZone,
    recur: "RRULE:FREQ=DAILY",
  });
  window.open("https://calendar.google.com/calendar/render?" + params.toString(), "_blank");
};

// ---------- Backup ----------
$("exportBtn").onclick = async () => {
  const data = { links: await Store.getLinks(), exportedFrom: "phone", exportedAt: new Date().toISOString() };
  const name = `phd-links-backup-${new Date().toISOString().slice(0, 10)}.json`;
  const file = new File([JSON.stringify(data, null, 2)], name, { type: "application/json" });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    navigator.share({ files: [file], title: "PhD links backup" }).catch(() => {});
  } else {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(file);
    a.download = name;
    a.click();
  }
};
$("importBtn").onclick = () => $("importFile").click();
$("importFile").onchange = async () => {
  const f = $("importFile").files[0];
  $("importFile").value = "";
  if (!f) return;
  try {
    const data = JSON.parse(await f.text());
    if (!Array.isArray(data.links)) throw 0;
    const current = await Store.getLinks();
    const have = new Set(current.map((l) => Store.normUrl(l.url)));
    const extra = data.links
      .filter((l) => l && l.url && !have.has(Store.normUrl(l.url)))
      .map(({ hasSnapshot, ...l }) => l);
    if (!confirm(`Import ${extra.length} new link(s) from this backup?`)) return;
    await Store.setLinks([...current, ...extra]);
    toast(`Imported ${extra.length} link(s)`);
    render();
  } catch {
    alert("That file isn't a PhD Saver backup.");
  }
};

// ---------- Install prompt ----------
let installEvent = null;
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  installEvent = e;
  $("installTip").hidden = false;
});
$("installBtn").onclick = async () => {
  if (!installEvent) return;
  installEvent.prompt();
  await installEvent.userChoice;
  installEvent = null;
  $("installTip").hidden = true;
};
window.addEventListener("appinstalled", () => ($("installTip").hidden = true));

// ---------- Start ----------
(async () => {
  $("sTime").value = (await Store.getSettings()).reminderTime;
  if ("serviceWorker" in navigator) {
    try {
      await navigator.serviceWorker.register("sw.js");
      swReg = await navigator.serviceWorker.ready;
    } catch {}
  }
  await render();
  await handleShare();
  setupReminders(false);
})();

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") {
    render();
    if (swReg && "Notification" in window && Notification.permission === "granted") Store.maybeRemind(swReg);
  }
});
