import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";
import express, { type NextFunction, type Request, type Response } from "express";
import { join } from "node:path";
import { brand } from "./brand.js";
import type { AppConfig } from "./config.js";
import type { Repository } from "./db.js";
import { verifyPassword } from "./db.js";
import {
  AREAS,
  PROPERTY_TYPES,
  TENURES,
  type ListingFilters,
  type ListingType,
  type PropertyType,
  type PublicUser,
  type Tenure,
} from "./domain.js";
import {
  bearerToken,
  clearCookie,
  formBody,
  originFrom,
  queryValue,
  readCookie,
  safeNext,
  secureOrigin,
  setCookie,
  signValue,
  unsignValue,
} from "./http-util.js";
import type { SigningKeys } from "./keys.js";
import { createMcpServer } from "./mcp.js";
import {
  acceptableResource,
  authorizationServerMetadata,
  cleanName,
  clientSecretOk,
  issueTokens,
  newAuthCode,
  newTxId,
  normalizeScopes,
  protectedResourceMetadata,
  registerClient,
  resolveClient,
  resourcesMatch,
  userInfo,
  verifyPkce,
} from "./oauth.js";
import {
  accountPage,
  connectPage,
  consentPage,
  dashboardPage,
  donePage,
  listingsPage,
  loginPage,
  messagePage,
  propertyPage,
  registerPage,
  type WebsiteFilters,
} from "./pages.js";

const SESSION = "drp_session";
const TX = "oauth_tx";

type AuthedRequest = Request & { auth?: AuthInfo };

