import express, { Express, NextFunction, Request, RequestHandler, Response } from "express";

const MAX_PHOTOS = 5;
const MAX_HTML_CHARS = 8 * 1024 * 1024;
const MAX_BASE64_CHARS = 8 * 1024 * 1024;
const ALLOWED_IMAGE_MIMES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/heic",
  "image/heif",
]);

interface AppsScriptConfig {
  url: string;
  secret: string;
}

interface AppsScriptConfigResult {
  configured: boolean;
  config?: AppsScriptConfig;
  message?: string;
}

function sanitizeDriveName(raw: unknown, fallback = "คำร้องขอใช้ไฟ", maxLen = 120): string {
  const cleaned = String(raw ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/[/\\:*?"<>|]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+|\.+$/g, "")
    .slice(0, maxLen)
    .trim();
  return cleaned || fallback;
}

function safeGoogleUrl(raw: unknown): string | undefined {
  if (typeof raw !== "string" || !raw.trim()) return undefined;
  try {
    const parsed = new URL(raw.trim());
    if (
      parsed.protocol === "https:" &&
      (parsed.hostname === "drive.google.com" || parsed.hostname === "docs.google.com")
    ) {
      return parsed.toString();
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function getAppsScriptConfig(): AppsScriptConfigResult {
  const rawUrl = (process.env.APPS_SCRIPT_URL || "").trim();
  const secret = (process.env.APPS_SCRIPT_SECRET || "").trim();

  if (!rawUrl || !secret) {
    return {
      configured: false,
      message:
        "ยังไม่ได้ตั้งค่า APPS_SCRIPT_URL หรือ APPS_SCRIPT_SECRET ใน Environment Variables / Secrets ของเซิร์ฟเวอร์ (เช่น Vercel หรือ AI Studio)",
    };
  }

  try {
    const parsed = new URL(rawUrl);
    if (
      parsed.protocol !== "https:" ||
      parsed.hostname !== "script.google.com" ||
      !parsed.pathname.startsWith("/macros/s/") ||
      !parsed.pathname.endsWith("/exec")
    ) {
      return {
        configured: false,
        message:
          "รูปแบบ APPS_SCRIPT_URL ไม่ถูกต้อง (ต้องเป็นลิงก์ https://script.google.com/macros/s/.../exec)",
      };
    }
    return { configured: true, config: { url: parsed.toString(), secret } };
  } catch {
    return {
      configured: false,
      message: "รูปแบบ APPS_SCRIPT_URL ไม่ถูกต้อง",
    };
  }
}

function createRateLimiter(maxRequests: number, windowMs: number): RequestHandler {
  const hits = new Map<string, number[]>();
  return (req: Request, res: Response, next: NextFunction) => {
    const ip = req.ip || req.socket.remoteAddress || "unknown";
    const now = Date.now();
    const windowStart = now - windowMs;
    const recent = (hits.get(ip) || []).filter((ts) => ts > windowStart);
    if (recent.length >= maxRequests) {
      res.status(429).json({ ok: false, error: "ส่งคำขอถี่เกินไป กรุณารอสักครู่แล้วลองใหม่" });
      return;
    }
    recent.push(now);
    hits.set(ip, recent);
    if (hits.size > 1000) {
      for (const [key, timestamps] of hits.entries()) {
        if (timestamps.every((ts) => ts <= windowStart)) hits.delete(key);
      }
    }
    next();
  };
}

function enforceSameOrigin(req: Request, res: Response, next: NextFunction) {
  const origin = req.get("origin");
  if (!origin) {
    next();
    return;
  }
  try {
    const originHost = new URL(origin).host.toLowerCase();
    const allowedHosts = new Set<string>();
    const forwardedHost = req.get("x-forwarded-host")?.split(",")[0]?.trim().toLowerCase();
    const hostHeader = req.get("host")?.trim().toLowerCase();
    if (forwardedHost) allowedHosts.add(forwardedHost);
    if (hostHeader) allowedHosts.add(hostHeader);

    if (process.env.APP_URL) {
      try {
        allowedHosts.add(new URL(process.env.APP_URL).host.toLowerCase());
      } catch {
        // Ignore malformed APP_URL
      }
    }

    for (const vercelHost of [
      process.env.VERCEL_URL,
      process.env.VERCEL_BRANCH_URL,
      process.env.VERCEL_PROJECT_PRODUCTION_URL,
    ]) {
      if (vercelHost && vercelHost.trim()) {
        allowedHosts.add(
          vercelHost
            .trim()
            .replace(/^https?:\/\//i, "")
            .replace(/\/.*$/, "")
            .toLowerCase()
        );
      }
    }

    if (allowedHosts.size > 0 && !allowedHosts.has(originHost)) {
      res.status(403).json({ ok: false, error: "ไม่อนุญาตการเรียกข้ามโดเมน" });
      return;
    }
    next();
  } catch {
    res.status(400).json({ ok: false, error: "Origin header ไม่ถูกต้อง" });
  }
}

function safeJsonParser(limit: string): RequestHandler {
  const parser = express.json({ limit });
  return (req: Request, res: Response, next: NextFunction) => {
    if (req.body !== undefined && req.readableEnded) {
      if (typeof req.body === "string" || Buffer.isBuffer(req.body)) {
        try {
          req.body = JSON.parse(req.body.toString("utf8"));
        } catch {
          res.status(400).json({ ok: false, error: "รูปแบบข้อมูล JSON ไม่ถูกต้อง" });
          return;
        }
      }
      next();
      return;
    }
    parser(req, res, next);
  };
}

function stripActiveHtmlTags(html: string): string {
  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<\/?(?:script|iframe|object|embed)\b[^>]*>/gi, "");
}

async function callAppsScript(
  scriptConfig: AppsScriptConfig,
  payload: Record<string, unknown>
): Promise<Record<string, unknown>> {
  let upstream: globalThis.Response;
  try {
    upstream = await fetch(scriptConfig.url, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ ...payload, secret: scriptConfig.secret }),
      redirect: "follow",
      signal: AbortSignal.timeout(55_000),
    });
  } catch (err) {
    const name = err instanceof Error ? err.name : "";
    if (name === "TimeoutError" || name === "AbortError") {
      throw new Error("หมดเวลาเชื่อมต่อ Google Apps Script กรุณาลองใหม่อีกครั้ง");
    }
    throw new Error("ไม่สามารถเชื่อมต่อ Google Apps Script ได้ในขณะนี้");
  }

  if (upstream.url) {
    let finalHost = "";
    try {
      finalHost = new URL(upstream.url).hostname.toLowerCase();
    } catch {
      finalHost = "";
    }
    if (finalHost === "accounts.google.com") {
      throw new Error(
        'Google Apps Script ต้องยืนยันตัวตน กรุณาตั้งค่าสิทธิ์ Deploy เป็น "ทุกคน (Anyone)"'
      );
    }
    if (finalHost && finalHost !== "script.google.com" && finalHost !== "script.googleusercontent.com") {
      throw new Error("ปลายทาง Google Apps Script ส่งกลับโฮสต์ที่ไม่รองรับ");
    }
  }

  const rawText = await upstream.text();
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(rawText) as Record<string, unknown>;
  } catch {
    throw new Error(
      'Google Apps Script ตอบกลับไม่ถูกต้อง กรุณาตรวจสอบว่า Deploy เป็นเว็บแอปและตั้งสิทธิ์ "ทุกคน (Anyone)"'
    );
  }

  if (!parsed || parsed.ok !== true) {
    const errText = typeof parsed?.error === "string" ? parsed.error.slice(0, 300) : "";
    if (errText === "Unauthorized") {
      throw new Error("รหัสลับ APPS_SCRIPT_SECRET ไม่ตรงกับค่า API_SECRET ใน Google Apps Script");
    }
    throw new Error(errText || `เชื่อมต่อ Google Apps Script ไม่สำเร็จ (${upstream.status})`);
  }

  return parsed;
}

function sanitizeFolder(raw: unknown) {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.id !== "string" || !obj.id) return null;
  return {
    id: obj.id,
    name: typeof obj.name === "string" ? obj.name : "ไม่ระบุชื่อ",
    webViewLink: safeGoogleUrl(obj.webViewLink),
    modifiedTime: typeof obj.modifiedTime === "string" ? obj.modifiedTime : undefined,
  };
}

