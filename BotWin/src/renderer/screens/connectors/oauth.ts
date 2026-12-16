// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Pedro Alencar
// Ports GoogleSignIn.swift and McpOAuth.swift. The browser opens the consent page, the code comes
// back to a one-time server on 127.0.0.1 (main process, oauth:loopback), and is exchanged with
// PKCE. Network calls to token/discovery endpoints go through the main process (oauth:fetchJSON).
import { native } from "../../lib/native.ts";
import { useApp } from "../../lib/store.ts";

type Fetched = { status: number; json: any; text: string; error?: string };
const fetchJSON = (url: string, init: { method?: string; headers?: Record<string, string>; body?: string; timeoutMs?: number } = {}) =>
  native.call<Fetched>("oauth:fetchJSON", url, init);

// ── shared bits ────────────────────────────────────────────────────────────

const base64URL = (bytes: Uint8Array) => {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const randomURLSafe = (count: number) => base64URL(crypto.getRandomValues(new Uint8Array(count)));
const challengeFor = async (verifier: string) => base64URL(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
const form = (fields: Record<string, string>) => new URLSearchParams(fields).toString();

/** The redirect server; `cancel` stops it (e.g. when the sheet closes). */
let active: string | null = null;
export function cancelSignIn() { if (active) { void native.call("oauth:cancelLoopback", active); active = null; } }

async function withLoopback<T>(run: (port: number, wait: () => Promise<Record<string, string>>) => Promise<T>): Promise<T> {
  const { port, id } = await native.call<{ port: number; id: string }>("oauth:loopback", { timeoutMs: 300_000 });
  active = id;
  try {
    return await run(port, async () => {
      const r = await native.call<{ query: Record<string, string> } | { error: string }>("oauth:waitLoopback", id);
      if ("error" in r) throw new Error(r.error === "cancelled" ? "O login foi cancelado." : r.error);
      return r.query;
    });
  } finally {
    void native.call("oauth:cancelLoopback", id);
    if (active === id) active = null;
  }
}

// ── Google (GoogleSignIn.swift) ────────────────────────────────────────────

export type GoogleService = "gmail" | "calendar" | "drive";
export const GOOGLE_SERVICES: Array<{ id: GoogleService; label: string; detail: string; scopes: string[] }> = [
  // modify: organizing many e-mails at once (botd gmail-organize.ts); it can't delete for good.
  { id: "gmail", label: "Gmail", detail: "Ler, buscar e organizar e-mails (arquivar, marcar), salvar rascunhos. Nunca apaga",
    scopes: ["https://www.googleapis.com/auth/gmail.readonly", "https://www.googleapis.com/auth/gmail.compose", "https://www.googleapis.com/auth/gmail.modify"] },
  { id: "calendar", label: "Agenda", detail: "Ver eventos e criar eventos com a sua aprovação", scopes: ["https://www.googleapis.com/auth/calendar.events"] },
  { id: "drive", label: "Drive", detail: "Buscar e ler arquivos", scopes: ["https://www.googleapis.com/auth/drive.readonly"] },
];

export type GoogleCredentials = { client_id: string; client_secret: string; refresh_token: string; email?: string; shared?: boolean };
type TokenAnswer = { access_token?: string; refresh_token?: string; expires_in?: number; error?: string; error_description?: string };

const GoogleFailure = {
  denied: (why: string) => new Error(`O Google não autorizou: ${why}.`),
  noCode: () => new Error("O Google não devolveu o código de acesso. Tente de novo."),
  exchange: (why: string) => new Error(`Não deu para concluir o login: ${why}.`),
};

/** The project's shared Google client (google-oauth Edge Function), or null when it isn't set up. */
export async function googleSharedClientID(): Promise<string | null> {
  const db = useApp.getState().db;
  if (!db) return null;
  try { return (await db.callFunction<{ client_id?: string }>("google-oauth", { action: "config" }))?.client_id || null; } catch { return null; }
}

/** Reads the credentials saved for a Google connector (its secret is the sign-in, as JSON). */
export function parseGoogleCredentials(secret: string | undefined | null): GoogleCredentials | null {
  if (!secret) return null;
  try { const c = JSON.parse(secret); return c && typeof c.client_id === "string" ? c : null; } catch { return null; }
}

/**
 * `shared`: signed in through the project's own Google client (its secret stays in the google-oauth
 * Edge Function), so there's no secret here. Otherwise your own Google Cloud client (ID and secret).
 * Returns the credentials JSON stored as the connector's secret.
 */
export async function googleSignIn(o: { services: GoogleService[]; clientId: string; clientSecret?: string; shared: boolean }): Promise<string> {
  const services = GOOGLE_SERVICES.filter((s) => o.services.includes(s.id));
  const verifier = randomURLSafe(64);
  const challenge = await challengeFor(verifier);
  const state = randomURLSafe(24);

  const { refresh, email } = await withLoopback(async (port, wait) => {
    const redirect = `http://127.0.0.1:${port}`;
    const auth = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    const q: Array<[string, string]> = [
      ["client_id", o.clientId], ["redirect_uri", redirect], ["response_type", "code"],
      ["scope", ["openid", "email", ...services.flatMap((s) => s.scopes)].join(" ")],
      ["code_challenge", challenge], ["code_challenge_method", "S256"],
      ["access_type", "offline"], ["prompt", "consent"], ["state", state],
    ];
    for (const [k, v] of q) auth.searchParams.append(k, v);
    await native.files.openExternal(auth.toString());

    const query = await wait();
    if (query.error != null) throw GoogleFailure.denied(query.error);
    if (query.state !== state || !query.code) throw GoogleFailure.noCode();
    const code = query.code;

    let token: TokenAnswer;
    if (o.shared) {
      const db = useApp.getState().db;
      if (!db) throw GoogleFailure.exchange("sem conexão com o servidor");
      token = await db.callFunction<TokenAnswer>("google-oauth", { action: "exchange", code, code_verifier: verifier, redirect_uri: redirect }, true);
    } else {
      const r = await fetchJSON("https://oauth2.googleapis.com/token", {
        method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: form({ client_id: o.clientId, client_secret: o.clientSecret ?? "", code, code_verifier: verifier, grant_type: "authorization_code", redirect_uri: redirect }),
      });
      if (r.status === 0) throw new Error(r.error ?? "Sem conexão.");
      if (!r.json || typeof r.json !== "object") throw GoogleFailure.exchange("resposta sem token");
      token = r.json;
    }
    if (!token?.refresh_token || !token.access_token) throw GoogleFailure.exchange(token?.error_description ?? token?.error ?? "resposta sem token");

    const who = await fetchJSON("https://openidconnect.googleapis.com/v1/userinfo", { headers: { Authorization: `Bearer ${token.access_token}` } });
    const email = typeof who.json?.email === "string" ? (who.json.email as string) : undefined;
    return { refresh: token.refresh_token, email };
  });

  // Same field order as the Swift Codable struct; nil optionals are left out.
  const creds: GoogleCredentials = { client_id: o.clientId, client_secret: o.shared ? "" : o.clientSecret ?? "", refresh_token: refresh };
  if (email != null) creds.email = email;
  if (o.shared) creds.shared = true;
  return JSON.stringify(creds);
}

// ── MCP OAuth (McpOAuth.swift) ─────────────────────────────────────────────

const McpFailure = {
  noLoginServer: () => new Error("Esse app não informa onde fazer login."),
  noRegistration: () => new Error("Esse app não deixa o Bots se registrar sozinho para o login."),
  registration: (why: string) => new Error(`O app recusou o registro do Bots: ${why}.`),
  denied: (why: string) => new Error(`O login não foi autorizado: ${why}.`),
  noCode: () => new Error("O app não devolveu o código de acesso. Tente de novo."),
  exchange: (why: string) => new Error(`Não deu para concluir o login: ${why}.`),
};

type AuthServer = { authorization_endpoint: string; token_endpoint: string; registration_endpoint?: string; scopes_supported?: string[] };

const originOf = (u: URL) => `${u.protocol}//${u.host}`;
const pathOf = (u: URL) => { const p = u.pathname.replace(/\/+$/, ""); return p === "/" ? "" : p; };

async function getJSON(url: string): Promise<any | null> {
  try { new URL(url); } catch { return null; }
  const r = await fetchJSON(url, { headers: { Accept: "application/json" }, timeoutMs: 10_000 });
  return r.status === 200 && r.json && typeof r.json === "object" ? r.json : null;
}

/** The login server: from the resource's metadata, else the server's own origin. */
async function discover(resource: URL): Promise<{ server: AuthServer; scopes: string[] }> {
  const origin = originOf(resource);
  let issuer = origin, scopes: string[] = [];
  const path = pathOf(resource);
  for (const candidate of [`/.well-known/oauth-protected-resource${path}`, "/.well-known/oauth-protected-resource"]) {
    const p = await getJSON(origin + candidate);
    if (p) {
      if (Array.isArray(p.authorization_servers) && typeof p.authorization_servers[0] === "string") issuer = p.authorization_servers[0];
      scopes = Array.isArray(p.scopes_supported) ? p.scopes_supported.filter((s: unknown) => typeof s === "string") : [];
      break;
    }
  }
  let issuerURL: URL;
  try { issuerURL = new URL(issuer); } catch { throw McpFailure.noLoginServer(); }
  const base = originOf(issuerURL), ipath = pathOf(issuerURL);
  for (const candidate of [`${base}/.well-known/oauth-authorization-server${ipath}`, `${base}${ipath}/.well-known/oauth-authorization-server`,
    `${base}/.well-known/openid-configuration${ipath}`, `${base}${ipath}/.well-known/openid-configuration`]) {
    const s = await getJSON(candidate);
    if (s && typeof s.authorization_endpoint === "string" && typeof s.token_endpoint === "string") return { server: s as AuthServer, scopes };
  }
  throw McpFailure.noLoginServer();
}

/** Our page on https that hands an app's login code to this computer (McpOAuth.returnPage). */
export const MCP_RETURN_PAGE = "https://updates.example.invalid/oauth.html";
/** The state sent: through the page it says where to ("p<port>.<state>": this computer's 127.0.0.1). */
export const mcpState = (state: string, port: number | null) => (port != null ? `p${port}.${state}` : state);
/** https, or this computer (McpOAuth.safe). */
export const safeURL = (u: URL) => u.protocol === "https:" || (u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname));

async function register(url: string, redirect: string): Promise<{ id: string; secret?: string }> {
  const r = await fetchJSON(url, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client_name: "Bots", redirect_uris: [redirect], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" }),
  });
  if (r.status === 0) throw new Error(r.error ?? "Sem conexão.");
  const reg = r.json && typeof r.json === "object" ? r.json : null;
  if (typeof reg?.client_id !== "string") {
    const why = reg?.error_description ?? reg?.error ?? `HTTP ${r.status}`;
    if (String(why).toLowerCase().includes("not registered")) {
      throw new Error("Esse app só aceita o login de programas que ele já conhece, e o Bots não está na lista dele. Conecte com uma chave de API do app, se ele tiver.");
    }
    throw McpFailure.registration(why);
  }
  return { id: reg.client_id, secret: typeof reg.client_secret === "string" ? reg.client_secret : undefined };
}

