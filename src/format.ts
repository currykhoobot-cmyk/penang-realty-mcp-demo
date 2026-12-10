import { brand } from "./brand.js";
import type { Listing, ListingFilters, ListingType, PropertyType } from "./domain.js";

export function formatRM(amount: number, listingType: ListingType = "sale"): string {
  const n = new Intl.NumberFormat("en-MY", { maximumFractionDigits: 0 }).format(amount);
  return listingType === "rent" ? `RM ${n} / month` : `RM ${n}`;
}

export function pricePerSqft(listing: Pick<Listing, "price" | "builtUpSqft" | "listingType">): string | null {
  if (listing.listingType !== "sale" || listing.builtUpSqft <= 0) return null;
  const psf = Math.round(listing.price / listing.builtUpSqft);
  return `RM ${psf.toLocaleString("en-MY")} psf`;
}

export function typeLabel(type: PropertyType): string {
  if (type === "semi-D") return "Semi-D";
  if (type === "shoplot") return "Shoplot";
  return type.charAt(0).toUpperCase() + type.slice(1);
}

export function typePlural(type: PropertyType): string {
  if (type === "semi-D") return "semi-Ds";
  if (type === "shoplot") return "shoplots";
  if (type === "condo") return "condos";
  if (type === "bungalow") return "bungalows";
  return "terraces";
}

export function furnishingLabel(value: string): string {
  if (value === "fully furnished") return "Fully furnished";
  if (value === "partially furnished") return "Partially furnished";
  return "Unfurnished";
}

export function bedsLabel(listing: Pick<Listing, "bedrooms" | "propertyType">): string {
  if (listing.propertyType === "shoplot") return "Commercial";
  if (listing.bedrooms === 1) return "1 bed";
  return `${listing.bedrooms} beds`;
}

export function sqftLabel(sqft: number): string {
  return `${sqft.toLocaleString("en-MY")} sqft`;
}

export function formatWhen(iso: string): string {
  return new Intl.DateTimeFormat("en-MY", {
    timeZone: "Asia/Kuala_Lumpur",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(iso));
}

export function isFresh(iso: string | null): boolean {
  if (!iso) return false;
  return Date.now() - new Date(iso).getTime() < 15 * 60 * 1000;
}

export function describeSearch(filters: ListingFilters, shown: number, total: number): string {
  const bits: string[] = [];
  bits.push(filters.propertyType ? typePlural(filters.propertyType) : "homes");
  if (filters.listingType === "rent") bits.push("for rent");
  if (filters.listingType === "sale") bits.push("for sale");
  if (filters.area) bits.push(`in ${filters.area}`);
  if (filters.minPrice != null) bits.push(`from ${formatRM(filters.minPrice, filters.listingType ?? "sale")}`);
  if (filters.maxPrice != null) bits.push(`up to ${formatRM(filters.maxPrice, filters.listingType ?? "sale")}`);
  if (filters.minBedrooms != null) bits.push(`${filters.minBedrooms}+ bedrooms`);
  if (filters.tenure) bits.push(filters.tenure);
  if (filters.query) bits.push(`matching “${filters.query}”`);
  return `Searched ${bits.join(" ")}. ${shown} of ${total} shown.`;
}

export function scopeLabel(scope: string): string {
  switch (scope) {
    case "listings:read":
      return `Search and view ${brand.name} listings`;
    case "viewings:request":
      return "Request viewings in your name";
    case "openid":
      return "Confirm it is you";
    case "email":
      return "Share your email address with the assistant";
    case "profile":
      return "Share your name";
    case "offline_access":
      return "Stay signed in on that assistant";
    default:
      return scope;
  }
}

export function channelLabel(source: string, clientName: string | null): string {
  if (source === "website") return "Website";
  return clientName || "AI assistant";
}

export function listingCard(listing: Listing, origin: string) {
  return {
    id: listing.id,
    title: listing.title,
    url: `${origin}/properties/${listing.id}`,
    area: listing.area,
    address_area: listing.addressArea,
    property_type: listing.propertyType,
    listing_type: listing.listingType,
    price_rm: listing.price,
    price_label: formatRM(listing.price, listing.listingType),
    price_per_sqft: pricePerSqft(listing),
    bedrooms: listing.bedrooms,
    bathrooms: listing.bathrooms,
    built_up_sqft: listing.builtUpSqft,
    tenure: listing.tenure,
    furnishing: listing.furnishing,
    status: listing.status,
  };
}

export function listingDetail(listing: Listing, origin: string) {
  return {
    ...listingCard(listing, origin),
    description: listing.description,
    photos: listing.photos.map((path) => (path.startsWith("http") ? path : `${origin}${path}`)),
    agent: {
      name: listing.agentName,
      phone: listing.agentPhone,
      email: listing.agentEmail,
    },
  };
}
