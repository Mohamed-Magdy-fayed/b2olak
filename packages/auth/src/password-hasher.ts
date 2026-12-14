import "server-only";

import crypto from "node:crypto";

/** scrypt password hashing — ported from the reference app. */

export function hashPassword(password: string, salt: string): Promise<string> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password.normalize(), salt, 64, (error, hash) => {
      if (error) reject(error);

      resolve(hash.toString("hex").normalize());
    });
  });
}

export async function comparePasswords({
  password,
  salt,
  hashedPassword,
}: {
  password: string;
  salt: string;
  hashedPassword: string;
}) {
  const inputHashedPassword = await hashPassword(password, salt);
  const input = Buffer.from(inputHashedPassword, "hex");
  const stored = Buffer.from(hashedPassword, "hex");

  // timingSafeEqual throws on unequal lengths; a malformed stored hash must
  // fail the sign-in, not crash the page.
  if (input.length !== stored.length) return false;

  return crypto.timingSafeEqual(input, stored);
}

export function generateSalt() {
  return crypto.randomBytes(16).toString("hex").normalize();
}
