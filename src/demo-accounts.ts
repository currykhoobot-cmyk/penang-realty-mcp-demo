import { brand } from "./brand.js";

/** Demo account identities. Passwords come from ADMIN_PASSWORD and DEMO_BUYER_PASSWORD. */
export const demoAdmin = {
  id: "usr_admin",
  name: "Agency Admin",
  email: `admin@${brand.emailDomain}`,
  role: "admin" as const,
};

export const demoBuyer = {
  id: "usr_hana",
  name: "Hana Yusuf",
  email: `hana.yusuf@${brand.emailDomain}`,
  role: "buyer" as const,
};

export const sampleBuyers = [
  {
    id: "usr_farah",
    name: "Farah Ismail",
    email: `farah.ismail@${brand.emailDomain}`,
  },
  {
    id: "usr_kevin",
    name: "Kevin Lim",
    email: `kevin.lim@${brand.emailDomain}`,
  },
  {
    id: "usr_priya",
    name: "Priya Nair",
    email: `priya.nair@${brand.emailDomain}`,
  },
];