/**
 * Signs in to an app's MCP server the way the MCP spec describes. `only`: the permissions to ask
 * for, when the app shouldn't get all it offers. Returns the tokens JSON stored as the secret.
 */
export async function mcpOAuthSignIn(mcpURL: string, only?: string[]): Promise<string> {
  let resource: URL;
  try { resource = new URL(mcpURL); } catch { throw McpFailure.noLoginServer(); }
  const found = await discover(resource);
  const server = found.server;
  let scopes = found.scopes;
  if (only && only.length) scopes = only;
  if (!server.registration_endpoint) throw McpFailure.noRegistration();
  try { new URL(server.registration_endpoint); } catch { throw McpFailure.noRegistration(); }

  const verifier = randomURLSafe(64), state = randomURLSafe(24);
  const challenge = await challengeFor(verifier);

  return withLoopback(async (port, wait) => {
    // Where the login comes back. Each app accepts some addresses only: Calendly refuses this computer's
    // 127.0.0.1 (only https), so when an app refuses it, our page on https passes the code on to this
    // computer, the state saying which port (McpOAuth.swift; Alex, 20/10: "vários apps para conectar dão erro").
    let chosen: { client: { id: string; secret?: string }; redirect: string; viaPage: boolean } | null = null;
    let refused: unknown = McpFailure.noRegistration();
    for (const viaPage of [false, true]) {
      const redirect = viaPage ? MCP_RETURN_PAGE : `http://127.0.0.1:${port}/callback`;
      try { chosen = { client: await register(server.registration_endpoint!, redirect), redirect, viaPage }; break; } catch (e) { refused = e; }
    }
    if (!chosen) throw refused;
    const { client, redirect } = chosen;
    const sent = mcpState(state, chosen.viaPage ? port : null);
    let auth: URL;
    try { auth = new URL(server.authorization_endpoint); } catch { throw McpFailure.noLoginServer(); }
    // Addresses from the app's server: https (or this computer), and a bad one is an error.
    if (!safeURL(auth)) throw McpFailure.noLoginServer();
    const q: Array<[string, string]> = [
      ["response_type", "code"], ["client_id", client.id], ["redirect_uri", redirect], ["state", sent],
      ["code_challenge", challenge], ["code_challenge_method", "S256"], ["resource", mcpURL],
      ...(scopes.length ? [["scope", scopes.join(" ")] as [string, string]] : []),
    ];
    for (const [k, v] of q) auth.searchParams.append(k, v);
    await native.files.openExternal(auth.toString());

    const query = await wait();
    if (query.error != null) throw McpFailure.denied(query.error_description ?? query.error);
    if (query.state !== sent || !query.code) throw McpFailure.noCode();
    try { if (!safeURL(new URL(server.token_endpoint))) throw 0; } catch { throw McpFailure.exchange("o endereço de login do app é inválido"); }

    const fields: Record<string, string> = { grant_type: "authorization_code", code: query.code, redirect_uri: redirect, code_verifier: verifier, client_id: client.id, resource: mcpURL };
    if (client.secret) fields.client_secret = client.secret;
    const r = await fetchJSON(server.token_endpoint, {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" }, body: form(fields),
    });
    if (r.status === 0) throw new Error(r.error ?? "Sem conexão.");
    const token: TokenAnswer | null = r.json && typeof r.json === "object" ? r.json : null;
    if (!token?.access_token) throw McpFailure.exchange(token?.error_description ?? token?.error ?? "resposta sem token");

    // Same field order as the Swift Codable struct; nil optionals are left out.
    const out: Record<string, unknown> = { access_token: token.access_token };
    if (token.refresh_token != null) out.refresh_token = token.refresh_token;
    if (typeof token.expires_in === "number") out.expires_at = Date.now() / 1000 + token.expires_in;
    out.token_endpoint = server.token_endpoint;
    out.client_id = client.id;
    if (client.secret != null) out.client_secret = client.secret;
    out.resource = mcpURL;
    return JSON.stringify(out);
  });
}
