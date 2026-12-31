import {
  createHmac,
  timingSafeEqual,
  randomBytes,
  randomUUID,
} from "node:crypto";
import {
  readFileSync,
  writeFileSync,
  existsSync,
  createReadStream,
} from "node:fs";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import type { Context, Models } from "../models";
import type { Config } from "../config";
import { missing } from "../config";
import { rate } from "../limits";
import { audit } from "./access";

export const lifetime = 900000;
export function signedLinks(app: FastifyInstance, models: Models, c: Config) {
  const { db } = models;
  const path = join(c.DATA_DIR, ".mcp-signing-key");
  if (!existsSync(path))
    writeFileSync(path, randomBytes(32), { flag: "wx", mode: 0o600 });
  const key = readFileSync(path);
  if (key.length !== 32) throw Error("Invalid signing key");
  function sign(id: string, expires: number) {
    return createHmac("sha256", key)
      .update(c.PUBLIC_API_URL + "/files/" + id + "." + expires)
      .digest("base64url");
  }
  app.get("/files/:grant", async (req, res) => {
    res
      .header("Cache-Control", "private, no-store")
      .header("Referrer-Policy", "no-referrer");
    const { grant } = req.params as { grant: string };
    const match = /^([\da-f-]{36})\.(\d{13})\.([\w-]{43})$/.exec(grant);
    if (!match) return missing();
    const [, id, stamp, sig] = match,
      expires = Number(stamp);
    if (
      expires <= Date.now() ||
      !timingSafeEqual(Buffer.from(sign(id, expires)), Buffer.from(sig))
    )
      return missing();
    const row = db
      .prepare(
        "SELECT owner,projectId,asset,format FROM mcp_links WHERE id=? AND expires=?",
      )
      .get(id, expires) as
      (Context & { asset: string; format: string }) | undefined;
    if (!row) return missing();
    const file = models.file(row, row.asset, row.format);
    if (!existsSync(file)) return missing();
    rate(db, "api:" + row.owner, c.REQUESTS_PER_MINUTE);
    audit(
      db,
      { owner: row.owner, actor: "signed" },
      "file." + row.format,
      "ok",
    );
    const image = row.format === "png";
    return res
      .header(
        "Content-Disposition",
        (image ? "inline" : "attachment") +
          '; filename="forgen.' +
          row.format +
          '"',
      )
      .type(
        image
          ? "image/png"
          : row.format === "glb"
            ? "model/gltf-binary"
            : row.format === "zip"
              ? "application/zip"
              : "application/octet-stream",
      )
      .send(createReadStream(file));
  });
  return (ctx: Context, asset: string, format: string) => {
    const expires = Date.now() + lifetime,
      id = randomUUID();
    db.prepare("INSERT INTO mcp_links VALUES(?,?,?,?,?,?)").run(
      id,
      ctx.owner,
      ctx.projectId,
      asset,
      format,
      expires,
    );
    return {
      url:
        c.PUBLIC_API_URL +
        "/files/" +
        id +
        "." +
        expires +
        "." +
        sign(id, expires),
      expiresAt: new Date(expires).toISOString(),
    };
  };
}
