// maxPx: cạnh dài nhất của ảnh khi gửi. Ảnh chỉ số giữ lớn hơn để đọc được số.
const MODULES = {
  vesinh: { title: "Báo cáo vệ sinh", button: "🧼 Báo cáo vệ sinh", logo: "🧼", maxPx: 600, quality: 0.6 },
  game: { title: "Chỉ số Máy Game", button: "🎮 Chỉ số Máy Game", logo: "🎮", maxPx: 800, quality: 0.7 },
};
const MAX_FILES = 200;
const BATCH_SIZE = 10; // gửi từng đợt để không quá tải (Code.gs nhận tối đa 20 ảnh mỗi đợt)
const TZ = "Asia/Bangkok";

const $ = (id) => document.getElementById(id);
const wide = window.matchMedia("(min-width: 861px)");
const todayKey = () => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date());

const state = {
  email: "", modules: {}, module: "vesinh", pickedBy: { vesinh: [], game: [] },
  centers: [], year: 0, month: 0, data: null, busy: false, reading: false, request: 0,
  modal: { items: [], idx: 0, zoom: 1, x: 0, y: 0 },
};

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

let toastTimer;
function toast(message, ok = true) {
  const t = $("toast");
  t.textContent = message;
  t.className = ok ? "" : "err";
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), ok ? 3500 : 6000);
}

