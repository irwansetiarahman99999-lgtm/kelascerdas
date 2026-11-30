import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const GOOGLE_CLIENT_ID = Deno.env.get("GOOGLE_CLIENT_ID") ?? "";
const GOOGLE_CLIENT_SECRET = Deno.env.get("GOOGLE_CLIENT_SECRET") ?? "";
const APP_ORIGIN = "https://irwansetiarahman99999-lgtm.github.io";
const APP_RETURN_URL = APP_ORIGIN + "/kelascerdas/";
const REDIRECT_URI = SUPABASE_URL + "/functions/v1/google-drive-oauth";
const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";

function getServiceKey(): string {
  const secretsJson = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (secretsJson) {
    try {
      const parsed = JSON.parse(secretsJson);
      if (parsed?.default) return parsed.default;
    } catch {
      // Fall back to the legacy service-role environment variable below.
    }
  }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
}

const SERVICE_KEY = getServiceKey();
const admin = SUPABASE_URL && SERVICE_KEY
  ? createClient(SUPABASE_URL, SERVICE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    })
  : null;

const corsHeaders = {
  "Access-Control-Allow-Origin": APP_ORIGIN,
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "86400",
};

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

function randomState(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

async function sha256Hex(value: string): Promise<string> {
  const data = new TextEncoder().encode(value);
  const hash = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function redirectToApp(status: "connected" | "error"): Response {
  const target = new URL(APP_RETURN_URL);
  target.searchParams.set("google_drive", status);
  return new Response(null, {
    status: 302,
    headers: {
      "Location": target.toString(),
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
}

function htmlError(message: string, status = 400): Response {
  const safe = message.replace(/[<>&"]/g, "");
  const html = '<!doctype html><html lang="id"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>KelasCerdas</title><body style="font:16px system-ui;background:#0b1730;color:#eef4ff;padding:32px"><h2>Koneksi Google Drive belum berhasil</h2><p>' +
    safe + '</p><p>Silakan kembali ke KelasCerdas dan coba lagi.</p><a style="color:#8bd4ff" href="' +
    APP_RETURN_URL + '">Kembali ke KelasCerdas</a></body></html>';
  return new Response(html, {
    status,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });
}

async function startOAuth(req: Request): Promise<Response> {
  if (!admin) return json({ error: "Backend Supabase belum siap." }, 500);
  if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET) {
    return json({ error: "Kredensial Google belum dipasang di Supabase Secrets." }, 503);
  }

  const origin = req.headers.get("origin");
  if (origin !== APP_ORIGIN) return json({ error: "Origin tidak diizinkan." }, 403);

  const authHeader = req.headers.get("authorization") ?? "";
  const bearer = authHeader.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!bearer) return json({ error: "Silakan masuk ke akun guru terlebih dahulu." }, 401);

  const { data: userData, error: userError } = await admin.auth.getUser(bearer);
  if (userError || !userData.user) {
    return json({ error: "Sesi guru tidak valid atau sudah berakhir. Silakan masuk ulang." }, 401);
  }

  const state = randomState();
  const stateHash = await sha256Hex(state);
  const { error: insertError } = await admin
    .from("google_drive_oauth_states")
    .insert({
      state_hash: stateHash,
      owner_id: userData.user.id,
      expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
    });
  if (insertError) return json({ error: "Tidak dapat memulai proses sambungan. Coba lagi." }, 500);

  const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  authUrl.searchParams.set("client_id", GOOGLE_CLIENT_ID);
  authUrl.searchParams.set("redirect_uri", REDIRECT_URI);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("scope", DRIVE_SCOPE);
  authUrl.searchParams.set("access_type", "offline");
  authUrl.searchParams.set("prompt", "consent");
  authUrl.searchParams.set("include_granted_scopes", "true");
  authUrl.searchParams.set("state", state);

  return json({ authorization_url: authUrl.toString() });
}


async function checkOAuthStatus(req: Request): Promise<Response> {
  if (!admin) return json({ error: "Backend Supabase belum siap." }, 500);
  if (req.headers.get("origin") !== APP_ORIGIN) {
    return json({ error: "Origin tidak diizinkan." }, 403);
  }
  const authHeader = req.headers.get("authorization") ?? "";
  const bearer = authHeader.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!bearer) return json({ error: "Silakan masuk ke akun guru terlebih dahulu." }, 401);

  const { data: userData, error: userError } = await admin.auth.getUser(bearer);
  if (userError || !userData.user) {
    return json({ error: "Sesi guru tidak valid atau sudah berakhir." }, 401);
  }

  const { data, error } = await admin
    .from("google_drive_connections")
    .select("connected_at, scopes")
    .eq("owner_id", userData.user.id)
    .maybeSingle();

  if (error) return json({ error: "Status koneksi Drive belum dapat diperiksa." }, 500);
  return json({
    connected: Boolean(data),
    connected_at: data?.connected_at ?? null,
    scopes: data?.scopes ?? null,
  });
}

async function handleCallback(url: URL): Promise<Response> {
  if (!admin) return htmlError("Backend Supabase belum siap.", 500);

  const googleError = url.searchParams.get("error");
  if (googleError) return redirectToApp("error");

  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  if (!code || !state || state.length < 32 || state.length > 256) {
    return htmlError("Respons Google tidak lengkap. Silakan mulai sambungan dari KelasCerdas.");
  }

  const stateHash = await sha256Hex(state);
  const { data: stateRow, error: stateError } = await admin
    .from("google_drive_oauth_states")
    .delete()
    .eq("state_hash", stateHash)
    .gt("expires_at", new Date().toISOString())
    .select("owner_id")
    .maybeSingle();

  if (stateError || !stateRow?.owner_id) {
    return htmlError("Sesi sambungan sudah kedaluwarsa atau tidak valid. Mulai lagi dari KelasCerdas.");
  }

  if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET) {
    return htmlError("Kredensial Google belum dikonfigurasi di Supabase.", 503);
  }

  const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: GOOGLE_CLIENT_ID,
      client_secret: GOOGLE_CLIENT_SECRET,
      redirect_uri: REDIRECT_URI,
      grant_type: "authorization_code",
    }),
  });

  const tokenData = await tokenResponse.json().catch(() => ({}));
  if (!tokenResponse.ok || !tokenData.refresh_token) {
    return htmlError("Google tidak memberikan token sambungan. Silakan ulangi persetujuan Google.", 400);
  }

  const expiry = typeof tokenData.expires_in === "number"
    ? new Date(Date.now() + tokenData.expires_in * 1000).toISOString()
    : null;

  const { error: saveError } = await admin.rpc("kc_save_google_drive_refresh_token", {
    p_owner_id: stateRow.owner_id,
    p_refresh_token: tokenData.refresh_token,
    p_scopes: tokenData.scope ?? DRIVE_SCOPE,
    p_token_expiry: expiry,
  });

  if (saveError) {
    return htmlError("Persetujuan Google diterima, tetapi penyimpanan token aman gagal. Hubungi administrator KelasCerdas.", 500);
  }

  return redirectToApp("connected");
}



