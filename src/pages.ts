import { brand } from "./brand.js";
import { demoAdmin, demoBuyer } from "./demo-accounts.js";
import {
  AREAS,
  PROPERTY_TYPES,
  type Dashboard,
  type Listing,
  type PublicUser,
  type ViewingRow,
} from "./domain.js";
import {
  bedsLabel,
  channelLabel,
  formatRM,
  formatWhen,
  furnishingLabel,
  isFresh,
  pricePerSqft,
  scopeLabel,
  sqftLabel,
  typeLabel,
} from "./format.js";
import { esc } from "./http-util.js";

export type WebsiteFilters = {
  q: string;
  area: string;
  type: string;
  listing: string;
  min: string;
  max: string;
  beds: string;
  tenure: string;
};

function layout(options: { title: string; user: PublicUser | null; path: string; body: string }): string {
  const { user, path } = options;
  const link = (href: string, label: string) =>
    `<a href="${href}"${path === href ? ' aria-current="page"' : ""}>${label}</a>`;
  const account = user
    ? `<span class="who">${esc(user.name)}</span>
       ${link("/account", "Account")}
       ${user.role === "admin" ? link("/admin", "Dashboard") : ""}
       <form method="post" action="/logout"><button class="text" type="submit">Log out</button></form>`
    : link("/login", "Sign in");
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(options.title)}</title>
  <meta name="description" content="${esc(brand.tagline)} Fictional demonstration catalogue.">
  <meta name="robots" content="noindex">
  <meta name="theme-color" content="#f3ecdf">
  <link rel="icon" href="/favicon.svg">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,520;9..144,640&family=Outfit:wght@400;500;600&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="/styles.css">
</head>
<body>
  <a class="skip" href="#content">Skip to content</a>
  <header class="site-header">
    <div class="wrap header-row">
      <a class="brand" href="/">
        <svg class="mark" viewBox="0 0 32 32" aria-hidden="true">
          <rect width="32" height="32" rx="8" fill="#1f6f78"/>
          <path d="M7 18.5 16 9l9 9.5" fill="none" stroke="#fffaf3" stroke-width="1.8"/>
          <path d="M10 18v7h12v-7" fill="none" stroke="#fffaf3" stroke-width="1.8"/>
          <path d="M6 24h6" stroke="#e7a090" stroke-width="1.8" stroke-linecap="round"/>
        </svg>
        <span>${esc(brand.shortName)} <em>Penang</em></span>
      </a>
      <nav class="nav">
        ${link("/", "Listings")}
        ${link("/connect", "Search with AI")}
        ${account}
      </nav>
    </div>
  </header>
  <main id="content">${options.body}</main>
  <footer class="site-footer">
    <div class="wrap footer-row">
      <div>
        <strong>${esc(brand.name)}</strong>
        <p>${esc(brand.phone)} · ${esc(brand.email)}</p>
      </div>
      <p class="disclaimer">${esc(brand.disclaimer)}</p>
    </div>
  </footer>
  <script src="/app.js"></script>