async function api(path, body) {
  let res, data;
  try {
    res = await fetch(path, body === undefined ? {} : {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    data = await res.json();
  } catch {
    throw new Error("Mất kết nối. Vui lòng kiểm tra mạng và thử lại.");
  }
  if (res.status === 401 && path !== "/api/login") showLogin();
  if (!data.ok) throw new Error(data.error || "Có lỗi xảy ra.");
  return data;
}

/* ===== Đăng nhập ===== */
let googleReady = false;
async function showLogin() {
  $("appView").hidden = true;
  $("logoutBtn").hidden = true;
  $("switchBtn").hidden = true;
  $("loginView").hidden = false;
  closeModal();
  $("meText").textContent = "Vui lòng đăng nhập";
  $("inApp").hidden = !/Zalo|FBAN|FBAV|Instagram/i.test(navigator.userAgent);
  if (googleReady) return;
  googleReady = true;
  try {
    const { clientId } = await api("/api/config");
    for (let i = 0; i < 100 && !window.google?.accounts; i++) await new Promise((r) => setTimeout(r, 100));
    if (!window.google?.accounts) throw new Error("Không tải được đăng nhập Google. Hãy tải lại trang.");
    google.accounts.id.initialize({
      client_id: clientId,
      callback: async ({ credential }) => {
        try { startApp(await api("/api/login", { credential })); }
        catch (e) { toast(e.message, false); }
      },
    });
    google.accounts.id.renderButton($("gbtn"), {
      theme: "outline", size: "large", shape: "pill", text: "signin_with", locale: "vi", width: 260,
    });
  } catch (e) {
    googleReady = false;
    toast(e.message, false);
  }
}

const picked = () => state.pickedBy[state.module];

function startApp(me) {
  if (!me.modules) return toast("Apps Script chưa được cập nhật bản mới.", false);
  state.email = me.email;
  state.modules = me.modules;
  $("loginView").hidden = true;
  $("appView").hidden = false;
  $("logoutBtn").hidden = false;
  $("meText").textContent = me.email;

  const today = todayKey();
  $("dateInput").max = today;
  $("dateInput").value = today;
  [state.year, state.month] = today.split("-").map(Number);
  openModule(location.hash === "#game" ? "game" : "vesinh");
}

const allowed = (key) => Boolean(state.modules[key]?.length);
const otherModule = () => (state.module === "game" ? "vesinh" : "game");

function openModule(key) {
  if (!allowed(key)) key = key === "game" ? "vesinh" : "game";
  state.module = key;
  state.centers = state.modules[key];
  history.replaceState(null, "", key === "game" ? "#game" : location.pathname);

  const mod = MODULES[key];
  document.title = `${mod.title} - Trung tâm`;
  $("pageTitle").textContent = mod.title;
  $("logo").textContent = mod.logo;
  $("switchBtn").textContent = MODULES[otherModule()].button;
  $("switchBtn").hidden = false;

  $("centerSelect").replaceChildren(...state.centers.map((c) => el("option", { value: c, textContent: c })));
  $("centerSelect").disabled = state.centers.length === 1;
  $("toast").hidden = true;
  renderPreviews();
  loadDashboard();
}

function switchModule() {
  if (state.busy || state.reading) return toast("Vui lòng đợi ảnh xử lý xong.", false);
  const next = otherModule();
  if (!allowed(next)) return toast(`Email của bạn chưa được phân quyền mục "${MODULES[next].title}".`, false);
  openModule(next);
}

/* ===== Chọn ảnh ===== */
async function compress(file, { maxPx, quality }) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const scale = Math.min(1, maxPx / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = el("canvas", {
      width: Math.max(1, Math.round(img.naturalWidth * scale)),
      height: Math.max(1, Math.round(img.naturalHeight * scale)),
    });
    const ctx = canvas.getContext("2d", { alpha: false });
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", quality);
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function addFiles(input) {
  const files = [...input.files];
  input.value = "";
  state.reading = true;
  updateUploadButton();
  let failed = 0;
  for (const [i, file] of files.entries()) {
    if (picked().length >= MAX_FILES) { toast(`Tối đa ${MAX_FILES} ảnh mỗi lần.`, false); break; }
    $("uploadBtn").textContent = `Đang xử lý ảnh ${i + 1}/${files.length}…`;
    try { picked().push({ name: file.name, dataUrl: await compress(file, MODULES[state.module]) }); }
    catch { failed++; }
  }
  state.reading = false;
  if (failed) toast(`${failed} ảnh không đọc được. Hãy dùng ảnh JPG hoặc PNG.`, false);
  renderPreviews();
}

function renderPreviews() {
  const items = picked().map((p) => ({ thumb: p.dataUrl, full: p.dataUrl }));
  $("previewGrid").replaceChildren(...picked().map((p, i) =>
    el("div", { className: "tile" },
      el("img", { src: p.dataUrl, loading: "lazy", alt: `Ảnh ${i + 1}`, onclick: () => openModal("Ảnh đã chọn", items, i) }),
      el("button", {
        type: "button", textContent: "✕", ariaLabel: `Bỏ ảnh ${i + 1}`,
        onclick: () => { if (state.busy) return; picked().splice(i, 1); renderPreviews(); },
      }))));
  updateUploadButton();
}

function updateUploadButton() {
  const n = picked().length;
  $("cameraInput").disabled = $("fileInput").disabled = state.busy || state.reading;
  $("logoutBtn").disabled = state.busy;
  $("uploadBtn").disabled = !n || state.busy || state.reading || !$("dateInput").value;
  $("uploadBtn").textContent = state.busy ? "Đang gửi…" : state.reading ? "Đang xử lý ảnh…"
    : n ? `🚀 Gửi ${n} ảnh` : "Chọn ảnh để gửi";
}

async function upload() {
  const module = state.module;
  const center = $("centerSelect").value;
  const dateKey = $("dateInput").value;
  if (!picked().length || state.busy) return;
  if (dateKey > todayKey()) return toast("Không được chọn ngày tương lai.", false);

  const queue = picked(); // ảnh gửi xong được bỏ khỏi danh sách, lỗi thì chỉ còn ảnh chưa gửi
  const total = queue.length;
  let sent = 0;
  state.busy = true;
  updateUploadButton();
  $("progress").hidden = false;
  const bar = $("progress").querySelector(".bar div");
  let wakeLock;
  try { wakeLock = await navigator.wakeLock?.request("screen"); } catch {} // giữ màn hình điện thoại không tắt

  try {
    while (queue.length) {
      const batch = queue.slice(0, BATCH_SIZE);
      $("progressText").textContent = `Đã gửi ${sent}/${total} ảnh. Đang gửi tiếp, vui lòng không đóng trang…`;
      bar.style.width = `${Math.max(3, (sent / total) * 100)}%`;
      await api("/api/upload", { module, center, dateKey, files: batch });
      queue.splice(0, batch.length);
      sent += batch.length;
      renderPreviews();
    }
    toast(`✅ Đã gửi thành công ${total} ảnh!`);
  } catch (e) {
    toast(sent ? `Đã gửi ${sent}/${total} ảnh. ${e.message} Bấm Gửi để gửi tiếp ảnh còn lại.` : e.message, false);
  } finally {
    wakeLock?.release().catch(() => {});
    state.busy = false;
    $("progress").hidden = true;
    updateUploadButton();
    if (sent && !$("appView").hidden) {
      [state.year, state.month] = dateKey.split("-").map(Number);
      loadDashboard();
    }
  }
}

/* ===== Dashboard ===== */
async function loadDashboard() {
  const request = ++state.request;
  const { module, year, month } = state;
  $("monthLabel").textContent = `${String(month).padStart(2, "0")}/${year}`;
  $("nextMonth").disabled = `${year}-${String(month).padStart(2, "0")}` >= todayKey().slice(0, 7);
  state.data = null;
  $("dash").replaceChildren(el("div", { className: "empty", textContent: "Đang tải…" }));
  try {
    const data = await api(`/api/dashboard?module=${module}&year=${year}&month=${month}`);
    if (request !== state.request) return; // đã chuyển tháng khác
    state.data = data;
    renderDashboard();
  } catch (e) {
    if (request !== state.request) return;
    $("dash").replaceChildren(el("div", { className: "empty", textContent: e.message }));
  }
}

function renderDashboard() {
  const d = state.data;
  if (!d) return;
  const month = `${d.year}-${String(d.month).padStart(2, "0")}`;
  const today = todayKey();
  const total = new Date(d.year, d.month, 0).getDate();
  const maxDay = month < today.slice(0, 7) ? total : month === today.slice(0, 7) ? Number(today.slice(8)) : 0;
  const days = Array.from({ length: maxDay }, (_, i) => i + 1);
  const info = (c, day) => d.byCenter[c]?.[String(day).padStart(2, "0")];
  const pct = (c) => maxDay ? Math.round(days.filter((n) => info(c, n)?.sent).length / maxDay * 100) : 0;

  const dayButton = (center, day, label) => {
    const x = info(center, day);
    const date = `${String(day).padStart(2, "0")}/${String(d.month).padStart(2, "0")}/${d.year}`;
    const isToday = `${month}-${String(day).padStart(2, "0")}` === today;
    return el("button", {
      type: "button",
      className: `day${x?.sent ? " ok" : ""}${isToday ? " today" : ""}`,
      textContent: label,
      title: `${date}: ${x?.sent ? "đã gửi" : "chưa gửi"}`,
      ariaLabel: `${center}, ${date}: ${x?.sent ? "đã gửi" : "chưa gửi"}`,
      onclick: () => x?.sent && x.links.length
        ? openModal(`${center} • ${date} (${x.links.length} ảnh)`, x.links, 0)
        : toast(`${center}: ngày ${date} chưa có ảnh.`, false),
    });
  };

  if (wide.matches) {
    const head = el("tr", {},
      el("th", { className: "name", textContent: "Trung tâm" }),
      el("th", { className: "pct", textContent: "% tháng" }),
      ...days.map((n) => el("th", { textContent: n })));
    const rows = d.centers.map((c) => el("tr", {},
      el("th", { className: "name", textContent: c, title: c }),
      el("th", { className: "pct", textContent: `${pct(c)}%` }),
      ...days.map((n) => el("td", {}, dayButton(c, n, info(c, n)?.sent ? "✓" : "✕")))));
    const wrap = el("div", { className: "tableWrap" },
      el("table", {}, el("thead", {}, head), el("tbody", {}, ...rows)));
    $("dash").replaceChildren(wrap);
    if (month === today.slice(0, 7)) wrap.scrollLeft = wrap.scrollWidth;
    return;
  }

  const offset = (new Date(d.year, d.month - 1, 1).getDay() + 6) % 7; // tuần bắt đầu Thứ 2
  $("dash").replaceChildren(...d.centers.map((c) => el("div", { className: "cal" },
    el("div", { className: "calHead" }, el("span", { textContent: c }), el("span", { textContent: `${pct(c)}%` })),
    el("div", { className: "calGrid" },
      ...["T2", "T3", "T4", "T5", "T6", "T7", "CN"].map((w) => el("span", { className: "weekday", textContent: w })),
      ...Array.from({ length: offset }, () => el("span")),
      ...days.map((n) => dayButton(c, n, `${n} ${info(c, n)?.sent ? "✓" : "✕"}`))))));
}

/* ===== Xem ảnh ===== */
function openModal(title, items, idx) {
  Object.assign(state.modal, { items, idx });
  $("modalTitle").textContent = title;
  $("modal").hidden = false;
  document.body.classList.add("locked");
  $("prevImg").hidden = $("nextImg").hidden = items.length < 2;
  $("strip").replaceChildren(...items.map((it, i) => el("img", {
    src: it.thumb, loading: "lazy", alt: `Ảnh ${i + 1}`, referrerPolicy: "no-referrer", onclick: () => show(i),
  })));
  show(idx);
}

function closeModal() {
  $("modal").hidden = true;
  document.body.classList.remove("locked");
}

function show(i) {
  const m = state.modal;
  m.idx = (i + m.items.length) % m.items.length;
  const item = m.items[m.idx];
  const img = $("stageImg");
  img.onerror = () => { img.onerror = null; img.src = item.thumb; };
  img.src = item.full;
  [...$("strip").children].forEach((n, k) => n.classList.toggle("active", k === m.idx));
  $("strip").children[m.idx]?.scrollIntoView({ block: "nearest", inline: "center" });
  setZoom(1);
}

function setZoom(z) {
  const m = state.modal;
  m.zoom = Math.max(1, Math.min(4, z));
  if (m.zoom === 1) m.x = m.y = 0;
  const maxX = ($("stage").clientWidth * (m.zoom - 1)) / 2;
  const maxY = ($("stage").clientHeight * (m.zoom - 1)) / 2;
  m.x = Math.max(-maxX, Math.min(maxX, m.x));
  m.y = Math.max(-maxY, Math.min(maxY, m.y));
  $("stageImg").style.transform = `translate(${m.x}px, ${m.y}px) scale(${m.zoom})`;
}

// Kéo, vuốt chuyển ảnh, chụm hai ngón để phóng to
const pointers = new Map();
let swipeStart = null, pinch = 0;
const distance = () => {
  const [a, b] = [...pointers.values()];
  return Math.hypot(a.x - b.x, a.y - b.y);
};
$("stage").addEventListener("pointerdown", (e) => {
  if (e.target.closest("button")) return;
  $("stage").setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size === 1) swipeStart = { x: e.clientX, y: e.clientY };
  else { swipeStart = null; pinch = distance(); }
});
$("stage").addEventListener("pointermove", (e) => {
  const prev = pointers.get(e.pointerId);
  if (!prev) return;
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size === 2) {
    const now = distance();
    if (pinch) setZoom(state.modal.zoom * (now / pinch));
    pinch = now;
  } else if (state.modal.zoom > 1) {
    state.modal.x += e.clientX - prev.x;
    state.modal.y += e.clientY - prev.y;
    setZoom(state.modal.zoom);
  }
});
function pointerEnd(e) {
  pointers.delete(e.pointerId);
  if (e.type === "pointerup" && swipeStart && state.modal.zoom === 1) {
    const dx = e.clientX - swipeStart.x;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(e.clientY - swipeStart.y)) show(state.modal.idx + (dx < 0 ? 1 : -1));
  }
  swipeStart = null;
  pinch = 0;
}
$("stage").addEventListener("pointerup", pointerEnd);
$("stage").addEventListener("pointercancel", pointerEnd);
$("stage").addEventListener("dblclick", () => setZoom(state.modal.zoom > 1 ? 1 : 2));
$("stage").addEventListener("wheel", (e) => {
  e.preventDefault();
  setZoom(state.modal.zoom + (e.deltaY > 0 ? -0.2 : 0.2));
}, { passive: false });

