import { createPrivateKey, createPublicKey, createSign, generateKeyPairSync, type KeyObject } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export type SigningKeys = {
  privateKey: KeyObject;
  kid: string;
  jwks: { keys: Array<Record<string, string>> };
};

const KID = "demo-realty-1";

export function loadKeys(dataDirectory: string): SigningKeys {
  mkdirSync(dataDirectory, { recursive: true });
  const path = join(dataDirectory, "jwt-private.pem");
  let privateKey: KeyObject;
  if (existsSync(path)) {
    privateKey = createPrivateKey(readFileSync(path));
  } else {
    const generated = generateKeyPairSync("rsa", { modulusLength: 2048 });
    privateKey = generated.privateKey;
    writeFileSync(path, privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
  }
  const jwk = createPublicKey(privateKey).export({ format: "jwk" });
  return {
    privateKey,
    kid: KID,
    jwks: {
      keys: [
        {
          kty: String(jwk.kty),
          n: String(jwk.n),
          e: String(jwk.e),
          alg: "RS256",
          use: "sig",
          kid: KID,
        },
      ],
    },
  };
}

export function signIdToken(privateKey: KeyObject, kid: string, payload: Record<string, unknown>): string {
  const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT", kid }));
  const body = base64url(JSON.stringify(payload));
  const data = `${header}.${body}`;
  const signature = createSign("RSA-SHA256").update(data).sign(privateKey);
  return `${data}.${base64url(signature)}`;
}

function base64url(input: string | Buffer): string {
  const buffer = typeof input === "string" ? Buffer.from(input) : input;
  return buffer.toString("base64url");
}
