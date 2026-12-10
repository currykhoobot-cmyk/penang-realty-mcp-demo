import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync, type SQLInputValue, type SQLOutputValue } from "node:sqlite";
import { catalogue } from "./catalogue.js";
import { demoAdmin, demoBuyer, sampleBuyers } from "./demo-accounts.js";
import type {
  ActivityInput,
  ActivityRow,
  BuyerRow,
  Dashboard,
  Listing,
  ListingFilters,
  PublicUser,
  SearchResult,
  User,
  ViewingInput,
  ViewingRow,
} from "./domain.js";
import { describeSearch } from "./format.js";

export type SessionRecord = { id: string; user: PublicUser; expiresAt: string };

export type OauthClientRecord = {
  clientId: string;
  clientSecretHash: string | null;
  clientName: string;
  redirectUris: string[];
  authMethod: string;
};

export type OauthTx = {
  id: string;
  clientId: string;
  clientName: string;
  redirectUri: string;
  codeChallenge: string;
  resource: string;
  scope: string;
  state: string | null;
  nonce: string | null;
  expiresAt: string;
};

export type AuthCode = {
  clientId: string;
  clientName: string;
  userId: string;
  redirectUri: string;
  codeChallenge: string;
  resource: string;
  scope: string;
  nonce: string | null;
  expiresAt: string;
};

export type AccessTokenRecord = {
  clientId: string;
  clientName: string;
  user: PublicUser;
  resource: string;
  scope: string;
  expiresAt: string;
};

type TokenRow = AccessTokenRecord & { refreshHash: string | null; refreshExpiresAt: string | null };

/**
 * Data access for the demo. SQLite is the only implementation.
 * A later Supabase client can implement this same surface: listings, accounts,
 * OAuth state, and lead events. Routes and MCP tools should not write SQL.
 */