const jsonErrorHandler = (err: unknown, _req: Request, res: Response, next: NextFunction) => {
  if (err && typeof err === "object") {
    const errType = (err as { type?: string }).type;
    if (errType === "entity.too.large") {
      res.status(413).json({ ok: false, error: "ขนาดไฟล์รวมใหญ่เกินกำหนด" });
      return;
    }
    if (errType === "entity.parse.failed") {
      res.status(400).json({ ok: false, error: "รูปแบบข้อมูล JSON ไม่ถูกต้อง" });
      return;
    }
  }
  next(err);
};

const readLimiter = createRateLimiter(60, 5 * 60 * 1000);
const uploadLimiter = createRateLimiter(20, 15 * 60 * 1000);

export const handleHealth: RequestHandler = (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json({ status: "ok", service: "GPS.Pea.TKT" });
};

export const handleStatus: RequestHandler = (_req, res) => {
  const cfg = getAppsScriptConfig();
  if (!cfg.configured || !cfg.config) {
    res.json({
      configured: false,
      error: cfg.message || "ยังไม่ได้ตั้งค่าการเชื่อมต่อ Google Drive",
    });
    return;
  }
  res.json({ configured: true });
};

export const handleFolders: RequestHandler = async (req, res) => {
  const cfg = getAppsScriptConfig();
  if (!cfg.configured || !cfg.config) {
    res.status(503).json({
      ok: false,
      configured: false,
      error: cfg.message || "ยังไม่ได้ตั้งค่าการเชื่อมต่อ Google Drive",
    });
    return;
  }
  const rawSize = Number(req.query.pageSize);
  const pageSize = Number.isFinite(rawSize) ? Math.min(Math.max(Math.trunc(rawSize), 1), 50) : 20;
  try {
    const data = await callAppsScript(cfg.config, { action: "list", pageSize });
    const files = Array.isArray(data.files)
      ? data.files
          .map(sanitizeFolder)
          .filter((item): item is NonNullable<typeof item> => item !== null)
      : [];
    res.json({ ok: true, files });
  } catch (err) {
    res.status(502).json({
      ok: false,
      error: err instanceof Error ? err.message : "โหลดรายการโฟลเดอร์ไม่สำเร็จ",
    });
  }
};

