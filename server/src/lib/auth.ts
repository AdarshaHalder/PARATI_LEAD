import crypto from "crypto";
import type { RequestHandler } from "express";

const same = (a: string, b: string) => {
  const x = crypto.createHash("sha256").update(a).digest();
  const y = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(x, y);
};

/**
 * HTTP Basic auth for the whole app (any user name, this password). The browser shows its own
 * login prompt once and then sends the credentials with every page load and API call.
 * /api/health stays open so the host's health checks pass.
 */
export function basicAuth(password: string): RequestHandler {
  return (req, res, next) => {
    if (req.path === "/api/health") return next();
    const [scheme, encoded] = (req.headers.authorization ?? "").split(" ");
    if (scheme === "Basic" && encoded) {
      const given = Buffer.from(encoded, "base64").toString("utf8");
      const pass = given.slice(given.indexOf(":") + 1);
      if (same(pass, password)) return next();
    }
    res.set("WWW-Authenticate", 'Basic realm="Lead finder", charset="UTF-8"').status(401).send("Password required");
  };
}