export interface Repository {
  searchListings(filters: ListingFilters, limit: number): SearchResult;
  getListing(id: string): Listing | null;
  getListingsByIds(ids: string[]): Listing[];
  listingCount(): number;
  findUserByEmail(email: string): User | null;
  findUserById(id: string): User | null;
  createUser(input: { email: string; name: string; password: string }): User | { error: "exists" };
  createSession(userId: string): SessionRecord;
  getSession(id: string): SessionRecord | null;
  deleteSession(id: string): void;
  saveOauthClient(client: OauthClientRecord): void;
  findOauthClient(clientId: string): OauthClientRecord | null;
  saveOauthTx(tx: OauthTx): void;
  getOauthTx(id: string): OauthTx | null;
  deleteOauthTx(id: string): void;
  saveAuthCode(rawCode: string, code: AuthCode): void;
  consumeAuthCode(rawCode: string): AuthCode | null;
  saveToken(input: {
    accessToken: string;
    refreshToken: string | null;
    clientId: string;
    clientName: string;
    userId: string;
    resource: string;
    scope: string;
    expiresAt: string;
    refreshExpiresAt: string | null;
  }): void;
  findAccessToken(rawToken: string): AccessTokenRecord | null;
  rotateRefresh(rawRefresh: string): TokenRow | null;
  revokeRefresh(rawRefresh: string): void;
  revokePresented(rawToken: string): void;
  logActivity(input: ActivityInput): void;
  createViewing(input: ViewingInput): { id: string; title: string } | null;
  viewingsForUser(userId: string): ViewingRow[];
  dashboard(): Dashboard;
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("base64url");
  const hash = scryptSync(password, salt, 32).toString("base64url");
  return `scrypt$${salt}$${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [algo, salt, hash] = stored.split("$");
  if (algo !== "scrypt" || !salt || !hash) return false;
  const next = scryptSync(password, salt, 32);
  const prev = Buffer.from(hash, "base64url");
  if (next.length !== prev.length) return false;
  return timingSafeEqual(next, prev);
}

/** HMAC of an OAuth token, code, or client secret. The raw value is never stored. */
export function keyedDigest(secret: string, value: string): string {
  return createHmac("sha256", secret).update(value).digest("base64url");
}

export function newId(prefix: string): string {
  return `${prefix}_${randomBytes(9).toString("base64url")}`;
}

function asString(value: SQLOutputValue | undefined): string {
  return value == null ? "" : String(value);
}

function asNumber(value: SQLOutputValue | undefined): number {
  return Number(value ?? 0);
}

function mapListing(row: Record<string, SQLOutputValue>): Listing {
  return {
    id: asString(row.id),
    title: asString(row.title),
    area: asString(row.area) as Listing["area"],
    addressArea: asString(row.address_area),
    propertyType: asString(row.property_type) as Listing["propertyType"],
    listingType: asString(row.listing_type) as Listing["listingType"],
    price: asNumber(row.price),
    bedrooms: asNumber(row.bedrooms),
    bathrooms: asNumber(row.bathrooms),
    builtUpSqft: asNumber(row.built_up_sqft),
    tenure: asString(row.tenure) as Listing["tenure"],
    furnishing: asString(row.furnishing) as Listing["furnishing"],
    description: asString(row.description),
    photos: JSON.parse(asString(row.photos)) as string[],
    agentName: asString(row.agent_name),
    agentPhone: asString(row.agent_phone),
    agentEmail: asString(row.agent_email),
    status: "available",
  };
}

function mapUser(row: Record<string, SQLOutputValue>): User {
  return {
    id: asString(row.id),
    email: asString(row.email),
    name: asString(row.name),
    passwordHash: asString(row.password_hash),
    role: asString(row.role) as User["role"],
    createdAt: asString(row.created_at),
  };
}

function publicUser(user: User): PublicUser {
  return { id: user.id, email: user.email, name: user.name, role: user.role };
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

function daysAgo(days: number, hours = 0): string {
  return new Date(Date.now() - (days * 24 + hours) * 3600 * 1000).toISOString();
}

function nextWeekday(weekday: number): string {
  for (let offset = 1; offset <= 7; offset += 1) {
    const date = new Date(Date.now() + offset * 86400000);
    const label = new Intl.DateTimeFormat("en-US", {
      timeZone: "Asia/Kuala_Lumpur",
      weekday: "short",
    }).format(date);
    const map: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
    if (map[label] === weekday) {
      return new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Kuala_Lumpur",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(date);
    }
  }
  return new Date().toISOString().slice(0, 10);
}

export function openRepository(
  databasePath: string,
  secrets: { adminPassword: string; buyerPassword: string; sessionSecret: string },
): Repository {
  mkdirSync(dirname(databasePath), { recursive: true });
  const db = new DatabaseSync(databasePath);
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec("PRAGMA busy_timeout = 3000");
  migrate(db);
  seed(db, secrets);
  return new SqliteRepository(db, secrets.sessionSecret);
}

function migrate(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('buyer', 'admin')),
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id),
      expires_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS oauth_clients (
      client_id TEXT PRIMARY KEY,
      client_secret_hash TEXT,
      client_name TEXT NOT NULL,
      redirect_uris TEXT NOT NULL,
      token_endpoint_auth_method TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS oauth_transactions (
      id TEXT PRIMARY KEY,
      client_id TEXT NOT NULL,
      client_name TEXT NOT NULL,
      redirect_uri TEXT NOT NULL,
      code_challenge TEXT NOT NULL,
      resource TEXT NOT NULL,
      scope TEXT NOT NULL,
      state TEXT,
      nonce TEXT,
      expires_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS oauth_codes (
      code_hash TEXT PRIMARY KEY,
      client_id TEXT NOT NULL,
      client_name TEXT NOT NULL,
      user_id TEXT NOT NULL,
      redirect_uri TEXT NOT NULL,
      code_challenge TEXT NOT NULL,
      resource TEXT NOT NULL,
      scope TEXT NOT NULL,
      nonce TEXT,
      expires_at TEXT NOT NULL,
      used_at TEXT
    );
    CREATE TABLE IF NOT EXISTS oauth_tokens (
      access_hash TEXT PRIMARY KEY,
      refresh_hash TEXT UNIQUE,
      client_id TEXT NOT NULL,
      client_name TEXT NOT NULL,
      user_id TEXT NOT NULL,
      resource TEXT NOT NULL,
      scope TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      refresh_expires_at TEXT,
      revoked_at TEXT
    );
    CREATE TABLE IF NOT EXISTS listings (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      area TEXT NOT NULL,
      address_area TEXT NOT NULL,
      property_type TEXT NOT NULL,
      listing_type TEXT NOT NULL,
      price INTEGER NOT NULL,
      bedrooms INTEGER NOT NULL,
      bathrooms INTEGER NOT NULL,
      built_up_sqft INTEGER NOT NULL,
      tenure TEXT NOT NULL,
      furnishing TEXT NOT NULL,
      description TEXT NOT NULL,
      photos TEXT NOT NULL,
      agent_name TEXT NOT NULL,
      agent_phone TEXT NOT NULL,
      agent_email TEXT NOT NULL,
      status TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS activity (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id),
      source TEXT NOT NULL,
      client_name TEXT,
      tool TEXT NOT NULL,
      summary TEXT NOT NULL,
      filters_json TEXT,
      property_ids_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS viewing_requests (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id),
      property_id TEXT NOT NULL REFERENCES listings(id),
      preferred_date TEXT NOT NULL,
      preferred_time TEXT NOT NULL,
      note TEXT NOT NULL,
      source TEXT NOT NULL,
      client_name TEXT,
      created_at TEXT NOT NULL,
      status TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_activity_user ON activity(user_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_listings_area ON listings(area, listing_type, price);
  `);
}

