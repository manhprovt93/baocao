const COOKIE = "bc_session";
const SESSION_SECONDS = 7 * 24 * 60 * 60;
const MAX_BODY = 200 * 1024 * 1024;

const enc = new TextEncoder();

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request);
    try {
      return await handleApi(request, env, url);
    } catch (err) {
      if (err instanceof HttpError) return json({ ok: false, error: err.message }, err.status);
      console.error(err);
      return json({ ok: false, error: "Lỗi máy chủ. Vui lòng thử lại." }, 500);
    }
  },
};

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });
}

async function handleApi(request, env, url) {
  const route = `${request.method} ${url.pathname}`;

  if (route === "GET /api/config") return json({ ok: true, clientId: env.GOOGLE_CLIENT_ID });

  if (!env.API_SECRET) throw new HttpError(500, "Chưa cấu hình API_SECRET trên Cloudflare.");

  // Chặn gọi POST từ trang web khác
  if (request.method === "POST") {
    const origin = request.headers.get("origin");
    if (origin && origin !== url.origin) throw new HttpError(403, "Nguồn yêu cầu không hợp lệ.");
  }

  if (route === "POST /api/login") {
    const { credential } = await readJson(request);
    const email = await verifyGoogleToken(credential, env.GOOGLE_CLIENT_ID);
    const me = await callScript(env, "bootstrap", email);
    if (!me.ok) return json(me, 403);
    const token = await signSession(email, env.API_SECRET);
    return json(me, 200, { "set-cookie": cookie(token, SESSION_SECONDS, url) });
  }

  if (route === "POST /api/logout") return json({ ok: true }, 200, { "set-cookie": cookie("", 0, url) });

  const email = await readSession(request, env.API_SECRET);
  if (!email) throw new HttpError(401, "Vui lòng đăng nhập.");

  if (route === "GET /api/me") return json(await callScript(env, "bootstrap", email));

  if (route === "GET /api/dashboard") {
    const module = url.searchParams.get("module");
    const year = Number(url.searchParams.get("year"));
    const month = Number(url.searchParams.get("month"));
    return json(await callScript(env, "dashboard", email, { module, year, month }));
  }

  if (route === "POST /api/upload") {
    const { module, center, dateKey, files } = await readJson(request);
    return json(await callScript(env, "upload", email, { module, center, dateKey, files }));
  }

  throw new HttpError(404, "Không tìm thấy.");
}

async function readJson(request) {
  if (!(request.headers.get("content-type") || "").includes("application/json")) {
    throw new HttpError(415, "Yêu cầu không hợp lệ.");
  }
  if (Number(request.headers.get("content-length") || 0) > MAX_BODY) {
    throw new HttpError(413, "Ảnh quá nặng. Hãy chọn ít ảnh hơn.");
  }
  const text = await request.text();
  if (text.length > MAX_BODY) throw new HttpError(413, "Ảnh quá nặng. Hãy chọn ít ảnh hơn.");
  try {
    return JSON.parse(text) || {};
  } catch {
    throw new HttpError(400, "Dữ liệu không hợp lệ.");
  }
}

/* ===== Đăng nhập Google ===== */
async function verifyGoogleToken(credential, clientId) {
  if (!credential) throw new HttpError(400, "Thiếu thông tin đăng nhập.");
  const res = await fetch("https://oauth2.googleapis.com/tokeninfo?id_token=" + encodeURIComponent(credential));
  if (!res.ok) throw new HttpError(401, "Phiên Google không hợp lệ. Hãy đăng nhập lại.");
  const t = await res.json();
  const issuerOk = t.iss === "accounts.google.com" || t.iss === "https://accounts.google.com";
  const valid =
    t.aud === clientId && issuerOk && String(t.email_verified) === "true" && Number(t.exp) * 1000 > Date.now();
  if (!valid || !t.email) throw new HttpError(401, "Không xác thực được tài khoản Google.");
  return String(t.email).toLowerCase();
}

/* ===== Phiên đăng nhập (cookie ký HMAC) ===== */
const b64url = (bytes) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64url = (s) =>
  Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

function hmacKey(secret) {
  return crypto.subtle.importKey("raw", enc.encode("session:" + secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
    "verify",
  ]);
}

async function signSession(email, secret) {
  const exp = Math.floor(Date.now() / 1000) + SESSION_SECONDS;
  const body = b64url(enc.encode(JSON.stringify({ email, exp })));
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(secret), enc.encode(body));
  return `${body}.${b64url(sig)}`;
}

async function readSession(request, secret) {
  const match = (request.headers.get("cookie") || "").match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`));
  if (!match) return null;
  const [body, sig] = match[1].split(".");
  if (!body || !sig) return null;
  try {
    const ok = await crypto.subtle.verify("HMAC", await hmacKey(secret), fromB64url(sig), enc.encode(body));
    if (!ok) return null;
    const data = JSON.parse(new TextDecoder().decode(fromB64url(body)));
    return data.exp * 1000 > Date.now() ? data.email : null;
  } catch {
    return null;
  }
}

function cookie(value, maxAge, url) {
  const secure = url.protocol === "https:" ? "; Secure" : "";
  return `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

/* ===== Gọi Apps Script ===== */
async function callScript(env, action, email, payload = {}) {
  const res = await fetch(env.APPS_SCRIPT_URL, {
    method: "POST",
    headers: { "content-type": "text/plain;charset=utf-8" },
    body: JSON.stringify({ secret: env.API_SECRET, action, email, payload }),
    redirect: "follow",
  });
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    console.error("Apps Script trả về không phải JSON", res.status, text.slice(0, 300));
    throw new HttpError(502, 'Không kết nối được Apps Script. Kiểm tra quyền truy cập "Anyone" và phiên bản deploy.');
  }
}