</body>
</html>`;
}

function option(value: string, label: string, current: string): string {
  return `<option value="${esc(value)}"${value === current ? " selected" : ""}>${esc(label)}</option>`;
}

export function listingsPage(input: {
  user: PublicUser | null;
  filters: WebsiteFilters;
  listings: Listing[];
  total: number;
  stock: number;
}): string {
  const { filters, listings, total, stock } = input;
  const chips = [
    filters.area,
    filters.type ? typeLabel(filters.type as Listing["propertyType"]) : "",
    filters.listing === "sale" ? "For sale" : filters.listing === "rent" ? "For rent" : "",
    filters.beds ? `${filters.beds}+ beds` : "",
    filters.tenure,
    filters.min ? `From RM ${Number(filters.min).toLocaleString("en-MY")}` : "",
    filters.max ? `Up to RM ${Number(filters.max).toLocaleString("en-MY")}` : "",
    filters.q ? `“${filters.q}”` : "",
  ].filter(Boolean);
  const cards = listings
    .map((listing) => {
      const photo = listing.photos[0] ?? "";
      return `<a class="card" href="/properties/${esc(listing.id)}">
        <div class="photo"><img src="${esc(photo)}" alt="${esc(listing.title)} in ${esc(listing.area)}"></div>
        <div class="card-body">
          <div class="pills">
            <span>${esc(typeLabel(listing.propertyType))}</span>
            <span>${listing.listingType === "rent" ? "For rent" : "For sale"}</span>
          </div>
          <h2>${esc(listing.title)}</h2>
          <p class="where">${esc(listing.area)}</p>
          <p class="price">${esc(formatRM(listing.price, listing.listingType))}</p>
          <p class="meta">${esc(bedsLabel(listing))} · ${listing.bathrooms} bath · ${esc(sqftLabel(listing.builtUpSqft))} · ${esc(listing.tenure)}</p>
        </div>
      </a>`;
    })
    .join("");
  const body = `<section class="hero">
      <div class="wrap hero-grid">
        <div>
          <p class="eyebrow">Fictional catalogue · ${esc(brand.city)}</p>
          <h1>Find the home by asking.</h1>
          <p class="lede">${esc(stock)} sample homes across the island and the mainland. Buyers can browse here, or search the same stock in ChatGPT or Claude. When they sign in, the agency sees the search.</p>
          <p class="hero-links"><a class="button" href="/connect">Search with ChatGPT or Claude</a></p>
        </div>
        <aside class="hero-aside">
          <p><strong>${esc(String(stock))}</strong><span>homes in the sample stock</span></p>
          <p><strong>9</strong><span>Penang areas, island and mainland</span></p>
          <p><strong>Signed in</strong><span>every AI search is a named lead</span></p>
        </aside>
      </div>
    </section>
    <section class="wrap">
      <form class="filters" method="get" action="/">
        <label class="field grow">Keyword
          <input name="q" value="${esc(filters.q)}" placeholder="sea view, airport, corner lot">
        </label>
        <label class="field">Area
          <select name="area">
            ${option("", "Any area", filters.area)}
            ${AREAS.map((area) => option(area, area, filters.area)).join("")}
          </select>
        </label>
        <label class="field">Type
          <select name="type">
            ${option("", "Any type", filters.type)}
            ${PROPERTY_TYPES.map((type) => option(type, typeLabel(type), filters.type)).join("")}
          </select>
        </label>
        <label class="field">Deal
          <select name="listing">
            ${option("", "Sale or rent", filters.listing)}
            ${option("sale", "For sale", filters.listing)}
            ${option("rent", "For rent", filters.listing)}
          </select>
        </label>
        <label class="field">Min RM
          <input name="min" inputmode="numeric" value="${esc(filters.min)}" placeholder="400000">
        </label>
        <label class="field">Max RM
          <input name="max" inputmode="numeric" value="${esc(filters.max)}" placeholder="700000">
        </label>
        <label class="field">Bedrooms
          <select name="beds">
            ${option("", "Any", filters.beds)}
            ${["1", "2", "3", "4", "5"].map((beds) => option(beds, `${beds}+`, filters.beds)).join("")}
          </select>
        </label>
        <label class="field">Tenure
          <select name="tenure">
            ${option("", "Any tenure", filters.tenure)}
            ${option("freehold", "Freehold", filters.tenure)}
            ${option("leasehold", "Leasehold", filters.tenure)}
          </select>
        </label>
        <div class="field actions">
          <button class="button" type="submit">Show homes</button>
          <a href="/">Reset</a>
        </div>
      </form>
      <div class="result-line">
        <p>${total === listings.length ? `${listings.length} home${listings.length === 1 ? "" : "s"}` : `Showing ${listings.length} of ${total}`}</p>
        ${chips.length ? `<ul class="chips">${chips.map((chip) => `<li>${esc(chip)}</li>`).join("")}</ul>` : ""}
      </div>
      ${
        listings.length
          ? `<div class="grid">${cards}</div>`
          : `<div class="empty"><h2>No homes match.</h2><p>Widen the price or clear a filter. The assistant on the connect page can search the same stock in a sentence.</p></div>`
      }
    </section>`;
  return layout({ title: `${brand.name} listings`, user: input.user, path: "/", body });
}

export function propertyPage(input: {
  user: PublicUser | null;
  listing: Listing;
  similar: Listing[];
  requested: boolean;
  error: string;
}): string {
  const { listing, user } = input;
  const gallery = listing.photos
    .map(
      (photo, index) =>
        `<img src="${esc(photo)}" alt="${esc(index === 0 ? listing.title : `${listing.title}, another view`)}">`,
    )
    .join("");
  const psf = pricePerSqft(listing);
  const form = user
    ? `<form class="form-stack" method="post" action="/properties/${esc(listing.id)}/viewing">
        <label>Preferred date <input type="date" name="preferred_date" required></label>
        <label>Preferred time <input type="time" name="preferred_time" required></label>
        <label>Note <textarea name="note" rows="3" maxlength="500" placeholder="Saturday morning works. We are a family of four."></textarea></label>
        <button class="button" type="submit">Request a viewing</button>
        <p class="hint">This saves a lead under ${esc(user.email)}. It does not reserve the home.</p>
      </form>`
    : `<p class="hint">Sign in and the request is filed under your name. <a href="/login?next=/properties/${esc(listing.id)}">Sign in</a> or <a href="/register?next=/properties/${esc(listing.id)}">create a buyer account</a>.</p>`;
  const similar = input.similar
    .map(
      (item) => `<a href="/properties/${esc(item.id)}">
        <img src="${esc(item.photos[0] ?? "")}" alt="">
        <span>${esc(item.title)}</span>
        <strong>${esc(formatRM(item.price, item.listingType))}</strong>
      </a>`,
    )
    .join("");
  const body = `<article class="wrap detail">
      <p class="crumb"><a href="/">Listings</a> / ${esc(listing.area)}</p>
      ${input.requested ? `<p class="banner">Viewing request saved. ${esc(listing.agentName)} can see it on the agency dashboard.</p>` : ""}
      ${input.error ? `<p class="banner warn">${esc(input.error)}</p>` : ""}
      <div class="gallery">${gallery}</div>
      <div class="detail-grid">
        <div>
          <p class="pills"><span>${esc(typeLabel(listing.propertyType))}</span><span>${listing.listingType === "rent" ? "For rent" : "For sale"}</span><span>Available</span></p>
          <h1>${esc(listing.title)}</h1>
          <p class="where">${esc(listing.addressArea)}</p>
          <p class="price">${esc(formatRM(listing.price, listing.listingType))}${psf ? ` <small>${esc(psf)}</small>` : ""}</p>
          <dl class="specs">
            <div><dt>Bedrooms</dt><dd>${esc(bedsLabel(listing))}</dd></div>
            <div><dt>Bathrooms</dt><dd>${listing.bathrooms}</dd></div>
            <div><dt>Built-up</dt><dd>${esc(sqftLabel(listing.builtUpSqft))}</dd></div>
            <div><dt>Tenure</dt><dd>${esc(listing.tenure)}</dd></div>
            <div><dt>Furnishing</dt><dd>${esc(furnishingLabel(listing.furnishing))}</dd></div>
            <div><dt>Area</dt><dd>${esc(listing.area)}</dd></div>
          </dl>
          <div class="prose"><p>${esc(listing.description)}</p></div>
        </div>
        <aside class="side">
          <section class="agent">
            <p class="eyebrow">Listing agent</p>
            <h2>${esc(listing.agentName)}</h2>
            <p><a href="tel:${esc(listing.agentPhone.replace(/\s/g, ""))}">${esc(listing.agentPhone)}</a></p>
            <p><a href="mailto:${esc(listing.agentEmail)}">${esc(listing.agentEmail)}</a></p>
          </section>
          <section class="agent">
            <h2>Request a viewing</h2>
            ${form}
          </section>
        </aside>
      </div>
      ${similar ? `<section class="similar"><h2>Also in ${esc(listing.area)}</h2><div class="similar-row">${similar}</div></section>` : ""}
    </article>`;
  return layout({ title: `${listing.title} · ${brand.shortName}`, user, path: "", body });
}

export function connectPage(input: { user: PublicUser | null; origin: string }): string {
  const mcp = `${input.origin}/mcp`;
  const body = `<section class="wrap connect">
      <p class="eyebrow">For the buyer’s own assistant</p>
      <h1>Search this stock from ChatGPT or Claude.</h1>
      <p class="lede">The connector speaks to the same catalogue as this website. The buyer signs in once. After that, every search, opened home, and viewing request shows up on the agency dashboard under their email.</p>
      <div class="urlbar">
        <div>
          <p class="eyebrow">MCP server URL</p>
          <code id="mcp-url">${esc(mcp)}</code>
        </div>
        <button class="button" type="button" data-copy="${esc(mcp)}">Copy URL</button>
      </div>
      <p class="hint">Claude and ChatGPT call this URL from their own servers, so it has to be public HTTPS on port 443. On this computer, <code>npm run demo-client</code> signs in and runs the same tools without a public host.</p>
      <div class="guide-grid">
        <section>
          <h2>Claude</h2>
          <ol class="steps">
            <li>Deploy the server, or use a tunnel, so the URL above is <strong>https</strong> and has no custom port. Claude cannot use localhost.</li>
            <li>In Claude, open <strong>Customize → Connectors</strong>, or the Connectors directory, then <strong>Add → Add custom connector</strong>.</li>
            <li>Paste the MCP URL, including <code>/mcp</code>. Keep the name Claude suggests, or use ${esc(brand.name)}.</li>
            <li>Sign-in method: <strong>OAuth</strong>. For the OAuth client, keep <strong>Claude’s OAuth client</strong> or choose <strong>Automatic registration</strong>. This server accepts both.</li>
            <li>Add the connector, then choose <strong>Connect</strong>. On the ${esc(brand.shortName)} page, sign in with the buyer email the agency should see. The demo buyer is one click.</li>
            <li>Back in the chat, ask for a home in a sentence. Claude will call the search tool, then a viewing tool if you ask it to book a visit.</li>
          </ol>
        </section>
        <section>
          <h2>ChatGPT</h2>
          <ol class="steps">
            <li>Use the same public HTTPS URL. ChatGPT also connects from OpenAI’s network, not from the laptop in the room.</li>
            <li>Open <strong>Plugins</strong>, choose the plus button, then <strong>Add custom MCP server</strong>. A workspace admin may need to allow custom plugins. Developer mode is not required for this Plugins flow.</li>
            <li>Name it ${esc(brand.name)}. Server URL: the MCP URL above. Authentication: <strong>OAuth</strong>.</li>
            <li>Read the risk warning, confirm it, and create the plugin. Then install it.</li>
            <li>Start a new chat, type <strong>@</strong>, and choose ${esc(brand.name)}. When the sign-in window opens, use a buyer account, not the agency admin.</li>
            <li>If a dialog offers an API key or no sign-in, switch it to OAuth. Anonymous calls are refused, which is what puts a name on the lead.</li>
          </ol>
        </section>
      </div>
      <section class="prompts">
        <h2>Lines to try in the room</h2>
        <blockquote>Find me a 3-bedroom condo for sale in Bayan Lepas under RM 700,000.</blockquote>
        <blockquote>Compare the two you found, then tell me which is larger.</blockquote>
        <blockquote>Book a viewing of the cheaper one for Saturday at 11. Note that we are a family of four.</blockquote>
      </section>
      <section class="tools">
        <h2>What the assistant can do</h2>
        <ul>
          <li><strong>search_properties</strong> filters by area, type, sale or rent, budget, bedrooms, tenure, and free text. At most 8 homes come back.</li>
          <li><strong>get_property</strong> opens one listing, including the fictional agent’s phone.</li>
          <li><strong>compare_properties</strong> puts two to four homes side by side.</li>
          <li><strong>request_viewing</strong> files a date, a time, and a note. It cannot change a price or take a home off the market.</li>
        </ul>
      </section>
    </section>`;
  return layout({ title: `Search with AI · ${brand.shortName}`, user: input.user, path: "/connect", body });
}

function authShell(input: {
  user: PublicUser | null;
  title: string;
  heading: string;
  lede: string;
  error: string;
  next: string;
  mode: "login" | "register";
}): string {
  const nextField = `<input type="hidden" name="next" value="${esc(input.next)}">`;
  const error = input.error ? `<p class="banner warn">${esc(input.error)}</p>` : "";
  const form =
    input.mode === "login"
      ? `<form class="form-stack" method="post" action="/login">
          ${nextField}
          <label>Email <input type="email" name="email" autocomplete="username" required></label>
          <label>Password <input type="password" name="password" autocomplete="current-password" required></label>
          <button class="button" type="submit">Sign in</button>
        </form>
        <p class="hint">New buyer? <a href="/register?next=${esc(encodeURIComponent(input.next))}">Create an account</a>.</p>`
      : `<form class="form-stack" method="post" action="/register">
          ${nextField}
          <label>Name <input name="name" autocomplete="name" required></label>
          <label>Email <input type="email" name="email" autocomplete="username" required></label>
          <label>Password <input type="password" name="password" autocomplete="new-password" minlength="8" required></label>
          <button class="button" type="submit">Create account</button>
        </form>
        <p class="hint">Already registered? <a href="/login?next=${esc(encodeURIComponent(input.next))}">Sign in</a>.</p>`;
  const demo =
    input.mode === "login"
      ? `<aside class="demo-box">
          <h2>Demo accounts</h2>
          <p>Passwords are set on the server, not stored in this page. Use the buyer email inside ChatGPT or Claude so the agency can see who searched.</p>
          <p><strong>${esc(demoBuyer.name)}</strong><br>${esc(demoBuyer.email)}</p>
          <p><strong>${esc(demoAdmin.name)}</strong><br>${esc(demoAdmin.email)}</p>
        </aside>`
      : "";
  const body = `<section class="wrap auth">
      <div>
        <p class="eyebrow">${esc(brand.name)}</p>
        <h1>${esc(input.heading)}</h1>
        <p class="lede">${esc(input.lede)}</p>
        ${error}
        ${form}
      </div>
      ${demo}
    </section>`;
  return layout({ title: `${input.title} · ${brand.shortName}`, user: input.user, path: "/login", body });
}

export function loginPage(input: { user: PublicUser | null; error: string; next: string }): string {
  return authShell({
    ...input,
    title: "Sign in",
    heading: "Sign in as a buyer",
    lede: "The same account works on this website and inside ChatGPT or Claude. Searches are saved under this email so the agency knows who is looking.",
    mode: "login",
  });
}

export function registerPage(input: { user: PublicUser | null; error: string; next: string }): string {
  return authShell({
    ...input,
    title: "Create account",
    heading: "Create a buyer account",
    lede: "Use the email you want the agency to see. This demo stores the password locally. It does not send mail.",
    mode: "register",
  });
}

export function accountPage(input: { user: PublicUser; viewings: ViewingRow[] }): string {
  const rows = input.viewings.length
    ? input.viewings
        .map(
          (viewing) => `<article class="event">
            <p><a href="/properties/${esc(viewing.propertyId)}">${esc(viewing.propertyTitle)}</a> · ${esc(viewing.area)}</p>
            <p>${esc(viewing.preferredDate)} at ${esc(viewing.preferredTime)}</p>
            ${viewing.note ? `<p class="hint">${esc(viewing.note)}</p>` : ""}
            <p class="via">${esc(channelLabel(viewing.source, viewing.clientName))} · ${esc(formatWhen(viewing.createdAt))}</p>
          </article>`,
        )
        .join("")
    : `<p class="hint">No viewing requests yet. Open a home, or ask ChatGPT or Claude to book one.</p>`;
  const body = `<section class="wrap narrow">
      <p class="eyebrow">Your account</p>
      <h1>${esc(input.user.name)}</h1>
      <p class="lede">${esc(input.user.email)}. Searches you make while signed in, on this site or in an assistant, are visible to ${esc(brand.name)}.</p>
      <h2>Viewing requests</h2>
      <div class="feed">${rows}</div>
    </section>`;
  return layout({ title: `Account · ${brand.shortName}`, user: input.user, path: "/account", body });
}

export function dashboardPage(input: { user: PublicUser; dashboard: Dashboard }): string {
  const { dashboard } = input;
  const stats = [
    ["Buyers", dashboard.stats.buyers],
    ["Searches", dashboard.stats.searches],
    ["Homes opened", dashboard.stats.viewed],
    ["Viewing requests", dashboard.stats.viewings],
  ]
    .map(([label, value]) => `<article class="stat"><strong>${esc(String(value))}</strong><span>${esc(String(label))}</span></article>`)
    .join("");
  const events = dashboard.activity
    .map((item) => {
      const links = item.propertyIds
        .map((id) => `<a href="/properties/${esc(id)}">${esc(id)}</a>`)
        .join(" ");
      return `<article class="event">
        <p><strong>${esc(item.userName)}</strong> ${esc(item.summary)}</p>
        <p class="via">${esc(channelLabel(item.source, item.clientName))} · ${esc(formatWhen(item.createdAt))}${links ? ` · ${links}` : ""}</p>
      </article>`;
    })
    .join("");
  const viewings = dashboard.viewings
    .map(
      (viewing) => `<article class="event">
        <p><strong>${esc(viewing.userName)}</strong> · <a href="/properties/${esc(viewing.propertyId)}">${esc(viewing.propertyTitle)}</a></p>
        <p>${esc(viewing.preferredDate)} at ${esc(viewing.preferredTime)}${viewing.note ? ` · ${esc(viewing.note)}` : ""}</p>
        <p class="via">${esc(viewing.userEmail)} · ${esc(channelLabel(viewing.source, viewing.clientName))} · ${esc(formatWhen(viewing.createdAt))}</p>
      </article>`,
    )
    .join("");
  const buyers = dashboard.buyers
    .map(
      (buyer) => `<tr${isFresh(buyer.lastActive) ? ' class="fresh"' : ""}>
        <td>${esc(buyer.name)}${isFresh(buyer.lastActive) ? ' <span class="new">New</span>' : ""}<br><span class="hint">${esc(buyer.email)}</span></td>
        <td>${buyer.lastActive ? esc(formatWhen(buyer.lastActive)) : "—"}</td>
        <td>${buyer.searches}</td>
        <td>${buyer.viewed}</td>
        <td>${buyer.viewings}</td>
      </tr>`,
    )
    .join("");
  const body = `<section class="wrap dashboard">
      <p class="eyebrow">Agency view</p>
      <h1>Who is looking</h1>
      <p class="lede">Buyers signed in on the website or through ChatGPT and Claude. Listings stay read-only. A viewing request is the only thing a buyer can submit.</p>
      <div class="stats">${stats}</div>
      <div class="split">
        <section>
          <h2>Recent activity</h2>
          <div class="feed">${events || "<p class='hint'>No activity yet.</p>"}</div>
        </section>
        <section>
          <h2>Viewing requests</h2>
          <div class="feed">${viewings || "<p class='hint'>No viewing requests yet.</p>"}</div>
        </section>
      </div>
      <h2>Buyers</h2>
      <div class="table-wrap">
        <table>
          <thead><tr><th>Buyer</th><th>Last active</th><th>Searches</th><th>Opened</th><th>Viewings</th></tr></thead>
          <tbody>${buyers}</tbody>
        </table>
      </div>
    </section>`;
  return layout({ title: `Dashboard · ${brand.shortName}`, user: input.user, path: "/admin", body });
}

export function consentPage(input: {
  user: PublicUser;
  clientName: string;
  scopes: string[];
  tx: string;
}): string {
  const scopes = input.scopes.map((scope) => `<li>${esc(scopeLabel(scope))}</li>`).join("");
  const body = `<section class="wrap auth">
      <div class="consent">
        <p class="eyebrow">${esc(brand.name)}</p>
        <h1>${esc(input.clientName)} wants to connect</h1>
        <p class="lede">Signed in as <strong>${esc(input.user.name)}</strong> · ${esc(input.user.email)}</p>
        <ul>${scopes}</ul>
        <p class="hint">${esc(brand.name)} will record searches, homes opened, and viewing requests under this email. The assistant cannot edit a listing.</p>
        <form class="consent-actions" method="post" action="/oauth/decision">
          <input type="hidden" name="tx" value="${esc(input.tx)}">
          <button class="button" name="decision" value="approve" type="submit">Allow</button>
          <button class="text" name="decision" value="deny" type="submit">Cancel</button>
        </form>
      </div>
    </section>`;
  return layout({ title: `Connect · ${brand.shortName}`, user: input.user, path: "", body });
}

export function messagePage(input: { user: PublicUser | null; title: string; heading: string; lede: string }): string {
  const body = `<section class="wrap narrow">
      <h1>${esc(input.heading)}</h1>
      <p class="lede">${esc(input.lede)}</p>
      <p><a class="button" href="/">Back to listings</a></p>
    </section>`;
  return layout({ title: `${input.title} · ${brand.shortName}`, user: input.user, path: "", body });
}

export function donePage(input: { user: PublicUser | null }): string {
  return messagePage({
    user: input.user,
    title: "Connected",
    heading: "You’re connected.",
    lede: "Return to ChatGPT or Claude and ask for a home. This window can close.",
  });
}