function seed(db: DatabaseSync, secrets: { adminPassword: string; buyerPassword: string }): void {
  const listingCount = Number(db.prepare("SELECT COUNT(*) AS n FROM listings").get()?.n ?? 0);
  if (listingCount === 0) {
    const insert = db.prepare(`
      INSERT INTO listings (
        id, title, area, address_area, property_type, listing_type, price, bedrooms, bathrooms,
        built_up_sqft, tenure, furnishing, description, photos, agent_name, agent_phone, agent_email, status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'available')
    `);
    db.exec("BEGIN");
    try {
      for (const listing of catalogue) {
        insert.run(
          listing.id,
          listing.title,
          listing.area,
          listing.addressArea,
          listing.propertyType,
          listing.listingType,
          listing.price,
          listing.bedrooms,
          listing.bathrooms,
          listing.builtUpSqft,
          listing.tenure,
          listing.furnishing,
          listing.description,
          JSON.stringify(listing.photos),
          listing.agentName,
          listing.agentPhone,
          listing.agentEmail,
        );
      }
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  const insertUser = db.prepare(
    "INSERT OR IGNORE INTO users (id, email, name, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)",
  );
  insertUser.run(demoAdmin.id, demoAdmin.email, demoAdmin.name, hashPassword(secrets.adminPassword), "admin", daysAgo(40));
  insertUser.run(demoBuyer.id, demoBuyer.email, demoBuyer.name, hashPassword(secrets.buyerPassword), "buyer", daysAgo(2));
  for (const buyer of sampleBuyers) {
    insertUser.run(buyer.id, buyer.email, buyer.name, hashPassword(secrets.buyerPassword), "buyer", daysAgo(20));
  }

  const activityCount = Number(db.prepare("SELECT COUNT(*) AS n FROM activity").get()?.n ?? 0);
  if (activityCount > 0) return;

  const log = db.prepare(`
    INSERT INTO activity (id, user_id, source, client_name, tool, summary, filters_json, property_ids_json, created_at)
    VALUES (?, ?, 'mcp', 'Claude', ?, ?, ?, ?, ?)
  `);
  const view = db.prepare(`
    INSERT INTO viewing_requests (
      id, user_id, property_id, preferred_date, preferred_time, note, source, client_name, created_at, status
    ) VALUES (?, ?, ?, ?, ?, ?, 'mcp', 'Claude', ?, 'requested')
  `);

  const farahSearch: ListingFilters = {
    area: "Bayan Lepas",
    propertyType: "condo",
    listingType: "sale",
    maxPrice: 700000,
    minBedrooms: 3,
  };
  log.run(
    "act_farah_search",
    "usr_farah",
    "search_properties",
    describeSearch(farahSearch, 2, 2),
    JSON.stringify(farahSearch),
    JSON.stringify(["png-01", "png-02"]),
    daysAgo(0, 5),
  );
  log.run(
    "act_farah_open",
    "usr_farah",
    "get_property",
    "Opened Sample Residences C-12-08 in Bayan Lepas.",
    null,
    JSON.stringify(["png-01"]),
    daysAgo(0, 4),
  );
  const saturday = nextWeekday(6);
  view.run(
    "view_farah",
    "usr_farah",
    "png-01",
    saturday,
    "10:30",
    "Keen on the high floor. Saturday morning is best.",
    daysAgo(0, 4),
  );
  log.run(
    "act_farah_view",
    "usr_farah",
    "request_viewing",
    `Requested a viewing of Sample Residences C-12-08 on ${saturday} at 10:30.`,
    null,
    JSON.stringify(["png-01"]),
    daysAgo(0, 4),
  );

  const kevinSearch: ListingFilters = { area: "Bukit Mertajam", propertyType: "semi-D", listingType: "sale" };
  log.run(
    "act_kevin_search",
    "usr_kevin",
    "search_properties",
    describeSearch(kevinSearch, 1, 1),
    JSON.stringify(kevinSearch),
    JSON.stringify(["png-28"]),
    daysAgo(1, 3),
  );
  log.run(
    "act_kevin_open",
    "usr_kevin",
    "get_property",
    "Opened Mertajam Semi-D in Bukit Mertajam.",
    null,
    JSON.stringify(["png-28"]),
    daysAgo(1, 2),
  );
  const kevinTerrace: ListingFilters = { area: "Butterworth", propertyType: "terrace", listingType: "sale", maxPrice: 500000 };
  log.run(
    "act_kevin_terrace",
    "usr_kevin",
    "search_properties",
    describeSearch(kevinTerrace, 1, 1),
    JSON.stringify(kevinTerrace),
    JSON.stringify(["png-22"]),
    daysAgo(1, 1),
  );

  const priyaSearch: ListingFilters = { area: "Georgetown", propertyType: "shoplot", listingType: "rent" };
  log.run(
    "act_priya_search",
    "usr_priya",
    "search_properties",
    describeSearch(priyaSearch, 1, 1),
    JSON.stringify(priyaSearch),
    JSON.stringify(["png-20"]),
    daysAgo(2, 2),
  );
  log.run(
    "act_priya_open",
    "usr_priya",
    "get_property",
    "Opened Demo Street shoplot rental in Georgetown.",
    null,
    JSON.stringify(["png-20"]),
    daysAgo(2, 1),
  );
  const tuesday = nextWeekday(2);
  view.run(
    "view_priya",
    "usr_priya",
    "png-20",
    tuesday,
    "15:00",
    "Looking for a ground-floor unit for a small studio.",
    daysAgo(2, 1),
  );
  log.run(
    "act_priya_view",
    "usr_priya",
    "request_viewing",
    `Requested a viewing of Demo Street shoplot rental on ${tuesday} at 15:00.`,
    null,
    JSON.stringify(["png-20"]),
    daysAgo(2, 1),
  );
}

class SqliteRepository implements Repository {
  constructor(
    private readonly db: DatabaseSync,
    private readonly sessionSecret: string,
  ) {}

  private digest(value: string): string {
    return keyedDigest(this.sessionSecret, value);
  }

  searchListings(filters: ListingFilters, limit: number): SearchResult {
    const where = ["status = 'available'"];
    const params: SQLInputValue[] = [];
    if (filters.area) {
      where.push("area = ?");
      params.push(filters.area);
    }
    if (filters.propertyType) {
      where.push("property_type = ?");
      params.push(filters.propertyType);
    }
    if (filters.listingType) {
      where.push("listing_type = ?");
      params.push(filters.listingType);
    }
    if (filters.minPrice != null) {
      where.push("price >= ?");
      params.push(filters.minPrice);
    }
    if (filters.maxPrice != null) {
      where.push("price <= ?");
      params.push(filters.maxPrice);
    }
    if (filters.minBedrooms != null) {
      where.push("bedrooms >= ?");
      params.push(filters.minBedrooms);
    }
    if (filters.tenure) {
      where.push("tenure = ?");
      params.push(filters.tenure);
    }
    if (filters.query) {
      const terms = filters.query
        .toLowerCase()
        .split(/\s+/)
        .map((term) => term.trim())
        .filter((term) => term.length >= 2)
        .slice(0, 8);
      const blob =
        "lower(title || ' ' || area || ' ' || address_area || ' ' || description || ' ' || property_type || ' ' || furnishing || ' ' || tenure || ' ' || listing_type)";
      for (const term of terms) {
        where.push(`${blob} LIKE ? ESCAPE '\\'`);
        params.push(`%${escapeLike(term)}%`);
      }
    }
    const clause = where.join(" AND ");
    const total = asNumber(this.db.prepare(`SELECT COUNT(*) AS n FROM listings WHERE ${clause}`).get(...params)?.n);
    const cap = Math.max(1, Math.min(limit, 100));
    const rows = this.db
      .prepare(
        `SELECT * FROM listings WHERE ${clause} ORDER BY CASE listing_type WHEN 'sale' THEN 0 ELSE 1 END, price ASC LIMIT ?`,
      )
      .all(...params, cap);
    return { listings: rows.map(mapListing), total };
  }

  getListing(id: string): Listing | null {
    const row = this.db.prepare("SELECT * FROM listings WHERE id = ?").get(id);
    return row ? mapListing(row) : null;
  }

  getListingsByIds(ids: string[]): Listing[] {
    if (ids.length === 0) return [];
    const unique = [...new Set(ids)].slice(0, 8);
    const placeholders = unique.map(() => "?").join(", ");
    const rows = this.db.prepare(`SELECT * FROM listings WHERE id IN (${placeholders})`).all(...unique);
    const byId = new Map(rows.map((row) => [asString(row.id), mapListing(row)]));
    return ids.flatMap((id) => {
      const listing = byId.get(id);
      return listing ? [listing] : [];
    });
  }

  listingCount(): number {
    return asNumber(this.db.prepare("SELECT COUNT(*) AS n FROM listings").get()?.n);
  }

  findUserByEmail(email: string): User | null {
    const row = this.db.prepare("SELECT * FROM users WHERE email = ?").get(email);
    return row ? mapUser(row) : null;
  }

  findUserById(id: string): User | null {
    const row = this.db.prepare("SELECT * FROM users WHERE id = ?").get(id);
    return row ? mapUser(row) : null;
  }

  createUser(input: { email: string; name: string; password: string }): User | { error: "exists" } {
    if (this.findUserByEmail(input.email)) return { error: "exists" };
    const user: User = {
      id: newId("usr"),
      email: input.email,
      name: input.name,
      passwordHash: hashPassword(input.password),
      role: "buyer",
      createdAt: new Date().toISOString(),
    };
    this.db
      .prepare("INSERT INTO users (id, email, name, password_hash, role, created_at) VALUES (?, ?, ?, ?, 'buyer', ?)")
      .run(user.id, user.email, user.name, user.passwordHash, user.createdAt);
    return user;
  }

  createSession(userId: string): SessionRecord {
    const user = this.findUserById(userId);
    if (!user) throw new Error("Unknown user");
    const id = randomBytes(24).toString("base64url");
    const expiresAt = new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString();
    this.db.prepare("INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)").run(id, userId, expiresAt);
    return { id, user: publicUser(user), expiresAt };
  }

  getSession(id: string): SessionRecord | null {
    const row = this.db
      .prepare(
        `SELECT s.expires_at, u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ?`,
      )
      .get(id);
    if (!row) return null;
    if (asString(row.expires_at) < new Date().toISOString()) {
      this.deleteSession(id);
      return null;
    }
    const user = mapUser(row);
    return { id, user: publicUser(user), expiresAt: asString(row.expires_at) };
  }

  deleteSession(id: string): void {
    this.db.prepare("DELETE FROM sessions WHERE id = ?").run(id);
  }

  saveOauthClient(client: OauthClientRecord): void {
    this.db
      .prepare(
        `INSERT INTO oauth_clients (client_id, client_secret_hash, client_name, redirect_uris, token_endpoint_auth_method, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        client.clientId,
        client.clientSecretHash,
        client.clientName,
        JSON.stringify(client.redirectUris),
        client.authMethod,
        new Date().toISOString(),
      );
  }

  findOauthClient(clientId: string): OauthClientRecord | null {
    const row = this.db.prepare("SELECT * FROM oauth_clients WHERE client_id = ?").get(clientId);
    if (!row) return null;
    return {
      clientId: asString(row.client_id),
      clientSecretHash: row.client_secret_hash == null ? null : asString(row.client_secret_hash),
      clientName: asString(row.client_name),
      redirectUris: JSON.parse(asString(row.redirect_uris)) as string[],
      authMethod: asString(row.token_endpoint_auth_method),
    };
  }

  saveOauthTx(tx: OauthTx): void {
    this.db
      .prepare(
        `INSERT INTO oauth_transactions (
          id, client_id, client_name, redirect_uri, code_challenge, resource, scope, state, nonce, expires_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        tx.id,
        tx.clientId,
        tx.clientName,
        tx.redirectUri,
        tx.codeChallenge,
        tx.resource,
        tx.scope,
        tx.state,
        tx.nonce,
        tx.expiresAt,
      );
  }

  getOauthTx(id: string): OauthTx | null {
    const row = this.db.prepare("SELECT * FROM oauth_transactions WHERE id = ?").get(id);
    if (!row) return null;
    if (asString(row.expires_at) < new Date().toISOString()) {
      this.deleteOauthTx(id);
      return null;
    }
    return {
      id: asString(row.id),
      clientId: asString(row.client_id),
      clientName: asString(row.client_name),
      redirectUri: asString(row.redirect_uri),
      codeChallenge: asString(row.code_challenge),
      resource: asString(row.resource),
      scope: asString(row.scope),
      state: row.state == null ? null : asString(row.state),
      nonce: row.nonce == null ? null : asString(row.nonce),
      expiresAt: asString(row.expires_at),
    };
  }

  deleteOauthTx(id: string): void {
    this.db.prepare("DELETE FROM oauth_transactions WHERE id = ?").run(id);
  }

  saveAuthCode(rawCode: string, code: AuthCode): void {
    this.db
      .prepare(
        `INSERT INTO oauth_codes (
          code_hash, client_id, client_name, user_id, redirect_uri, code_challenge, resource, scope, nonce, expires_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        this.digest(rawCode),
        code.clientId,
        code.clientName,
        code.userId,
        code.redirectUri,
        code.codeChallenge,
        code.resource,
        code.scope,
        code.nonce,
        code.expiresAt,
      );
  }

  consumeAuthCode(rawCode: string): AuthCode | null {
    const hash = this.digest(rawCode);
    const now = new Date().toISOString();
    this.db.exec("BEGIN");
    try {
      const row = this.db.prepare("SELECT * FROM oauth_codes WHERE code_hash = ? AND used_at IS NULL").get(hash);
      if (!row || asString(row.expires_at) < now) {
        this.db.exec("COMMIT");
        return null;
      }
      this.db.prepare("UPDATE oauth_codes SET used_at = ? WHERE code_hash = ?").run(now, hash);
      this.db.exec("COMMIT");
      return {
        clientId: asString(row.client_id),
        clientName: asString(row.client_name),
        userId: asString(row.user_id),
        redirectUri: asString(row.redirect_uri),
        codeChallenge: asString(row.code_challenge),
        resource: asString(row.resource),
        scope: asString(row.scope),
        nonce: row.nonce == null ? null : asString(row.nonce),
        expiresAt: asString(row.expires_at),
      };
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  saveToken(input: {
    accessToken: string;
    refreshToken: string | null;
    clientId: string;
    clientName: string;
    userId: string;
    resource: string;
    scope: string;
    expiresAt: string;
    refreshExpiresAt: string | null;
  }): void {
    this.db
      .prepare(
        `INSERT INTO oauth_tokens (
          access_hash, refresh_hash, client_id, client_name, user_id, resource, scope, expires_at, refresh_expires_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        this.digest(input.accessToken),
        input.refreshToken ? this.digest(input.refreshToken) : null,
        input.clientId,
        input.clientName,
        input.userId,
        input.resource,
        input.scope,
        input.expiresAt,
        input.refreshExpiresAt,
      );
  }

  findAccessToken(rawToken: string): AccessTokenRecord | null {
    const row = this.db
      .prepare(
        `SELECT t.*, u.email, u.name, u.role FROM oauth_tokens t
         JOIN users u ON u.id = t.user_id
         WHERE t.access_hash = ? AND t.revoked_at IS NULL`,
      )
      .get(this.digest(rawToken));
    if (!row) return null;
    if (asString(row.expires_at) < new Date().toISOString()) return null;
    return {
      clientId: asString(row.client_id),
      clientName: asString(row.client_name),
      resource: asString(row.resource),
      scope: asString(row.scope),
      expiresAt: asString(row.expires_at),
      user: {
        id: asString(row.user_id),
        email: asString(row.email),
        name: asString(row.name),
        role: asString(row.role) as PublicUser["role"],
      },
    };
  }

  rotateRefresh(rawRefresh: string): TokenRow | null {
    const row = this.db
      .prepare(
        `SELECT t.*, u.email, u.name, u.role FROM oauth_tokens t
         JOIN users u ON u.id = t.user_id
         WHERE t.refresh_hash = ? AND t.revoked_at IS NULL`,
      )
      .get(this.digest(rawRefresh));
    if (!row) return null;
    if (asString(row.refresh_expires_at) < new Date().toISOString()) return null;
    this.db.prepare("UPDATE oauth_tokens SET revoked_at = ? WHERE access_hash = ?").run(new Date().toISOString(), asString(row.access_hash));
    return {
      clientId: asString(row.client_id),
      clientName: asString(row.client_name),
      resource: asString(row.resource),
      scope: asString(row.scope),
      expiresAt: asString(row.expires_at),
      refreshHash: asString(row.refresh_hash),
      refreshExpiresAt: asString(row.refresh_expires_at),
      user: {
        id: asString(row.user_id),
        email: asString(row.email),
        name: asString(row.name),
        role: asString(row.role) as PublicUser["role"],
      },
    };
  }

  revokeRefresh(rawRefresh: string): void {
    this.revokePresented(rawRefresh);
  }

  revokePresented(rawToken: string): void {
    const hash = this.digest(rawToken);
    this.db
      .prepare(
        "UPDATE oauth_tokens SET revoked_at = ? WHERE (access_hash = ? OR refresh_hash = ?) AND revoked_at IS NULL",
      )
      .run(new Date().toISOString(), hash, hash);
  }

  logActivity(input: ActivityInput): void {
    this.db
      .prepare(
        `INSERT INTO activity (id, user_id, source, client_name, tool, summary, filters_json, property_ids_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        newId("act"),
        input.userId,
        input.source,
        input.clientName,
        input.tool,
        input.summary,
        input.filters ? JSON.stringify(input.filters) : null,
        JSON.stringify(input.propertyIds),
        new Date().toISOString(),
      );
  }

  createViewing(input: ViewingInput): { id: string; title: string } | null {
    const listing = this.getListing(input.propertyId);
    if (!listing || listing.status !== "available") return null;
    const id = newId("view");
    const createdAt = new Date().toISOString();
    const summary = `Requested a viewing of ${listing.title} on ${input.preferredDate} at ${input.preferredTime}.`;
    this.db.exec("BEGIN");
    try {
      this.db
        .prepare(
          `INSERT INTO viewing_requests (
            id, user_id, property_id, preferred_date, preferred_time, note, source, client_name, created_at, status
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'requested')`,
        )
        .run(
          id,
          input.userId,
          input.propertyId,
          input.preferredDate,
          input.preferredTime,
          input.note,
          input.source,
          input.clientName,
          createdAt,
        );
      this.db
        .prepare(
          `INSERT INTO activity (id, user_id, source, client_name, tool, summary, filters_json, property_ids_json, created_at)
           VALUES (?, ?, ?, ?, 'request_viewing', ?, NULL, ?, ?)`,
        )
        .run(newId("act"), input.userId, input.source, input.clientName, summary, JSON.stringify([listing.id]), createdAt);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
    return { id, title: listing.title };
  }

  viewingsForUser(userId: string): ViewingRow[] {
    const rows = this.db
      .prepare(
        `SELECT v.*, u.name AS user_name, u.email AS user_email, l.title AS property_title, l.area
         FROM viewing_requests v
         JOIN users u ON u.id = v.user_id
         JOIN listings l ON l.id = v.property_id
         WHERE v.user_id = ?
         ORDER BY v.created_at DESC
         LIMIT 20`,
      )
      .all(userId);
    return rows.map(mapViewing);
  }

  dashboard(): Dashboard {
    const stats = {
      buyers: asNumber(this.db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'buyer'").get()?.n),
      searches: asNumber(this.db.prepare("SELECT COUNT(*) AS n FROM activity WHERE tool = 'search_properties'").get()?.n),
      viewed: asNumber(
        this.db
          .prepare("SELECT COUNT(*) AS n FROM activity WHERE tool IN ('get_property', 'compare_properties', 'view_property')")
          .get()?.n,
      ),
      viewings: asNumber(this.db.prepare("SELECT COUNT(*) AS n FROM viewing_requests").get()?.n),
    };
    const buyers = this.db
      .prepare(
        `SELECT u.id, u.name, u.email, u.created_at,
           (SELECT MAX(created_at) FROM activity a WHERE a.user_id = u.id) AS last_active,
           (SELECT COUNT(*) FROM activity a WHERE a.user_id = u.id AND a.tool = 'search_properties') AS searches,
           (SELECT COUNT(*) FROM activity a WHERE a.user_id = u.id AND a.tool IN ('get_property', 'compare_properties', 'view_property')) AS viewed,
           (SELECT COUNT(*) FROM viewing_requests v WHERE v.user_id = u.id) AS viewings
         FROM users u
         WHERE u.role = 'buyer'
         ORDER BY COALESCE(last_active, u.created_at) DESC`,
      )
      .all()
      .map(
        (row): BuyerRow => ({
          id: asString(row.id),
          name: asString(row.name),
          email: asString(row.email),
          createdAt: asString(row.created_at),
          lastActive: row.last_active == null ? null : asString(row.last_active),
          searches: asNumber(row.searches),
          viewed: asNumber(row.viewed),
          viewings: asNumber(row.viewings),
        }),
      );
    const activity = this.db
      .prepare(
        `SELECT a.*, u.name AS user_name, u.email AS user_email
         FROM activity a JOIN users u ON u.id = a.user_id
         ORDER BY a.created_at DESC LIMIT 40`,
      )
      .all()
      .map(
        (row): ActivityRow => ({
          id: asString(row.id),
          userId: asString(row.user_id),
          userName: asString(row.user_name),
          userEmail: asString(row.user_email),
          source: asString(row.source),
          clientName: row.client_name == null ? null : asString(row.client_name),
          tool: asString(row.tool),
          summary: asString(row.summary),
          propertyIds: JSON.parse(asString(row.property_ids_json) || "[]") as string[],
          createdAt: asString(row.created_at),
        }),
      );
    const viewings = this.db
      .prepare(
        `SELECT v.*, u.name AS user_name, u.email AS user_email, l.title AS property_title, l.area
         FROM viewing_requests v
         JOIN users u ON u.id = v.user_id
         JOIN listings l ON l.id = v.property_id
         ORDER BY v.created_at DESC LIMIT 30`,
      )
      .all()
      .map(mapViewing);
    return { stats, buyers, activity, viewings };
  }
}

function mapViewing(row: Record<string, SQLOutputValue>): ViewingRow {
  return {
    id: asString(row.id),
    userName: asString(row.user_name),
    userEmail: asString(row.user_email),
    propertyId: asString(row.property_id),
    propertyTitle: asString(row.property_title),
    area: asString(row.area),
    preferredDate: asString(row.preferred_date),
    preferredTime: asString(row.preferred_time),
    note: asString(row.note),
    source: asString(row.source),
    clientName: row.client_name == null ? null : asString(row.client_name),
    createdAt: asString(row.created_at),
    status: asString(row.status),
  };
}
