/**
 * Signs in through the real OAuth flow and calls the MCP tools.
 * Start the server first: npm start
 * Then: npm run demo-client
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { OAuthClientInformationMixed, OAuthClientMetadata, OAuthTokens } from "@modelcontextprotocol/sdk/shared/auth.js";
import type { OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import { demoAdmin, demoBuyer } from "../src/demo-accounts.js";

const buyerPassword = process.env.DEMO_BUYER_PASSWORD?.trim() ?? "";
const adminPassword = process.env.ADMIN_PASSWORD?.trim() ?? "";
if (buyerPassword.length < 8 || adminPassword.length < 8) {
  console.error("Set ADMIN_PASSWORD and DEMO_BUYER_PASSWORD (at least 8 characters) before npm run demo-client.");
  process.exit(1);
}

const base = (process.env.BASE_URL || "http://127.0.0.1:8787").replace(/\/$/, "");
const mcpUrl = new URL(`${base}/mcp`);
const redirectUrl = `${base}/oauth/done`;

class Jar {
  private readonly cookies = new Map<string, string>();

  store(response: Response): void {
    for (const cookie of response.headers.getSetCookie()) {
      const [pair] = cookie.split(";");
      const eq = pair.indexOf("=");
      if (eq < 0) continue;
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      if (!value) this.cookies.delete(name);
      else this.cookies.set(name, decodeURIComponent(value));
    }
  }

  header(): string {
    return [...this.cookies].map(([name, value]) => `${name}=${encodeURIComponent(value)}`).join("; ");
  }

  get(name: string): string | undefined {
    return this.cookies.get(name);
  }

  async fetch(url: string | URL, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    const cookie = this.header();
    if (cookie) headers.set("cookie", cookie);
    const response = await fetch(url, { ...init, headers, redirect: "manual" });
    this.store(response);
    return response;
  }
}

class DemoAuthProvider implements OAuthClientProvider {
  private clientInfo?: OAuthClientInformationMixed;
  private savedTokens?: OAuthTokens;
  private verifier = "";
  code = "";
  returnedState = "";

  constructor(private readonly expectedState: string) {}

  get redirectUrl(): string {
    return redirectUrl;
  }

  get clientMetadata(): OAuthClientMetadata {
    return {
      client_name: "Demo MCP client",
      redirect_uris: [redirectUrl],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    };
  }

  state(): string {
    return this.expectedState;
  }

  clientInformation(): OAuthClientInformationMixed | undefined {
    return this.clientInfo;
  }

  saveClientInformation(info: OAuthClientInformationMixed): void {
    this.clientInfo = info;
  }

  tokens(): OAuthTokens | undefined {
    return this.savedTokens;
  }

  saveTokens(tokens: OAuthTokens): void {
    this.savedTokens = tokens;
  }

  saveCodeVerifier(codeVerifier: string): void {
    this.verifier = codeVerifier;
  }

  codeVerifier(): string {
    return this.verifier;
  }

  async redirectToAuthorization(authorizationUrl: URL): Promise<void> {
    const jar = new Jar();
    let url = authorizationUrl;
    for (let hop = 0; hop < 10; hop += 1) {
      const response = await jar.fetch(url);
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");
        if (!location) throw new Error(`Redirect from ${url} had no location`);
        const next = new URL(location, url);
        if (next.pathname === "/oauth/done") {
          this.capture(next);
          return;
        }
        url = next;
        continue;
      }
      if (response.status !== 200) {
        throw new Error(`Unexpected ${response.status} at ${url}`);
      }
      await response.body?.cancel();
      if (url.pathname === "/login") {
        const next = url.searchParams.get("next") || "/oauth/continue";
        const posted = await jar.fetch(new URL("/login", url.origin), {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            email: demoBuyer.email,
            password: buyerPassword,
            next,
          }),
        });
        const location = posted.headers.get("location");
        if (!location) throw new Error(`Login failed with ${posted.status}`);
        url = new URL(location, url);
        continue;
      }
      if (url.pathname === "/oauth/continue") {
        const posted = await jar.fetch(new URL("/oauth/decision", url.origin), {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ tx: jar.get("oauth_tx") || "", decision: "approve" }),
        });
        const location = posted.headers.get("location");
        if (!location) throw new Error(`Consent failed with ${posted.status}`);
        const next = new URL(location, url);
        if (next.pathname === "/oauth/done") {
          this.capture(next);
          return;
        }
        url = next;
        continue;
      }
      throw new Error(`Stopped on ${url.pathname}`);
    }
    throw new Error("Too many redirects during sign-in");
  }

  private capture(url: URL): void {
    const code = url.searchParams.get("code");
    const state = url.searchParams.get("state");
    const iss = url.searchParams.get("iss");
    if (!code) throw new Error(`Sign-in finished without a code: ${url}`);
    if (state !== this.expectedState) throw new Error(`State mismatch: ${state}`);
    if (!iss) throw new Error("Authorization response did not include iss");
    this.code = code;
    this.returnedState = state;
  }
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function main(): Promise<void> {
  const anonymous = await fetch(mcpUrl, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
  });
  const challenge = anonymous.headers.get("www-authenticate") || "";
  assert(anonymous.status === 401, `Expected 401 before sign-in, got ${anonymous.status}`);
  assert(challenge.includes("resource_metadata="), "401 did not advertise protected-resource metadata");
  await anonymous.body?.cancel();

  const metadata = await fetch(`${base}/.well-known/oauth-authorization-server`).then((response) => response.json());
  assert(
    Array.isArray(metadata.code_challenge_methods_supported) && metadata.code_challenge_methods_supported.includes("S256"),
    "Authorization server does not advertise S256",
  );
  assert(typeof metadata.registration_endpoint === "string", "Missing dynamic client registration");

  const provider = new DemoAuthProvider("penang-demo-state");
  const first = new StreamableHTTPClientTransport(mcpUrl, { authProvider: provider });
  const probing = new Client({ name: "demo-realty-probe", version: "1.0.0" });
  let redirected = false;
  try {
    await probing.connect(first);
  } catch (error) {
    redirected = error instanceof UnauthorizedError;
    if (!redirected) throw error;
  }
  assert(redirected, "The client connected without a sign-in challenge");
  assert(provider.code, "Sign-in did not produce an authorization code");
  await first.finishAuth(provider.code);

  const transport = new StreamableHTTPClientTransport(mcpUrl, { authProvider: provider });
  const client = new Client({ name: "demo-realty-client", version: "1.0.0" });
  await client.connect(transport);

  const listed = await client.listTools();
  const names = listed.tools.map((tool) => tool.name).sort();
  assert(
    names.join(",") === "compare_properties,get_profile,get_property,request_viewing,search_properties",
    `Unexpected tools: ${names.join(", ")}`,
  );

  const search = await client.callTool({
    name: "search_properties",
    arguments: {
      area: "Bayan Lepas",
      property_type: "condo",
      listing_type: "sale",
      max_price: 700000,
      min_bedrooms: 3,
    },
  });
  const searchText = toolText(search);
  const searchJson = JSON.parse(searchText) as { total: number; listings: Array<{ id: string; price_rm: number; title: string }> };
  assert(searchJson.total >= 2, `Expected at least two Bayan Lepas condos, got ${searchJson.total}`);
  const firstId = searchJson.listings[0]?.id;
  const secondId = searchJson.listings[1]?.id;
  assert(firstId && secondId, "Search did not return two ids");
  const priceBefore = searchJson.listings[0].price_rm;

  const detail = await client.callTool({ name: "get_property", arguments: { id: firstId } });
  const detailJson = JSON.parse(toolText(detail)) as { listing: { id: string; price_rm: number; title: string } };
  assert(detailJson.listing.id === firstId, "get_property returned a different home");
  assert(detailJson.listing.price_rm === priceBefore, "Listing price changed, which this server must not do");

  const compared = await client.callTool({
    name: "compare_properties",
    arguments: { ids: [firstId, secondId] },
  });
  const comparedJson = JSON.parse(toolText(compared)) as { listings: Array<{ id: string }> };
  assert(comparedJson.listings.length === 2, "compare_properties did not return both homes");

  const viewing = await client.callTool({
    name: "request_viewing",
    arguments: {
      property_id: firstId,
      preferred_date: "2026-12-19",
      preferred_time: "11:00",
      note: "Booked by the demo MCP client for a Saturday morning walk-through.",
    },
  });
  const viewingJson = JSON.parse(toolText(viewing)) as { status: string; request_id: string; property_title: string };
  assert(viewingJson.status === "requested" && viewingJson.request_id, "Viewing request was not saved");

  await client.close();

  const adminJar = new Jar();
  const adminLogin = await adminJar.fetch(`${base}/login`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ email: demoAdmin.email, password: adminPassword, next: "/admin" }),
  });
  assert(adminLogin.status === 303, `Admin login returned ${adminLogin.status}`);
  const dashboard = await adminJar.fetch(`${base}/admin`);
  const dashboardHtml = await dashboard.text();
  assert(dashboard.status === 200, `Dashboard returned ${dashboard.status}`);
  assert(dashboardHtml.includes(demoBuyer.name), "Dashboard does not show the signed-in buyer");
  assert(dashboardHtml.includes("Demo MCP client"), "Dashboard does not show the MCP client name");
  assert(dashboardHtml.includes("Saturday morning walk-through"), "Dashboard does not show the viewing note");
  assert(dashboardHtml.includes(detailJson.listing.title), "Dashboard does not show the opened home");

  console.log("PASS");
  console.log(`  Signed in as ${demoBuyer.name} through OAuth`);
  console.log(`  search_properties -> ${searchJson.total} Bayan Lepas condos under RM 700,000`);
  console.log(`  get_property -> ${detailJson.listing.title} (${detailJson.listing.id}), price unchanged at RM ${priceBefore.toLocaleString("en-MY")}`);
  console.log(`  compare_properties -> ${firstId} and ${secondId}`);
  console.log(`  request_viewing -> ${viewingJson.request_id}`);
  console.log(`  Dashboard at ${base}/admin shows ${demoBuyer.name}`);
}

function toolText(result: unknown): string {
  const content = (result as { content?: Array<{ type?: string; text?: string }> }).content;
  const block = content?.find((item) => item.type === "text" && item.text);
  if (!block?.text) throw new Error(`Tool returned no text: ${JSON.stringify(result)}`);
  return block.text;
}

main().catch((error: unknown) => {
  console.error("FAIL");
  console.error(error instanceof Error ? error.stack : error);
  process.exit(1);
});