export const handleCheckFolder: RequestHandler = async (req, res) => {
  const cfg = getAppsScriptConfig();
  if (!cfg.configured || !cfg.config) {
    res.status(503).json({
      ok: false,
      configured: false,
      error: cfg.message || "ยังไม่ได้ตั้งค่าการเชื่อมต่อ Google Drive",
    });
    return;
  }
  const rawName = req.body?.folderName;
  if (typeof rawName !== "string" || !rawName.trim()) {
    res.status(400).json({ ok: false, error: "กรุณาระบุชื่อโฟลเดอร์" });
    return;
  }
  const folderName = sanitizeDriveName(rawName);
  try {
    const data = await callAppsScript(cfg.config, { action: "check", folderName });
    res.json({ ok: true, folder: sanitizeFolder(data.folder) });
  } catch (err) {
    res.status(502).json({
      ok: false,
      error: err instanceof Error ? err.message : "ตรวจสอบโฟลเดอร์ไม่สำเร็จ",
    });
  }
};

export const handleUpload: RequestHandler = async (req, res) => {
  const cfg = getAppsScriptConfig();
  if (!cfg.configured || !cfg.config) {
    res.status(503).json({
      ok: false,
      configured: false,
      error: cfg.message || "ยังไม่ได้ตั้งค่าการเชื่อมต่อ Google Drive",
    });
    return;
  }

  const body = req.body;
  if (!body || typeof body !== "object") {
    res.status(400).json({ ok: false, error: "ข้อมูลคำขอไม่ถูกต้อง" });
    return;
  }

  if (typeof body.folderName !== "string" || !body.folderName.trim()) {
    res.status(400).json({ ok: false, error: "กรุณาระบุชื่อ-นามสกุลสำหรับตั้งชื่อโฟลเดอร์" });
    return;
  }

  if (typeof body.documentHtml !== "string" || body.documentHtml.length > MAX_HTML_CHARS) {
    res.status(400).json({ ok: false, error: "ข้อมูลเอกสารไม่ถูกต้องหรือมีขนาดใหญ่เกินกำหนด" });
    return;
  }

  if (body.photos !== undefined && !Array.isArray(body.photos)) {
    res.status(400).json({ ok: false, error: "รูปแบบรายการรูปภาพไม่ถูกต้อง" });
    return;
  }

  const rawPhotos: unknown[] = Array.isArray(body.photos) ? body.photos : [];
  if (rawPhotos.length > MAX_PHOTOS) {
    res.status(400).json({ ok: false, error: `แนบรูปภาพได้สูงสุด ${MAX_PHOTOS} รูป` });
    return;
  }

  const validatedPhotos: Array<{ name: string; mimeType: string; base64: string }> = [];
  for (let i = 0; i < rawPhotos.length; i++) {
    const item = rawPhotos[i];
    if (!item || typeof item !== "object") {
      res.status(400).json({ ok: false, error: "ข้อมูลรูปภาพไม่ถูกต้อง" });
      return;
    }
    const photo = item as Record<string, unknown>;
    const mimeType = typeof photo.mimeType === "string" ? photo.mimeType.trim().toLowerCase() : "";
    const base64 = typeof photo.base64 === "string" ? photo.base64.trim() : "";
    if (!ALLOWED_IMAGE_MIMES.has(mimeType)) {
      res.status(400).json({ ok: false, error: "รองรับเฉพาะไฟล์รูปภาพ (JPG, PNG, WEBP, GIF, HEIC)" });
      return;
    }
    if (!base64 || base64.length > MAX_BASE64_CHARS || !/^[A-Za-z0-9+/=]+$/.test(base64)) {
      res.status(400).json({ ok: false, error: "ข้อมูลไฟล์รูปภาพไม่ถูกต้องหรือมีขนาดใหญ่เกินกำหนด" });
      return;
    }
    validatedPhotos.push({
      name: sanitizeDriveName(photo.name, `photo_${i + 1}.jpg`, 150),
      mimeType: mimeType === "image/jpg" ? "image/jpeg" : mimeType,
      base64,
    });
  }

  const folderName = sanitizeDriveName(body.folderName, "คำร้องขอใช้ไฟ", 120);
  const documentBaseName = sanitizeDriveName(
    body.documentBaseName,
    `คำร้องขอใช้ไฟ_${folderName}`,
    140
  );
  const reuseExisting = body.reuseExisting === true;

  try {
    const data = await callAppsScript(cfg.config, {
      action: "upload",
      folderName,
      documentBaseName,
      reuseExisting,
      documentHtml: stripActiveHtmlTags(body.documentHtml),
      photos: validatedPhotos,
    });

    const rawResult = (data.result || {}) as Record<string, unknown>;
    const folder = sanitizeFolder(rawResult.folder);
    const docObj = (rawResult.documentFile || {}) as Record<string, unknown>;
    if (!folder || typeof docObj.id !== "string") {
      throw new Error("ไม่ได้รับข้อมูลไฟล์ที่บันทึกจาก Google Apps Script");
    }

    const uploadedPhotos = Array.isArray(rawResult.uploadedPhotos)
      ? rawResult.uploadedPhotos
          .map((p) => {
            if (!p || typeof p !== "object") return null;
            const po = p as Record<string, unknown>;
            if (typeof po.id !== "string") return null;
            return {
              id: po.id,
              name: typeof po.name === "string" ? po.name : "photo",
              webViewLink: safeGoogleUrl(po.webViewLink),
            };
          })
          .filter((item): item is NonNullable<typeof item> => item !== null)
      : [];

    res.json({
      ok: true,
      result: {
        folder,
        documentFile: {
          id: docObj.id,
          name: typeof docObj.name === "string" ? docObj.name : documentBaseName,
          webViewLink: safeGoogleUrl(docObj.webViewLink),
        },
        uploadedPhotos,
        usedHtmlFallback: Boolean(rawResult.usedHtmlFallback),
      },
    });
  } catch (err) {
    res.status(502).json({
      ok: false,
      error: err instanceof Error ? err.message : "บันทึกลง Google Drive ไม่สำเร็จ",
    });
  }
};