/* ===== Sự kiện ===== */
addEventListener("beforeunload", (e) => { if (state.busy) e.preventDefault(); });
$("cameraInput").onchange = (e) => addFiles(e.target);
$("fileInput").onchange = (e) => addFiles(e.target);
$("dateInput").onchange = updateUploadButton;
$("uploadBtn").onclick = upload;
$("switchBtn").onclick = switchModule;
$("refreshBtn").onclick = loadDashboard;
function moveMonth(step) {
  const d = new Date(state.year, state.month - 1 + step, 1);
  state.year = d.getFullYear();
  state.month = d.getMonth() + 1;
  loadDashboard();
}
$("prevMonth").onclick = () => moveMonth(-1);
$("nextMonth").onclick = () => moveMonth(1);
$("logoutBtn").onclick = async () => {
  try {
    await api("/api/logout", {});
    window.google?.accounts.id.disableAutoSelect();
    state.pickedBy = { vesinh: [], game: [] };
    renderPreviews();
    showLogin();
  } catch (e) { toast(e.message, false); }
};
wide.addEventListener("change", renderDashboard);
$("closeModal").onclick = closeModal;
$("modal").onclick = (e) => { if (e.target === $("modal")) closeModal(); };
$("prevImg").onclick = () => show(state.modal.idx - 1);
$("nextImg").onclick = () => show(state.modal.idx + 1);
$("zoomIn").onclick = () => setZoom(state.modal.zoom + 0.5);
$("zoomOut").onclick = () => setZoom(state.modal.zoom - 0.5);
addEventListener("keydown", (e) => {
  if ($("modal").hidden) return;
  if (e.key === "Escape") closeModal();
  if (e.key === "ArrowLeft") show(state.modal.idx - 1);
  if (e.key === "ArrowRight") show(state.modal.idx + 1);
});

api("/api/me").then(startApp).catch((e) => {
  if ($("loginView").hidden) { showLogin(); toast(e.message, false); }
});
