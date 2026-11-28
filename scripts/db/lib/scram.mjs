// SCRAM-SHA-256 verifier (RFC 5802 / 7677) so a role password can be set WITHOUT sending the plaintext
// password through the SQL Editor (whose query history may retain it). PostgreSQL accepts a
// pre-hashed secret of the form SCRAM-SHA-256$<iterations>:<salt>$<StoredKey>:<ServerKey>.

import { createHash, createHmac, pbkdf2Sync, randomBytes } from "node:crypto";

const hmac = (key, data) => createHmac("sha256", key).update(data).digest();
const sha256 = (data) => createHash("sha256").update(data).digest();

export function scramKeys(password, salt, iterations) {
  const salted = pbkdf2Sync(
    Buffer.from(password.normalize("NFKC"), "utf8"),
    salt,
    iterations,
    32,
    "sha256",
  );
  const clientKey = hmac(salted, "Client Key");
  return { clientKey, storedKey: sha256(clientKey), serverKey: hmac(salted, "Server Key") };
}

/** Builds the verifier string. Pass a salt only in tests. */
export function scramVerifier(password, { salt = randomBytes(16), iterations = 4096 } = {}) {
  if (typeof password !== "string" || password.length < 24) throw new Error("password too short");
  const { storedKey, serverKey } = scramKeys(password, salt, iterations);
  return `SCRAM-SHA-256$${iterations}:${salt.toString("base64")}$${storedKey.toString("base64")}:${serverKey.toString("base64")}`;
}

/** Client proof per RFC 5802, used only to validate this implementation against the RFC 7677 vector. */
export function scramClientProof(password, salt, iterations, authMessage) {
  const { clientKey, storedKey } = scramKeys(password, salt, iterations);
  const signature = hmac(storedKey, authMessage);
  return Buffer.from(clientKey.map((b, i) => b ^ signature[i]));
}

export function generatePassword() {
  return randomBytes(32).toString("base64url");
}
