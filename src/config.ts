export type AppConfig = {
  port: number;
  databasePath: string;
  /** Public origin with no trailing slash. Empty when running locally without one. */
  publicBaseUrl: string;
  adminPassword: string;
  demoBuyerPassword: string;
  /** Signs session and OAuth cookies, and keys stored OAuth token hashes. */
  sessionSecret: string;
};

export function loadConfig(): AppConfig {
  const port = Number(process.env.PORT || 8787);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    fail("PORT must be a TCP port from 1 to 65535.");
  }
  const adminPassword = required("ADMIN_PASSWORD", 8);
  const demoBuyerPassword = required("DEMO_BUYER_PASSWORD", 8);
  const sessionSecret = required("SESSION_SECRET", 16);
  const publicBaseUrl = (process.env.PUBLIC_BASE_URL || "").trim().replace(/\/$/, "");
  const hosted = process.env.RENDER === "true" || process.env.NODE_ENV === "production";
  if (hosted && !publicBaseUrl) {
    fail("PUBLIC_BASE_URL must be the public origin, with no trailing slash.");
  }
  if (publicBaseUrl) {
    let url: URL;
    try {
      url = new URL(publicBaseUrl);
    } catch {
      fail("PUBLIC_BASE_URL must be an absolute URL.");
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      fail("PUBLIC_BASE_URL must use http or https.");
    }
    if (url.username || url.password || url.search || url.hash || (url.pathname !== "/" && url.pathname !== "")) {
      fail("PUBLIC_BASE_URL must be an origin only, with no path, query, or userinfo.");
    }
  }
  return {
    port,
    databasePath: process.env.DATABASE_PATH || "data/realty.sqlite",
    publicBaseUrl,
    adminPassword,
    demoBuyerPassword,
    sessionSecret,
  };
}

function required(name: string, min: number): string {
  const value = process.env[name]?.trim() ?? "";
  if (value.length < min) {
    fail(`${name} must be set to at least ${min} characters.`);
  }
  return value;
}

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}
