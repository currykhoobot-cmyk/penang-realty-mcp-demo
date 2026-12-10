import { dirname } from "node:path";
import { brand } from "./brand.js";
import { loadConfig } from "./config.js";
import { openRepository } from "./db.js";
import { loadKeys } from "./keys.js";
import { createApp } from "./server.js";

const config = loadConfig();
const repo = openRepository(config.databasePath, {
  adminPassword: config.adminPassword,
  buyerPassword: config.demoBuyerPassword,
  sessionSecret: config.sessionSecret,
});
const keys = loadKeys(dirname(config.databasePath));
const app = createApp(repo, keys, config);

app.listen(config.port, "0.0.0.0", () => {
  const origin = config.publicBaseUrl || `http://127.0.0.1:${config.port}`;
  console.log(`${brand.name}`);
  console.log(`  Site     ${origin}`);
  console.log(`  MCP      ${origin}/mcp`);
  console.log(`  Connect  ${origin}/connect`);
  console.log(`  ${repo.listingCount()} fictional listings in ${config.databasePath}`);
});
