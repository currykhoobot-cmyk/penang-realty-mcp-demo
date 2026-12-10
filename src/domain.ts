export const AREAS = [
  "Bayan Lepas",
  "Sungai Ara",
  "Gelugor",
  "Tanjung Tokong",
  "Georgetown",
  "Butterworth",
  "Bukit Mertajam",
  "Simpang Ampat",
  "Batu Kawan",
] as const;

export type Area = (typeof AREAS)[number];

export const PROPERTY_TYPES = ["condo", "terrace", "semi-D", "bungalow", "shoplot"] as const;
export type PropertyType = (typeof PROPERTY_TYPES)[number];

export const LISTING_TYPES = ["sale", "rent"] as const;
export type ListingType = (typeof LISTING_TYPES)[number];

export const TENURES = ["freehold", "leasehold"] as const;
export type Tenure = (typeof TENURES)[number];

export const FURNISHINGS = ["unfurnished", "partially furnished", "fully furnished"] as const;
export type Furnishing = (typeof FURNISHINGS)[number];

export const MAX_MCP_RESULTS = 8;

export type Role = "buyer" | "admin";

export type PublicUser = {
  id: string;
  email: string;
  name: string;
  role: Role;
};

export type User = PublicUser & {
  passwordHash: string;
  createdAt: string;
};

export type Listing = {
  id: string;
  title: string;
  area: Area;
  addressArea: string;
  propertyType: PropertyType;
  listingType: ListingType;
  price: number;
  bedrooms: number;
  bathrooms: number;
  builtUpSqft: number;
  tenure: Tenure;
  furnishing: Furnishing;
  description: string;
  photos: string[];
  agentName: string;
  agentPhone: string;
  agentEmail: string;
  status: "available";
};

export type ListingFilters = {
  area?: Area;
  propertyType?: PropertyType;
  listingType?: ListingType;
  minPrice?: number;
  maxPrice?: number;
  minBedrooms?: number;
  tenure?: Tenure;
  query?: string;
};

export type SearchResult = {
  listings: Listing[];
  total: number;
};

export type ActivityInput = {
  userId: string;
  source: "mcp" | "website";
  clientName: string | null;
  tool: string;
  summary: string;
  filters?: ListingFilters | null;
  propertyIds: string[];
};

export type ViewingInput = {
  userId: string;
  propertyId: string;
  preferredDate: string;
  preferredTime: string;
  note: string;
  source: "mcp" | "website";
  clientName: string | null;
};

export type BuyerRow = {
  id: string;
  name: string;
  email: string;
  createdAt: string;
  lastActive: string | null;
  searches: number;
  viewed: number;
  viewings: number;
};

export type ActivityRow = {
  id: string;
  userId: string;
  userName: string;
  userEmail: string;
  source: string;
  clientName: string | null;
  tool: string;
  summary: string;
  propertyIds: string[];
  createdAt: string;
};

export type ViewingRow = {
  id: string;
  userName: string;
  userEmail: string;
  propertyId: string;
  propertyTitle: string;
  area: string;
  preferredDate: string;
  preferredTime: string;
  note: string;
  source: string;
  clientName: string | null;
  createdAt: string;
  status: string;
};

export type Dashboard = {
  stats: { buyers: number; searches: number; viewed: number; viewings: number };
  buyers: BuyerRow[];
  activity: ActivityRow[];
  viewings: ViewingRow[];
};