export function createApp(repo: Repository, keys: SigningKeys, config: AppConfig): express.Express {
  const originOf = (req: Request) => originFrom(req, config.publicBaseUrl);
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  app.use(express.json({ limit: "1mb" }));
  app.use(express.urlencoded({ extended: false }));
  app.use((req, res, next) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
    res.setHeader(
      "Access-Control-Allow-Headers",
      "Authorization, Content-Type, Accept, MCP-Protocol-Version, Mcp-Protocol-Version, mcp-protocol-version, Mcp-Session-Id, mcp-session-id, Last-Event-ID",
    );
    res.setHeader("Access-Control-Expose-Headers", "WWW-Authenticate, MCP-Protocol-Version, Mcp-Session-Id");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "same-origin");
    if (req.method === "OPTIONS") {
      res.status(204).end();
      return;
    }
    next();
  });
  app.use(express.static(join(process.cwd(), "public"), { maxAge: "1h" }));

  const userOf = (req: Request): PublicUser | null => {
    const signed = readCookie(req, SESSION);
    const id = signed ? unsignValue(signed, config.sessionSecret) : null;
    if (!id) return null;
    return repo.getSession(id)?.user ?? null;
  };

  const txFrom = (presented: string): string => {
    if (!presented) return "";
    return unsignValue(presented, config.sessionSecret) || presented;
  };

  const html = (res: Response, body: string, status = 200) => {
    res.status(status).type("html").send(body);
  };

  app.get("/healthz", (_req, res) => {
    res.json({ ok: true, agency: brand.name, listings: repo.listingCount() });
  });

  app.get("/.well-known/oauth-protected-resource", (req, res) => {
    res.set("Cache-Control", "public, max-age=300");
    res.json(protectedResourceMetadata(originOf(req)));
  });
  app.get("/.well-known/oauth-protected-resource/mcp", (req, res) => {
    res.set("Cache-Control", "public, max-age=300");
    res.json(protectedResourceMetadata(originOf(req)));
  });
  app.get(["/.well-known/oauth-authorization-server", "/.well-known/openid-configuration"], (req, res) => {
    res.set("Cache-Control", "public, max-age=300");
    res.json(authorizationServerMetadata(originOf(req)));
  });

  app.get("/oauth/jwks", (_req, res) => {
    res.json(keys.jwks);
  });

  app.post("/oauth/register", (req, res) => {
    const result = registerClient(repo, (req.body ?? {}) as Record<string, unknown>, config.sessionSecret);
    if (!result.ok) {
      res.status(result.status).json({ error: result.error, error_description: result.description });
      return;
    }
    res.status(201).json(result.body);
  });

  app.get("/oauth/authorize", async (req, res, next) => {
    try {
      const origin = originOf(req);
      const clientId = queryValue(req.query.client_id);
      const redirectUri = queryValue(req.query.redirect_uri);
      const client = clientId ? await resolveClient(repo, clientId) : null;
      if (!client || !redirectUri || !client.redirectUris.includes(redirectUri)) {
        html(
          res,
          messagePage({
            user: userOf(req),
            title: "Cannot connect",
            heading: "This sign-in link is not valid.",
            lede: "The assistant did not present a registered redirect address. Start again from ChatGPT or Claude.",
          }),
          400,
        );
        return;
      }
      const fail = (error: string, description: string) => {
        const url = new URL(redirectUri);
        url.searchParams.set("error", error);
        url.searchParams.set("error_description", description);
        const state = queryValue(req.query.state);
        if (state) url.searchParams.set("state", state);
        url.searchParams.set("iss", origin);
        res.redirect(302, url.toString());
      };
      if (queryValue(req.query.response_type) !== "code") return fail("unsupported_response_type", "Only the authorization code flow is supported.");
      const method = queryValue(req.query.code_challenge_method);
      const challenge = queryValue(req.query.code_challenge);
      if (method !== "S256" || !challenge) return fail("invalid_request", "PKCE S256 is required.");
      const resource = acceptableResource(origin, queryValue(req.query.resource) || undefined);
      if (!resource) return fail("invalid_target", "The resource parameter does not match this MCP server.");
      const tx = {
        id: newTxId(),
        clientId: client.clientId,
        clientName: cleanName(client.clientName),
        redirectUri,
        codeChallenge: challenge,
        resource,
        scope: normalizeScopes(queryValue(req.query.scope)).join(" "),
        state: queryValue(req.query.state) || null,
        nonce: queryValue(req.query.nonce) || null,
        expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
      };
      repo.saveOauthTx(tx);
      setCookie(res, TX, signValue(tx.id, config.sessionSecret), 15 * 60, secureOrigin(origin));
      const user = userOf(req);
      res.redirect(302, user ? "/oauth/continue" : "/login?next=/oauth/continue");
    } catch (error) {
      next(error);
    }
  });

  app.get("/oauth/continue", (req, res) => {
    const user = userOf(req);
    const tx = repo.getOauthTx(txFrom(readCookie(req, TX) || ""));
    if (!tx) {
      html(
        res,
        messagePage({
          user,
          title: "Sign-in expired",
          heading: "This sign-in expired.",
          lede: "Go back to ChatGPT or Claude and connect again.",
        }),
        400,
      );
      return;
    }
    if (!user) {
      res.redirect(302, "/login?next=/oauth/continue");
      return;
    }
    html(
      res,
      consentPage({
        user,
        clientName: tx.clientName,
        scopes: tx.scope.split(" ").filter(Boolean),
        tx: tx.id,
      }),
    );
  });

  app.post("/oauth/decision", (req, res) => {
    const origin = originOf(req);
    const body = formBody(req);
    const tx = repo.getOauthTx(txFrom(body.tx || readCookie(req, TX) || ""));
    const user = userOf(req);
    if (!tx || !user) {
      html(
        res,
        messagePage({
          user,
          title: "Sign-in expired",
          heading: "This sign-in expired.",
          lede: "Go back to ChatGPT or Claude and connect again.",
        }),
        400,
      );
      return;
    }
    const url = new URL(tx.redirectUri);
    if (tx.state) url.searchParams.set("state", tx.state);
    url.searchParams.set("iss", origin);
    repo.deleteOauthTx(tx.id);
    clearCookie(res, TX, secureOrigin(origin));
    if (body.decision !== "approve") {
      url.searchParams.set("error", "access_denied");
      url.searchParams.set("error_description", "The buyer did not allow access.");
      res.redirect(302, url.toString());
      return;
    }
    const code = newAuthCode();
    repo.saveAuthCode(code, {
      clientId: tx.clientId,
      clientName: tx.clientName,
      userId: user.id,
      redirectUri: tx.redirectUri,
      codeChallenge: tx.codeChallenge,
      resource: tx.resource,
      scope: tx.scope,
      nonce: tx.nonce,
      expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
    });
    url.searchParams.set("code", code);
    res.redirect(302, url.toString());
  });

  app.post("/oauth/token", async (req, res, next) => {
    try {
      const origin = originOf(req);
      const body = formBody(req);
      const presented = presentedClient(req, body);
      const client = presented.clientId ? await resolveClient(repo, presented.clientId) : null;
      if (!client || !clientSecretOk(client, presented.secret, config.sessionSecret)) {
        res.status(401).json({ error: "invalid_client", error_description: "Unknown client or secret." });
        return;
      }
      if (body.grant_type === "authorization_code") {
        const code = repo.consumeAuthCode(body.code || "");
        if (!code || code.clientId !== client.clientId || code.redirectUri !== (body.redirect_uri || "")) {
          res.status(400).json({ error: "invalid_grant", error_description: "Authorization code is invalid or was already used." });
          return;
        }
        if (!verifyPkce(body.code_verifier || "", code.codeChallenge)) {
          res.status(400).json({ error: "invalid_grant", error_description: "PKCE verification failed." });
          return;
        }
        if (body.resource && !resourcesMatch(body.resource, code.resource)) {
          res.status(400).json({ error: "invalid_target", error_description: "Resource does not match the authorization request." });
          return;
        }
        const user = repo.findUserById(code.userId);
        if (!user) {
          res.status(400).json({ error: "invalid_grant", error_description: "Buyer no longer exists." });
          return;
        }
        res.json(issueTokens(repo, keys, origin, { client, user, resource: code.resource, scope: code.scope, nonce: code.nonce }));
        return;
      }
      if (body.grant_type === "refresh_token") {
        const current = repo.rotateRefresh(body.refresh_token || "");
        if (!current || current.clientId !== client.clientId) {
          res.status(400).json({ error: "invalid_grant", error_description: "Refresh token is invalid." });
          return;
        }
        res.json(
          issueTokens(repo, keys, origin, {
            client,
            user: current.user,
            resource: current.resource,
            scope: current.scope,
            nonce: null,
          }),
        );
        return;
      }
      res.status(400).json({ error: "unsupported_grant_type", error_description: "Use authorization_code or refresh_token." });
    } catch (error) {
      next(error);
    }
  });

  app.post("/oauth/revoke", (req, res) => {
    const body = formBody(req);
    if (body.token) repo.revokePresented(body.token);
    res.status(200).json({});
  });

  app.get("/oauth/userinfo", (req, res) => {
    const access = accessFrom(req, repo);
    if (!access) {
      res.status(401).json({ error: "invalid_token" });
      return;
    }
    res.json(userInfo(access.user));
  });

  app.get("/oauth/done", (req, res) => {
    html(res, donePage({ user: userOf(req) }));
  });

  app.get("/", (req, res) => {
    const filters = readFilters(req);
    const listingFilters = toListingFilters(filters);
    const user = userOf(req);
    const found = repo.searchListings(listingFilters, 60);
    if (user?.role === "buyer" && hasAnyFilter(filters)) {
      repo.logActivity({
        userId: user.id,
        source: "website",
        clientName: null,
        tool: "search_properties",
        summary: `On the website: ${found.total} match${found.total === 1 ? "" : "es"} for the current filters.`,
        filters: listingFilters,
        propertyIds: found.listings.slice(0, 8).map((listing) => listing.id),
      });
    }
    html(
      res,
      listingsPage({
        user,
        filters,
        listings: found.listings,
        total: found.total,
        stock: repo.listingCount(),
      }),
    );
  });

  app.get("/properties/:id", (req, res) => {
    const listing = repo.getListing(queryValue(req.params.id));
    const user = userOf(req);
    if (!listing) {
      html(res, messagePage({ user, title: "Not found", heading: "That home is not in the catalogue.", lede: "It may have been a mistyped link." }), 404);
      return;
    }
    if (user?.role === "buyer") {
      repo.logActivity({
        userId: user.id,
        source: "website",
        clientName: null,
        tool: "view_property",
        summary: `Opened ${listing.title} in ${listing.area} on the website.`,
        propertyIds: [listing.id],
      });
    }
    const similar = repo
      .searchListings({ area: listing.area }, 8)
      .listings.filter((item) => item.id !== listing.id)
      .slice(0, 3);
    html(
      res,
      propertyPage({
        user,
        listing,
        similar,
        requested: queryValue(req.query.requested) === "1",
        error: "",
      }),
    );
  });

  app.post("/properties/:id/viewing", (req, res) => {
    const listing = repo.getListing(queryValue(req.params.id));
    const user = userOf(req);
    if (!listing) {
      html(res, messagePage({ user, title: "Not found", heading: "That home is not in the catalogue.", lede: "" }), 404);
      return;
    }
    if (!user) {
      res.redirect(303, `/login?next=/properties/${listing.id}`);
      return;
    }
    const body = formBody(req);
    const preferredDate = (body.preferred_date || "").slice(0, 40);
    const preferredTime = (body.preferred_time || "").slice(0, 40);
    if (!preferredDate || !preferredTime) {
      const similar = repo.searchListings({ area: listing.area }, 8).listings.filter((item) => item.id !== listing.id).slice(0, 3);
      html(
        res,
        propertyPage({
          user,
          listing,
          similar,
          requested: false,
          error: "Choose a date and a time for the viewing.",
        }),
        400,
      );
      return;
    }
    const created = repo.createViewing({
      userId: user.id,
      propertyId: listing.id,
      preferredDate,
      preferredTime,
      note: (body.note || "").slice(0, 500),
      source: "website",
      clientName: null,
    });
    if (!created) {
      html(res, messagePage({ user, title: "Unavailable", heading: "That home is not available.", lede: "" }), 404);
      return;
    }
    res.redirect(303, `/properties/${listing.id}?requested=1`);
  });

  app.get("/connect", (req, res) => {
    html(res, connectPage({ user: userOf(req), origin: originOf(req) }));
  });

  app.get("/login", (req, res) => {
    const next = safeNext(queryValue(req.query.next)) || "/account";
    html(res, loginPage({ user: userOf(req), error: "", next }));
  });

  app.post("/login", (req, res) => {
    const body = formBody(req);
    const next = safeNext(body.next) || "/account";
    const email = body.email.trim().toLowerCase();
    const user = repo.findUserByEmail(email);
    if (!user || !verifyPassword(body.password || "", user.passwordHash)) {
      html(res, loginPage({ user: userOf(req), error: "Email or password does not match.", next }), 401);
      return;
    }
    const session = repo.createSession(user.id);
    setCookie(res, SESSION, signValue(session.id, config.sessionSecret), 30 * 24 * 3600, secureOrigin(originOf(req)));
    res.redirect(303, next);
  });

  app.get("/register", (req, res) => {
    const next = safeNext(queryValue(req.query.next)) || "/account";
    html(res, registerPage({ user: userOf(req), error: "", next }));
  });

  app.post("/register", (req, res) => {
    const body = formBody(req);
    const next = safeNext(body.next) || "/account";
    const email = body.email.trim().toLowerCase();
    const name = body.name.trim().slice(0, 80);
    const render = (error: string) => html(res, registerPage({ user: userOf(req), error, next }), 400);
    if (!name) return render("Enter your name.");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return render("Enter a valid email address.");
    if ((body.password || "").length < 8) return render("Use at least 8 characters.");
    const created = repo.createUser({ email, name, password: body.password });
    if ("error" in created) return render("An account with that email already exists. Sign in instead.");
    const session = repo.createSession(created.id);
    setCookie(res, SESSION, signValue(session.id, config.sessionSecret), 30 * 24 * 3600, secureOrigin(originOf(req)));
    res.redirect(303, next);
  });

  app.post("/logout", (req, res) => {
    const signed = readCookie(req, SESSION);
    const id = signed ? unsignValue(signed, config.sessionSecret) : null;
    if (id) repo.deleteSession(id);
    clearCookie(res, SESSION, secureOrigin(originOf(req)));
    res.redirect(303, "/");
  });

  app.get("/account", (req, res) => {
    const user = userOf(req);
    if (!user) {
      res.redirect(302, "/login?next=/account");
      return;
    }
    html(res, accountPage({ user, viewings: repo.viewingsForUser(user.id) }));
  });

  app.get("/admin", (req, res) => {
    const user = userOf(req);
    if (!user) {
      res.redirect(302, "/login?next=/admin");
      return;
    }
    if (user.role !== "admin") {
      html(
        res,
        messagePage({
          user,
          title: "Agency only",
          heading: "The dashboard is for the agency.",
          lede: "Sign in with the agency admin account to see buyers, searches, and viewing requests.",
        }),
        403,
      );
      return;
    }
    html(res, dashboardPage({ user, dashboard: repo.dashboard() }));
  });

  app.all("/mcp", async (req, res, next) => {
    try {
      const origin = originOf(req);
      const token = bearerToken(req.headers.authorization);
      const access = token ? repo.findAccessToken(token) : null;
      const allowed = access ? acceptableResource(origin, access.resource) : null;
      if (!token || !access || !allowed || !resourcesMatch(access.resource, allowed)) {
        res.set(
          "WWW-Authenticate",
          `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource", scope="listings:read viewings:request"`,
        );
        res.status(401).json({
          error: "invalid_token",
          error_description: `Sign in to search ${brand.name} listings.`,
        });
        return;
      }
      const mcp = createMcpServer(repo);
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      });
      await mcp.connect(transport);
      const authed = req as AuthedRequest;
      authed.auth = {
        token,
        clientId: access.clientId,
        scopes: access.scope.split(" ").filter(Boolean),
        expiresAt: Math.floor(new Date(access.expiresAt).getTime() / 1000),
        resource: new URL(mcpResourceUrl(origin, access.resource)),
        extra: { userId: access.user.id, clientName: access.clientName, origin },
      };
      await transport.handleRequest(authed, res, req.body);
      res.on("close", () => {
        void transport.close();
        void mcp.close();
      });
    } catch (error) {
      next(error);
    }
  });

  app.use((req, res) => {
    html(
      res,
      messagePage({
        user: userOf(req),
        title: "Not found",
        heading: "That page is not here.",
        lede: "Try the listings, or the guide for ChatGPT and Claude.",
      }),
      404,
    );
  });

  app.use((error: unknown, req: Request, res: Response, _next: NextFunction) => {
    console.error(error);
    if (res.headersSent) return;
    html(
      res,
      messagePage({
        user: null,
        title: "Error",
        heading: "Something went wrong.",
        lede: "The request did not finish. Try it again.",
      }),
      500,
    );
  });

  return app;
}

