import { generateKeyPairSync, sign, randomUUID } from "node:crypto";

// Isolated processes use fresh keys. Only the public half reaches the service.
export function localIssuer(origin = "https://forgen-studio.netlify.app") {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });
  const issuer = "https://identity.example.org";
  const encode = (value) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  return {
    env: {
      CLERK_ISSUER: issuer,
      CLERK_JWT_KEY: publicKey
        .export({ type: "spki", format: "pem" })
        .toString(),
    },
    token(subject, overrides = {}, typ = "JWT") {
      const now = Math.floor(Date.now() / 1000);
      const input =
        encode({
          alg: "RS256",
          typ,
          cat: "cl_B7d4PD111AAA",
          kid: "local",
        }) +
        "." +
        encode({
          iss: issuer,
          sub: subject,
          sid: "sess_local",
          azp: origin,
          iat: now,
          nbf: now - 2,
          exp: now + 60,
          jti: randomUUID(),
          ...overrides,
        });
      return (
        input +
        "." +
        sign("RSA-SHA256", Buffer.from(input), privateKey).toString("base64url")
      );
    },
  };
}
export async function localUser(id) {
  return {
    id,
    primaryEmailAddressId: "main",
    emailAddresses: [
      {
        id: "main",
        emailAddress: id + "@example.org",
        verification: { status: "verified" },
      },
    ],
  };
}
