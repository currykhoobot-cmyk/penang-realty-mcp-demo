import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { brand } from "./brand.js";
import type { Repository } from "./db.js";
import {
  AREAS,
  MAX_MCP_RESULTS,
  PROPERTY_TYPES,
  TENURES,
  type Listing,
  type ListingFilters,
  type ListingType,
  type PropertyType,
  type Tenure,
} from "./domain.js";
import { describeSearch, formatRM, listingCard, listingDetail, pricePerSqft } from "./format.js";

const TYPE_ALIASES: Record<string, PropertyType> = {
  condo: "condo",
  condominium: "condo",
  apartment: "condo",
  flat: "condo",
  terrace: "terrace",
  "terrace house": "terrace",
  "link house": "terrace",
  linkhouse: "terrace",
  "semi-d": "semi-D",
  semid: "semi-D",
  "semi d": "semi-D",
  "semi-detached": "semi-D",
  "semi detached": "semi-D",
  bungalow: "bungalow",
  shoplot: "shoplot",
  "shop lot": "shoplot",
  shophouse: "shoplot",
  shop: "shoplot",
  commercial: "shoplot",
};

function text(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

function result(payload: unknown) {
  return { content: [{ type: "text" as const, text: text(payload) }] };
}

function failure(message: string) {
  return { isError: true, content: [{ type: "text" as const, text: message }] };
}

type Caller = { userId: string; clientName: string; origin: string; scopes: string[] };

function caller(extra: { authInfo?: { scopes?: string[]; extra?: Record<string, unknown> } }): Caller | null {
  const bag = extra.authInfo?.extra;
  if (!bag || typeof bag.userId !== "string" || typeof bag.origin !== "string") return null;
  const clientName = typeof bag.clientName === "string" ? bag.clientName : "AI assistant";
  return { userId: bag.userId, clientName, origin: bag.origin, scopes: extra.authInfo?.scopes ?? [] };
}

function hasScope(who: Caller, scope: string): boolean {
  return who.scopes.includes(scope);
}

function canonicalArea(value: string | undefined): { area?: (typeof AREAS)[number]; unknown?: string } {
  if (!value?.trim()) return {};
  const needle = value.trim().toLowerCase();
  const exact = AREAS.find((area) => area.toLowerCase() === needle);
  if (exact) return { area: exact };
  const partial = AREAS.find((area) => area.toLowerCase().includes(needle) || needle.includes(area.toLowerCase()));
  if (partial) return { area: partial };
  return { unknown: value.trim() };
}

function canonicalType(value: string | undefined): PropertyType | { error: string } | undefined {
  if (!value?.trim()) return undefined;
  const key = value.trim().toLowerCase();
  const found = TYPE_ALIASES[key];
  if (found) return found;
  return { error: `Unknown property type “${value}”. Use one of: ${PROPERTY_TYPES.join(", ")}.` };
}

function canonicalDeal(value: string | undefined): ListingType | { error: string } | undefined {
  if (!value?.trim()) return undefined;
  const key = value.trim().toLowerCase();
  if (["sale", "buy", "purchase", "for sale"].includes(key)) return "sale";
  if (["rent", "rental", "lease", "for rent"].includes(key)) return "rent";
  return { error: "listing_type must be sale or rent." };
}

function canonicalTenure(value: string | undefined): Tenure | { error: string } | undefined {
  if (!value?.trim()) return undefined;
  const key = value.trim().toLowerCase();
  if (key === "freehold" || key === "free hold") return "freehold";
  if (key === "leasehold" || key === "lease hold") return "leasehold";
  return { error: "tenure must be freehold or leasehold." };
}

function highlights(listings: Listing[]) {
  if (listings.length === 0) return [];
  const notes: string[] = [];
  const cheapest = [...listings].sort((a, b) => a.price - b.price)[0];
  const largest = [...listings].sort((a, b) => b.builtUpSqft - a.builtUpSqft)[0];
  notes.push(`Lowest price: ${cheapest.title} at ${formatRM(cheapest.price, cheapest.listingType)}.`);
  notes.push(`Largest built-up: ${largest.title} at ${largest.builtUpSqft.toLocaleString("en-MY")} sqft.`);
  const sales = listings.filter((listing) => listing.listingType === "sale" && listing.builtUpSqft > 0);
  if (sales.length >= 2) {
    const efficient = [...sales].sort((a, b) => a.price / a.builtUpSqft - b.price / b.builtUpSqft)[0];
    notes.push(`Lowest price per square foot: ${efficient.title} at ${pricePerSqft(efficient)}.`);
  }
  return notes;
}

export function createMcpServer(repo: Repository): McpServer {
  const server = new McpServer(
    { name: brand.name, version: "1.0.0" },
    {
      instructions: [
        `${brand.name} is a fictional ${brand.city} agency used for a demonstration.`,
        "Answer only from tool results. Never invent a listing, price, address, or agent.",
        "Prices are Malaysian ringgit. Rent is per month.",
        `search_properties returns at most ${MAX_MCP_RESULTS} homes. If total is larger than shown, say so and offer to narrow by area, budget, or type.`,
        `Areas: ${AREAS.join(", ")}.`,
        "Use get_property before describing one home in detail. Use compare_properties for a side-by-side choice.",
        "Use request_viewing only after the buyer names a property and a preferred day and time.",
        "You cannot change prices, availability, descriptions, or photos. The only write is a viewing request, and it is stored as a lead for the agency.",
        brand.disclaimer,
      ].join(" "),
    },
  );

  server.registerTool(
    "search_properties",
    {
      title: "Search properties",
      description: `Search available listings at ${brand.name}. Filter by area (${AREAS.join(", ")}), type (${PROPERTY_TYPES.join(", ")}), sale or rent, price in RM, minimum bedrooms, tenure (${TENURES.join(" or ")}), and free text such as sea view, near airport, corner lot, or shoplot. Rent prices are monthly. At most ${MAX_MCP_RESULTS} listings are returned.`,
      inputSchema: {
        area: z.string().optional().describe("Town or neighbourhood, for example Bayan Lepas or Tanjung Tokong"),
        property_type: z.string().optional().describe("condo, terrace, semi-D, bungalow, or shoplot"),
        listing_type: z.string().optional().describe("sale or rent"),
        min_price: z.number().optional().describe("Minimum price in Malaysian ringgit"),
        max_price: z.number().optional().describe("Maximum price in Malaysian ringgit"),
        min_bedrooms: z.number().int().optional().describe("Minimum bedrooms. Omit for shoplots."),
        tenure: z.string().optional().describe("freehold or leasehold"),
        query: z.string().optional().describe("Free text, for example sea view, near airport, family, corner lot"),
      },
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async (args, extra) => {
      const who = caller(extra);
      if (!who) return failure("Sign in is required.");
      if (!hasScope(who, "listings:read")) return failure("This connection is missing permission to read listings.");

      const area = canonicalArea(args.area);
      if (area.unknown) {
        return failure(`Unknown area “${area.unknown}”. Choose one of: ${AREAS.join(", ")}.`);
      }
      const propertyType = canonicalType(args.property_type);
      if (propertyType && typeof propertyType === "object") return failure(propertyType.error);
      const listingType = canonicalDeal(args.listing_type);
      if (listingType && typeof listingType === "object") return failure(listingType.error);
      const tenure = canonicalTenure(args.tenure);
      if (tenure && typeof tenure === "object") return failure(tenure.error);

      const filters: ListingFilters = {
        area: area.area,
        propertyType,
        listingType,
        minPrice: args.min_price,
        maxPrice: args.max_price,
        minBedrooms: args.min_bedrooms,
        tenure,
        query: args.query?.trim().slice(0, 200) || undefined,
      };
      const found = repo.searchListings(filters, MAX_MCP_RESULTS);
      repo.logActivity({
        userId: who.userId,
        source: "mcp",
        clientName: who.clientName,
        tool: "search_properties",
        summary: describeSearch(filters, found.listings.length, found.total),
        filters,
        propertyIds: found.listings.map((listing) => listing.id),
      });
      console.log(`[lead] ${who.userId} search_properties ${JSON.stringify(filters)} -> ${found.total}`);
      return result({
        agency: brand.name,
        fictional: true,
        summary: describeSearch(filters, found.listings.length, found.total),
        shown: found.listings.length,
        total: found.total,
        capped: found.total > found.listings.length,
        listings: found.listings.map((listing) => listingCard(listing, who.origin)),
      });
    },
  );

  server.registerTool(
    "get_property",
    {
      title: "Get property",
      description: "Fetch one listing by id, including the description, photos, and the fictional listing agent. Use this before describing a single home.",
      inputSchema: {
        id: z.string().describe("Listing id such as png-01"),
      },
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async (args, extra) => {
      const who = caller(extra);
      if (!who) return failure("Sign in is required.");
      if (!hasScope(who, "listings:read")) return failure("This connection is missing permission to read listings.");
      const listing = repo.getListing(args.id.trim());
      if (!listing) return failure(`No listing with id ${args.id}. Search first and use an id from the results.`);
      repo.logActivity({
        userId: who.userId,
        source: "mcp",
        clientName: who.clientName,
        tool: "get_property",
        summary: `Opened ${listing.title} in ${listing.area}.`,
        propertyIds: [listing.id],
      });
      console.log(`[lead] ${who.userId} get_property ${listing.id}`);
      return result({ agency: brand.name, fictional: true, listing: listingDetail(listing, who.origin) });
    },
  );

  server.registerTool(
    "compare_properties",
    {
      title: "Compare properties",
      description: "Compare two to four listings side by side. Pass ids returned by search_properties.",
      inputSchema: {
        ids: z.array(z.string()).min(2).max(4).describe("Two to four listing ids"),
      },
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async (args, extra) => {
      const who = caller(extra);
      if (!who) return failure("Sign in is required.");
      if (!hasScope(who, "listings:read")) return failure("This connection is missing permission to read listings.");
      const ids = [...new Set(args.ids.map((id) => id.trim()).filter(Boolean))].slice(0, 4);
      if (ids.length < 2) return failure("Provide at least two listing ids.");
      const listings = repo.getListingsByIds(ids);
      const missing = ids.filter((id) => !listings.some((listing) => listing.id === id));
      repo.logActivity({
        userId: who.userId,
        source: "mcp",
        clientName: who.clientName,
        tool: "compare_properties",
        summary: `Compared ${listings.map((listing) => listing.title).join(", ") || "unknown listings"}.`,
        propertyIds: listings.map((listing) => listing.id),
      });
      console.log(`[lead] ${who.userId} compare_properties ${ids.join(",")}`);
      return result({
        agency: brand.name,
        fictional: true,
        missing_ids: missing,
        highlights: highlights(listings),
        listings: listings.map((listing) => ({
          ...listingCard(listing, who.origin),
          description: listing.description,
          agent_name: listing.agentName,
        })),
      });
    },
  );

  server.registerTool(
    "request_viewing",
    {
      title: "Request a viewing",
      description:
        "Save a viewing request for the signed-in buyer. Does not change the listing. Confirm the property, the preferred day, and the preferred time with the buyer first.",
      inputSchema: {
        property_id: z.string().describe("Listing id to visit"),
        preferred_date: z.string().describe("Preferred day, as 2026-12-19 or plain language such as next Saturday"),
        preferred_time: z.string().describe("Preferred time, such as 11:00 or morning"),
        note: z.string().optional().describe("Optional note for the listing agent"),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    async (args, extra) => {
      const who = caller(extra);
      if (!who) return failure("Sign in is required.");
      if (!hasScope(who, "viewings:request")) return failure("This connection cannot request viewings. Reconnect and allow viewing requests.");
      const preferredDate = args.preferred_date.trim().slice(0, 80);
      const preferredTime = args.preferred_time.trim().slice(0, 80);
      const note = (args.note ?? "").trim().slice(0, 500);
      if (!preferredDate || !preferredTime) return failure("A preferred date and time are required.");
      const user = repo.findUserById(who.userId);
      if (!user) return failure("Signed-in buyer was not found.");
      const created = repo.createViewing({
        userId: who.userId,
        propertyId: args.property_id.trim(),
        preferredDate,
        preferredTime,
        note,
        source: "mcp",
        clientName: who.clientName,
      });
      if (!created) return failure(`No available listing with id ${args.property_id}.`);
      console.log(`[lead] ${who.userId} request_viewing ${args.property_id}`);
      return result({
        agency: brand.name,
        fictional: true,
        request_id: created.id,
        status: "requested",
        message: `${created.title} viewing request is on the agency dashboard under ${user.name}. The listing itself was not changed.`,
        property_id: args.property_id.trim(),
        property_title: created.title,
        preferred_date: preferredDate,
        preferred_time: preferredTime,
        note,
        buyer: { name: user.name, email: user.email },
      });
    },
  );

  server.registerTool(
    "get_profile",
    {
      title: "Signed-in buyer",
      description:
        "Return the buyer represented by this connection. The id stays the same across reconnects. Email is for display, not identity.",
      inputSchema: {},
      outputSchema: {
        id: z.string(),
        name: z.string(),
        email: z.string(),
        nickname: z.string(),
      },
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      _meta: { "openai/profile": true },
    },
    async (_args, extra) => {
      const who = caller(extra);
      if (!who) return failure("Sign in is required.");
      const user = repo.findUserById(who.userId);
      if (!user) return failure("Signed-in buyer was not found.");
      const profile = {
        id: user.id,
        name: user.name,
        email: user.email,
        nickname: `${user.name} · ${brand.shortName}`,
      };
      return {
        content: [{ type: "text" as const, text: JSON.stringify(profile) }],
        structuredContent: profile,
      };
    },
  );

  return server;
}