async function uploadReport(req: Request, body: {
  file_name?: string;
  mime_type?: string;
  file_base64?: string;
}): Promise<Response> {
  if (!admin) return json({ error: "Backend Supabase belum siap." }, 500);
  if (req.headers.get("origin") !== APP_ORIGIN) {
    return json({ error: "Origin tidak diizinkan." }, 403);
  }

  const authHeader = req.headers.get("authorization") ?? "";
  const bearer = authHeader.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!bearer) return json({ error: "Silakan masuk ke akun guru terlebih dahulu." }, 401);

  const { data: userData, error: userError } = await admin.auth.getUser(bearer);
  if (userError || !userData.user) {
    return json({ error: "Sesi guru tidak valid atau sudah berakhir. Silakan masuk ulang." }, 401);
  }

  const fileNameRaw = String(body.file_name ?? "").trim();
  const mimeType = String(body.mime_type ?? "").trim();
  const fileBase64 = String(body.file_base64 ?? "");
  if (!fileNameRaw || fileNameRaw.length > 180 || /[\\/:*?"<>|]/.test(fileNameRaw)) {
    return json({ error: "Nama berkas tidak valid." }, 400);
  }
  if (mimeType !== "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet") {
    return json({ error: "Jenis berkas belum didukung. Gunakan Excel (.xlsx)." }, 415);
  }
  if (!fileBase64 || fileBase64.length > 5_600_000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(fileBase64)) {
    return json({ error: "Ukuran atau isi berkas tidak valid. Maksimal sekitar 4 MB." }, 413);
  }

  const { data: tokenRows, error: tokenError } = await admin.rpc(
    "kc_get_google_drive_refresh_token",
    { p_owner_id: userData.user.id },
  );
  if (tokenError) {
    return json({ error: "Sambungan Google Drive belum dapat dibaca. Hubungkan ulang akun Google." }, 500);
  }
  const tokenRow = Array.isArray(tokenRows) ? tokenRows[0] : tokenRows;
  const refreshToken = tokenRow?.refresh_token;
  if (!refreshToken) {
    return json({ error: "Google Drive belum terhubung. Hubungkan akun Google terlebih dahulu." }, 409);
  }

  const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: GOOGLE_CLIENT_ID,
      client_secret: GOOGLE_CLIENT_SECRET,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
  });
  const tokenData = await tokenResponse.json().catch(() => ({}));
  if (!tokenResponse.ok || !tokenData.access_token) {
    return json({ error: "Sambungan Google Drive kedaluwarsa. Hubungkan ulang akun Google." }, 401);
  }

  const driveHeaders = { Authorization: "Bearer " + tokenData.access_token };
  async function findOrCreateFolder(name: string, parentId?: string): Promise<string> {
    const escapedName = name.replaceAll("\\", "\\\\").replaceAll("'", "\\'");
    const clauses = [
      "name = '" + escapedName + "'",
      "mimeType = 'application/vnd.google-apps.folder'",
      "trashed = false",
    ];
    if (parentId) clauses.push("'" + parentId + "' in parents");

    const searchUrl = new URL("https://www.googleapis.com/drive/v3/files");
    searchUrl.searchParams.set("q", clauses.join(" and "));
    searchUrl.searchParams.set("pageSize", "1");
    searchUrl.searchParams.set("spaces", "drive");
    searchUrl.searchParams.set("fields", "files(id,name)");
    const searchResponse = await fetch(searchUrl, { headers: driveHeaders });
    const searchData = await searchResponse.json().catch(() => ({}));
    if (!searchResponse.ok) {
      throw new Error(searchData.error?.message || "Folder Google Drive belum dapat diperiksa.");
    }
    const existing = searchData.files?.[0]?.id;
    if (existing) return existing;

    const metadata: Record<string, unknown> = {
      name,
      mimeType: "application/vnd.google-apps.folder",
    };
    if (parentId) metadata.parents = [parentId];
    const createResponse = await fetch("https://www.googleapis.com/drive/v3/files?fields=id,name", {
      method: "POST",
      headers: { ...driveHeaders, "Content-Type": "application/json" },
      body: JSON.stringify(metadata),
    });
    const createData = await createResponse.json().catch(() => ({}));
    if (!createResponse.ok || !createData.id) {
      throw new Error(createData.error?.message || "Folder arsip KelasCerdas gagal dibuat.");
    }
    return createData.id;
  }

  try {
    const rootFolder = await findOrCreateFolder("KelasCerdas");
    const reportFolder = await findOrCreateFolder("Rekap Nilai", rootFolder);
    const binary = Uint8Array.from(atob(fileBase64), (char) => char.charCodeAt(0));
    const boundary = "kelascerdas_" + crypto.randomUUID().replaceAll("-", "");
    const metadata = JSON.stringify({
      name: fileNameRaw,
      mimeType,
      parents: [reportFolder],
      description: "Arsip rekap nilai yang dibuat dari aplikasi KelasCerdas.",
    });
    const encoder = new TextEncoder();
    const partOne = encoder.encode(
      "--" + boundary + "\r\n" +
      "Content-Type: application/json; charset=UTF-8\r\n\r\n" +
      metadata + "\r\n" +
      "--" + boundary + "\r\n" +
      "Content-Type: " + mimeType + "\r\n\r\n"
    );
    const partTwo = encoder.encode("\r\n--" + boundary + "--");
    const uploadBody = new Uint8Array(partOne.length + binary.length + partTwo.length);
    uploadBody.set(partOne, 0);
    uploadBody.set(binary, partOne.length);
    uploadBody.set(partTwo, partOne.length + binary.length);

    const uploadUrl = new URL("https://www.googleapis.com/upload/drive/v3/files");
    uploadUrl.searchParams.set("uploadType", "multipart");
    uploadUrl.searchParams.set("fields", "id,name,mimeType,webViewLink,createdTime");
    const uploadResponse = await fetch(uploadUrl, {
      method: "POST",
      headers: {
        ...driveHeaders,
        "Content-Type": "multipart/related; boundary=" + boundary,
      },
      body: uploadBody,
    });
    const uploadData = await uploadResponse.json().catch(() => ({}));
    if (!uploadResponse.ok || !uploadData.id) {
      throw new Error(uploadData.error?.message || "Berkas belum berhasil disimpan ke Google Drive.");
    }

    return json({
      saved: true,
      file_id: uploadData.id,
      file_name: uploadData.name || fileNameRaw,
      folder: "KelasCerdas/Rekap Nilai",
      web_view_link: uploadData.webViewLink || "https://drive.google.com/drive/u/0/search?q=" + encodeURIComponent(fileNameRaw),
      created_at: uploadData.createdTime || new Date().toISOString(),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Penyimpanan Google Drive gagal.";
    return json({ error: message }, 502);
  }
}


function diagnostics(): Response {
  const clientId = Deno.env.get("GOOGLE_CLIENT_ID") ?? "";
  const clientSecret = Deno.env.get("GOOGLE_CLIENT_SECRET") ?? "";
  const serviceKey = getServiceKey();
  return json({
    diagnostics_only: true,
    google_client_id_present: clientId.trim().length > 0,
    google_client_id_format_ok: clientId.trim().endsWith(".apps.googleusercontent.com"),
    google_client_secret_present: clientSecret.trim().length > 0,
    google_client_secret_format_ok: clientSecret.trim().length >= 20,
    supabase_service_access_ready: Boolean(admin && serviceKey.length > 0)
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  const url = new URL(req.url);
  if (req.method === "GET" && url.searchParams.get("diagnostics") === "1") return diagnostics();
  if (req.method === "GET" && (url.searchParams.has("code") || url.searchParams.has("error"))) {
    return await handleCallback(url);
  }

  if (req.method !== "POST") return json({ error: "Method tidak didukung." }, 405);

  let body: { action?: string; file_name?: string; mime_type?: string; file_base64?: string } = {};
  try {
    body = await req.json();
  } catch {
    return json({ error: "Permintaan tidak valid." }, 400);
  }

  if (body.action === "start") return await startOAuth(req);
  if (body.action === "status") return await checkOAuthStatus(req);
  if (body.action === "upload_report") return await uploadReport(req, body);
  return json({ error: "Aksi tidak dikenal." }, 400);
});