function presentedClient(req: Request, body: Record<string, string>): { clientId: string; secret?: string } {
  const header = req.headers.authorization;
  if (header?.toLowerCase().startsWith("basic ")) {
    const decoded = Buffer.from(header.slice(6).trim(), "base64").toString("utf8");
    const index = decoded.indexOf(":");
    if (index >= 0) {
      return {
        clientId: decodeURIComponent(decoded.slice(0, index)),
        secret: decodeURIComponent(decoded.slice(index + 1)),
      };
    }
  }
  return { clientId: body.client_id || "", secret: body.client_secret };
}

function accessFrom(req: Request, repo: Repository) {
  const token = bearerToken(req.headers.authorization);
  return token ? repo.findAccessToken(token) : null;
}

function mcpResourceUrl(origin: string, stored: string): string {
  try {
    const url = new URL(stored);
    if (url.origin === new URL(origin).origin) return url.toString();
  } catch {
    /* fall through */
  }
  return `${origin}/mcp`;
}

function readFilters(req: Request): WebsiteFilters {
  return {
    q: queryValue(req.query.q).slice(0, 120),
    area: queryValue(req.query.area),
    type: queryValue(req.query.type),
    listing: queryValue(req.query.listing),
    min: queryValue(req.query.min),
    max: queryValue(req.query.max),
    beds: queryValue(req.query.beds),
    tenure: queryValue(req.query.tenure),
  };
}

function numberOrUndefined(value: string): number | undefined {
  if (!value.trim()) return undefined;
  const parsed = Number(value.replace(/[, ]/g, ""));
  return Number.isFinite(parsed) ? parsed : undefined;
}

function toListingFilters(filters: WebsiteFilters): ListingFilters {
  const area = AREAS.find((item) => item === filters.area);
  const propertyType = PROPERTY_TYPES.find((item) => item === filters.type);
  const listingType = (["sale", "rent"] as const).find((item) => item === filters.listing) as ListingType | undefined;
  const tenure = TENURES.find((item) => item === filters.tenure) as Tenure | undefined;
  return {
    area,
    propertyType: propertyType as PropertyType | undefined,
    listingType,
    minPrice: numberOrUndefined(filters.min),
    maxPrice: numberOrUndefined(filters.max),
    minBedrooms: numberOrUndefined(filters.beds),
    tenure,
    query: filters.q || undefined,
  };
}

function hasAnyFilter(filters: WebsiteFilters): boolean {
  return Object.values(filters).some((value) => value.trim() !== "");
}
