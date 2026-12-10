import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { Repository } from "./db.js";
import { keyedDigest, newId } from "./db.js";
import type { PublicUser } from "./domain.js";
import { signIdToken, type SigningKeys } from "./keys.js";

const ALLOWED_SCOPES = ["listings:read", "viewings:request", "openid", "email", "profile", "offline_access"];
const DEFAULT_SCOPES = ["listings:read", "viewings:request"];

export type ResolvedClient = {
  clientId: string;
  clientName: string;
  redirectUris: string[];
  authMethod: string;
  secretHash: string | null;
};

export type AuthorizeQuery = {
  responseType: string;
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  resource: string;
  scope: string;
  state: string;
  nonce: string;
};

const cimdCache = new Map<string, { expires: number; client: ResolvedClient }>();

export function authorizationServerMetadata(origin: string) {
  return {
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/oauth/token`,
    registration_endpoint: `${origin}/oauth/register`,
    revocation_endpoint: `${origin}/oauth/revoke`,
    userinfo_endpoint: `${origin}/oauth/userinfo`,
    jwks_uri: `${origin}/oauth/jwks`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none", "client_secret_basic", "client_secret_post"],
    scopes_supported: ALLOWED_SCOPES,
    subject_types_supported: ["public"],
    id_token_signing_alg_values_supported: ["RS256"],
    claims_supported: ["sub", "email", "email_verified", "name"],
    authorization_response_iss_parameter_supported: true,
    client_id_metadata_document_supported: true,
    service_documentation: `${origin}/connect`,
  };
}

export function protectedResourceMetadata(origin: string) {
  return {
    resource: `${origin}/mcp`,
    authorization_servers: [origin],
    scopes_supported: ["listings:read", "viewings:request"],
    bearer_methods_supported: ["header"],
    resource_name: "Demo Realty Penang listings",
    resource_documentation: `${origin}/connect`,
  };
}

export function normalizeScopes(requested: string | undefined): string[] {
  const asked = (requested ?? "")
    .split(/\s+/)
    .map((scope) => scope.trim())
    .filter(Boolean);
  const source = asked.length > 0 ? asked : DEFAULT_SCOPES;
  const granted = source.filter((scope) => ALLOWED_SCOPES.includes(scope));
  if (!granted.includes("listings:read") && (asked.length === 0 || asked.includes("listings:read"))) {
    granted.unshift("listings:read");
  }
  return [...new Set(granted)];
}

export async function resolveClient(repo: Repository, clientId: string): Promise<ResolvedClient | null> {
  if (clientId.startsWith("https://")) return fetchCimd(clientId);
  const stored = repo.findOauthClient(clientId);
  if (!stored) return null;
  return {
    clientId: stored.clientId,
    clientName: stored.clientName,
    redirectUris: stored.redirectUris,
    authMethod: stored.authMethod,
    secretHash: stored.clientSecretHash,
  };
}

async function fetchCimd(clientId: string): Promise<ResolvedClient | null> {
  const cached = cimdCache.get(clientId);
  if (cached && cached.expires > Date.now()) return cached.client;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch(clientId, {
      signal: controller.signal,
      headers: { accept: "application/json" },
    });
    if (!response.ok) return null;
    const doc = (await response.json()) as {
      client_id?: string;
      client_name?: string;
      redirect_uris?: unknown;
      token_endpoint_auth_method?: string;
    };
    if (doc.client_id && doc.client_id !== clientId) return null;
    if (!Array.isArray(doc.redirect_uris)) return null;
    const redirectUris = doc.redirect_uris.filter((uri): uri is string => typeof uri === "string" && validRedirect(uri));
    if (redirectUris.length === 0) return null;
    const client: ResolvedClient = {
      clientId,
      clientName: cleanName(doc.client_name || "Connected assistant"),
      redirectUris,
      authMethod: doc.token_endpoint_auth_method === "client_secret_post" ? "client_secret_post" : "none",
      secretHash: null,
    };
    cimdCache.set(clientId, { expires: Date.now() + 10 * 60 * 1000, client });
    return client;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function validRedirect(uri: string): boolean {
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return false;
  }
  if (url.hash) return false;
  if (url.protocol === "https:") return true;
  const loopback = url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "::1";
  return url.protocol === "http:" && loopback;
}

export function cleanName(value: string): string {
  return value.replace(/[\u0000-\u001f]/g, "").trim().slice(0, 80) || "Connected assistant";
}

export function acceptableResource(origin: string, resource: string | undefined): string | null {
  const canonical = `${origin}/mcp`;
  if (!resource) return canonical;
  let url: URL;
  try {
    url = new URL(resource);
  } catch {
    return null;
  }
  if (url.origin !== new URL(origin).origin) return null;
  const path = url.pathname.replace(/\/$/, "") || "/";
  if (path !== "/mcp" && path !== "/") return null;
  return path === "/" ? url.origin : `${url.origin}${path}`;
}

export function resourcesMatch(left: string, right: string): boolean {
  return left.replace(/\/$/, "") === right.replace(/\/$/, "");
}

export type RegisterResult =
  | { ok: true; body: Record<string, unknown> }
  | { ok: false; status: number; error: string; description: string };

export function registerClient(repo: Repository, body: Record<string, unknown>, sessionSecret: string): RegisterResult {
  const redirectUris = Array.isArray(body.redirect_uris) ? body.redirect_uris.filter((uri): uri is string => typeof uri === "string") : [];
  if (redirectUris.length === 0 || redirectUris.length > 10 || redirectUris.some((uri) => !validRedirect(uri))) {
    return {
      ok: false,
      status: 400,
      error: "invalid_client_metadata",
      description: "redirect_uris must be 1 to 10 https URLs, or http loopback URLs for a local test.",
    };
  }
  const requestedMethod = typeof body.token_endpoint_auth_method === "string" ? body.token_endpoint_auth_method : "none";
  const authMethod = ["none", "client_secret_basic", "client_secret_post"].includes(requestedMethod) ? requestedMethod : "none";
  const clientId = `mcp_${randomBytes(16).toString("base64url")}`;
  const secret = authMethod === "none" ? null : randomBytes(24).toString("base64url");
  const clientName = cleanName(typeof body.client_name === "string" ? body.client_name : "Connected assistant");
  repo.saveOauthClient({
    clientId,
    clientSecretHash: secret ? keyedDigest(sessionSecret, secret) : null,
    clientName,
    redirectUris,
    authMethod,
  });
  const response: Record<string, unknown> = {
    client_id: clientId,
    client_id_issued_at: Math.floor(Date.now() / 1000),
    client_secret_expires_at: 0,
    client_name: clientName,
    redirect_uris: redirectUris,
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: authMethod,
  };
  if (secret) response.client_secret = secret;
  if (typeof body.scope === "string") response.scope = body.scope;
  return { ok: true, body: response };
}

export function verifyPkce(verifier: string, challenge: string): boolean {
  const digest = createHash("sha256").update(verifier).digest("base64url");
  const left = Buffer.from(digest);
  const right = Buffer.from(challenge);
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

export function clientSecretOk(client: ResolvedClient, presented: string | undefined, sessionSecret: string): boolean {
  if (client.authMethod === "none" || !client.secretHash) return true;
  if (!presented) return false;
  const left = Buffer.from(keyedDigest(sessionSecret, presented));
  const right = Buffer.from(client.secretHash);
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

export function issueTokens(
  repo: Repository,
  keys: SigningKeys,
  origin: string,
  input: { client: ResolvedClient; user: PublicUser; resource: string; scope: string; nonce: string | null },
): Record<string, unknown> {
  const accessToken = randomBytes(32).toString("base64url");
  const refreshToken = randomBytes(32).toString("base64url");
  const expiresIn = 60 * 60;
  const now = Math.floor(Date.now() / 1000);
  const scope = input.scope;
  repo.saveToken({
    accessToken,
    refreshToken,
    clientId: input.client.clientId,
    clientName: input.client.clientName,
    userId: input.user.id,
    resource: input.resource,
    scope,
    expiresAt: new Date((now + expiresIn) * 1000).toISOString(),
    refreshExpiresAt: new Date((now + 30 * 24 * 3600) * 1000).toISOString(),
  });
  const body: Record<string, unknown> = {
    access_token: accessToken,
    token_type: "Bearer",
    expires_in: expiresIn,
    refresh_token: refreshToken,
    scope,
  };
  if (scope.split(" ").includes("openid")) {
    body.id_token = signIdToken(keys.privateKey, keys.kid, {
      iss: origin,
      sub: input.user.id,
      aud: input.client.clientId,
      exp: now + expiresIn,
      iat: now,
      auth_time: now,
      email: input.user.email,
      email_verified: true,
      name: input.user.name,
      ...(input.nonce ? { nonce: input.nonce } : {}),
    });
  }
  return body;
}

export function userInfo(user: PublicUser) {
  return {
    sub: user.id,
    email: user.email,
    email_verified: true,
    name: user.name,
  };
}

export function newTxId(): string {
  return newId("tx");
}

export function newAuthCode(): string {
  return randomBytes(24).toString("base64url");
}
