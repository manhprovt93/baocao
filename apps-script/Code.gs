/***** CONFIG *****/
// spreadsheetId để trống = file Sheet đang gắn script này
const MODULES = {
  vesinh: { spreadsheetId: "", folderId: "1I29rRyY1W00MKQC89sQ2_HJmLbmNdrVY" },
  game: {
    spreadsheetId: "1dflZBRfAV0JlA0dmnJBUnC2bNha26nwS4_vviyG4pGU",
    folderId: "1WQYBVR1YdcLKUciAt-7Sv_Cri8EM8gwA",
  },
};
const SHEET_PERM = "Phân Quyền";
const SHEET_DATA = "DATA";
const TZ = "Asia/Bangkok";
const MAX_FILES = 20;

/***** API (chỉ Cloudflare Worker gọi) *****/
function doGet() {
  return ContentService.createTextOutput("API Báo Cáo Vệ Sinh. Truy cập: https://baocao.manhnt-vh.workers.dev");
}

function doPost(e) {
  try {
    const req = JSON.parse(e.postData.contents);
    const secret = PropertiesService.getScriptProperties().getProperty("API_SECRET");
    if (!secret || req.secret !== secret) return json_({ ok: false, error: "Sai API_SECRET." });

    const email = String(req.email || "").trim().toLowerCase();
    if (!email) return json_({ ok: false, error: "Thiếu email." });

    const payload = req.payload || {};
    if (req.action === "bootstrap") return json_(bootstrap_(email));

    const key = String(payload.module || "");
    if (!Object.prototype.hasOwnProperty.call(MODULES, key)) return json_({ ok: false, error: "Mục không hợp lệ." });
    const mod = MODULES[key];
    const centers = getCentersForEmail_(mod, email);
    if (!centers.length) return json_({ ok: false, error: `Email ${email} chưa được phân quyền ở mục này.` });

    if (req.action === "dashboard") return json_(getDashboard_(mod, centers, payload));
    if (req.action === "upload") return json_(uploadImages_(mod, centers, payload));
    return json_({ ok: false, error: "Yêu cầu không hợp lệ." });
  } catch (err) {
    console.error(err);
    return json_({ ok: false, error: String((err && err.message) || err) });
  }
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/***** PERMISSION *****/
// Trả về danh sách trung tâm của từng mục. Một mục lỗi không làm hỏng mục kia.
function bootstrap_(email) {
  const modules = {};
  let failed = false;
  Object.keys(MODULES).forEach((key) => {
    try {
      modules[key] = getCentersForEmail_(MODULES[key], email);
    } catch (err) {
      console.error(key, err);
      modules[key] = [];
      failed = true;
    }
  });
  if (Object.keys(modules).every((key) => !modules[key].length)) {
    return {
      ok: false,
      error: failed
        ? "Không đọc được Google Sheet. Hãy báo quản trị viên."
        : `Email ${email} chưa được phân quyền trong "${SHEET_PERM}".`,
    };
  }
  return { ok: true, email, modules };
}

function getSpreadsheet_(mod) {
  return mod.spreadsheetId ? SpreadsheetApp.openById(mod.spreadsheetId) : SpreadsheetApp.getActive();
}

function getSheet_(mod, name) {
  const sh = getSpreadsheet_(mod).getSheetByName(name);
  if (!sh) throw new Error(`Không thấy sheet "${name}"`);
  return sh;
}

// Chạy 1 lần trong trình soạn Apps Script để cấp quyền và kiểm tra cả 2 file
function kiemTra() {
  Object.keys(MODULES).forEach((key) => {
    const mod = MODULES[key];
    getSheet_(mod, SHEET_PERM);
    getSheet_(mod, SHEET_DATA);
    DriveApp.getFolderById(mod.folderId).getName();
    console.log(key + ": OK");
  });
}

function getCentersForEmail_(mod, email) {
  const sh = getSpreadsheet_(mod).getSheetByName(SHEET_PERM);
  if (!sh) throw new Error(`Không thấy sheet "${SHEET_PERM}"`);
  const values = sh.getDataRange().getValues();
  const out = [];
  for (let i = 1; i < values.length; i++) {
    const e = String(values[i][0] || "").trim().toLowerCase();
    const c = String(values[i][1] || "").trim();
    if (e === email && c) out.push(c);
  }
  return [...new Set(out)];
}

/***** DATA *****/
function extractDriveId_(input) {
  const s = String(input || "").trim();
  if (/^[a-zA-Z0-9_-]{20,}$/.test(s)) return s;
  const m = s.match(/\/d\/([a-zA-Z0-9_-]{20,})/) || s.match(/[?&]id=([a-zA-Z0-9_-]{20,})/);
  return m ? m[1] : "";
}

function uploadImages_(mod, centers, payload) {
  const center = String(payload.center || "").trim();
  const dateKey = String(payload.dateKey || "").trim();
  const files = payload.files || [];

  if (!centers.includes(center)) throw new Error("Bạn không có quyền với trung tâm này.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) throw new Error("Ngày không hợp lệ.");
  if (dateKey > Utilities.formatDate(new Date(), TZ, "yyyy-MM-dd")) throw new Error("Không được chọn ngày tương lai.");
  if (!files.length) throw new Error("Chưa chọn ảnh.");
  if (files.length > MAX_FILES) throw new Error(`Tối đa ${MAX_FILES} ảnh mỗi lần.`);

  // Kiểm tra hết ảnh trước khi ghi vào Drive
  const stamp = Utilities.formatDate(new Date(), TZ, "HHmmss");
  const safeCenter = center.replace(/[\\\/?%*:|"<>]/g, " ").trim();
  const blobs = files.map((item, i) => {
    const m = String(item.dataUrl || "").match(/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/);
    if (!m) throw new Error("File không phải ảnh hợp lệ.");
    const idx = String(i + 1).padStart(2, "0");
    return Utilities.newBlob(Utilities.base64Decode(m[2]), m[1], `${dateKey} ${safeCenter} ${stamp}_${idx}.jpg`);
  });

  const folder = DriveApp.getFolderById(mod.folderId);
  const ids = blobs.map((blob) => {
    const file = folder.createFile(blob);
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    return file.getId();
  });

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const sh = getSheet_(mod, SHEET_DATA);
    sh.appendRow([new Date(`${dateKey}T00:00:00+07:00`), center, true, ids.join("\n")]);
    sh.getRange(sh.getLastRow(), 1).setNumberFormat("dd/MM/yyyy");
    SpreadsheetApp.flush();
  } finally {
    lock.releaseLock();
  }
  return { ok: true, count: ids.length };
}

function getDashboard_(mod, centers, query) {
  const year = Number(query.year);
  const month = Number(query.month);
  if (!year || !month || month < 1 || month > 12) throw new Error("Tháng/năm không hợp lệ.");

  const byCenter = {};
  centers.forEach((c) => (byCenter[c] = {}));

  const vals = getSheet_(mod, SHEET_DATA).getDataRange().getValues();
  for (let i = 1; i < vals.length; i++) {
    const c = String(vals[i][1] || "").trim();
    if (!centers.includes(c)) continue;

    const d = vals[i][0] instanceof Date ? vals[i][0] : new Date(vals[i][0]);
    if (isNaN(d.getTime())) continue;
    const [y, m, dd] = Utilities.formatDate(d, TZ, "yyyy-MM-dd").split("-");
    if (Number(y) !== year || Number(m) !== month) continue;

    if (!byCenter[c][dd]) byCenter[c][dd] = { sent: false, links: [] };
    if (vals[i][2]) byCenter[c][dd].sent = true;

    String(vals[i][3] || "")
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean)
      .forEach((line) => {
        const id = extractDriveId_(line);
        byCenter[c][dd].links.push(
          id
            ? {
                thumb: `https://drive.google.com/thumbnail?id=${id}&sz=w400`,
                full: `https://drive.google.com/thumbnail?id=${id}&sz=w1600`,
              }
            : { thumb: line, full: line }
        );
      });
  }
  return { ok: true, centers, year, month, byCenter };
}
