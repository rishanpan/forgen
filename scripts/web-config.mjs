const pattern = /^https:\/\/[a-z0-9.-]+(:[0-9]+)?$/;
function validate(value, name) {
  if (!pattern.test(value) || new URL(value).origin !== value)
    throw Error("Set " + name + " to an HTTPS origin without a trailing slash");
  return value;
}
export function clerkOrigin(key) {
  const match = /^pk_(?:test|live)_([A-Za-z0-9_-]+={0,2})$/.exec(key);
  if (match) {
    const bytes = Buffer.from(match[1], "base64url");
    const host = bytes.toString("utf8");
    if (
      bytes.toString("base64url") === match[1].replace(/=+$/, "") &&
      /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}\$$/.test(host)
    )
      return "https://" + host.slice(0, -1);
  }
  throw Error(
    "Invalid VITE_CLERK_PUBLISHABLE_KEY. Use the full pk_test_ or pk_live_ key.",
  );
}
export function webConfig(env, required = false) {
  const api = env.VITE_API_URL || "",
    key = env.VITE_CLERK_PUBLISHABLE_KEY || "";
  const site =
    validate(
      (env.VITE_SITE_URL || "https://forgen-studio.netlify.app").replace(
        /\/$/,
        "",
      ),
      "VITE_SITE_URL",
    ) + "/";
  if (required || (api && !/^http:\/\/localhost(:\d+)?$/.test(api)))
    validate(api, "VITE_API_URL");
  const clerk = key || required ? clerkOrigin(key) : "";
  const challenge = clerk ? "https://challenges.cloudflare.com" : "";
  // Clerk's abuse and fraud protection, which Google sign-up checks before
  // leaving for Google. Its hosts can answer on ports other than 443.
  const protect = clerk ? "https://*.protect.clerk.com" : "";
  const directive = (...items) => items.filter(Boolean).join(" ");
  const csp = [
    "default-src 'self'",
    "media-src 'self' blob:",
    directive(
      "script-src 'self' 'wasm-unsafe-eval'",
      clerk,
      challenge,
      protect,
    ),
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self' data:",
    directive(
      "img-src 'self' blob: data:",
      api,
      clerk && "https://img.clerk.com",
    ),
    directive(
      "connect-src 'self' blob: data:",
      api,
      clerk,
      protect && protect + ":*",
      "https://dl.polyhaven.org",
    ),
    directive("frame-src", clerk || "'none'", challenge, protect),
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
  ].join("; ");
  function page(html) {
    for (const [attribute, value] of [
      ['name="forgen-api"', api],
      ['name="forgen-clerk"', key],
      ['property="og:url"', site],
    ]) {
      const re = new RegExp("(<meta " + attribute + ' content=")[^"]*"');
      if (!re.test(html)) throw Error("Unexpected frontend metadata");
      html = html.replace(re, (_, prefix) => prefix + value + '"');
    }
    return html;
  }
  return { csp, page };
}