export function createSingleEndpointApp(
  method: "GET" | "POST",
  handlers: RequestHandler[]
): Express {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  app.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });
  app.use((req, res, next) => {
    if (req.method !== method) {
      res.setHeader("Allow", method);
      res.status(405).json({ ok: false, error: `รองรับเฉพาะเมธอด ${method}` });
      return;
    }
    next();
  });
  if (method === "GET") {
    app.get("*", ...handlers);
  } else {
    app.post("*", ...handlers);
  }
  app.use(jsonErrorHandler);
  return app;
}

export const statusMiddleware: RequestHandler[] = [readLimiter, handleStatus];
export const foldersMiddleware: RequestHandler[] = [readLimiter, handleFolders];
export const checkFolderMiddleware: RequestHandler[] = [
  enforceSameOrigin,
  readLimiter,
  safeJsonParser("32kb"),
  handleCheckFolder,
];
export const uploadMiddleware: RequestHandler[] = [
  enforceSameOrigin,
  uploadLimiter,
  safeJsonParser("25mb"),
  handleUpload,
];

export function registerApiRoutes(app: Express) {
  const router = express.Router();
  router.get("/health", handleHealth);
  router.use("/service-request", (_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });
  router.get("/service-request/status", ...statusMiddleware);
  router.get("/service-request/folders", ...foldersMiddleware);
  router.post("/service-request/check-folder", ...checkFolderMiddleware);
  router.post("/service-request/upload", ...uploadMiddleware);
  router.use(jsonErrorHandler);
  router.use((_req, res) => {
    res.status(404).json({ ok: false, error: "ไม่พบเส้นทาง API ที่ร้องขอ" });
  });
  app.use("/api", router);
}
