import {
  defineTemplate,
  DETAIL_ORDER,
  type TemplateCategory,
  type InferParams,
  type Detail,
} from "./types";
import {
  ScriptBuilder,
  roundedBox,
  roundedCyl,
  torusRing,
  ellipsoid,
  scale,
  rot,
  move,
  fmt,
  mulberry32,
  type Vec3,
  type Vec2,
  lathe,
} from "./polish";
import { mat, type MaterialKey } from "./materials";

const params = {
  size: {
    type: "number",
    default: 1,
    min: 0.4,
    max: 3,
    description: "Uniform scale",
  },
  widthScale: {
    type: "number",
    default: 1,
    min: 0.72,
    max: 1.35,
    description: "Width multiplier",
  },
  depthScale: {
    type: "number",
    default: 1,
    min: 0.75,
    max: 1.3,
    description: "Depth multiplier",
  },
  heightScale: {
    type: "number",
    default: 1,
    min: 0.8,
    max: 1.5,
    description: "Height multiplier",
  },
  yaw: {
    type: "number",
    default: 0,
    min: -180,
    max: 180,
    description: "Heading in degrees",
  },
  x: {
    type: "number",
    default: 0,
    min: -500,
    max: 500,
    description: "X origin in metres",
  },
  y: {
    type: "number",
    default: 0,
    min: -500,
    max: 500,
    description: "Y origin in metres",
  },
  z: {
    type: "number",
    default: 0,
    min: -500,
    max: 500,
    description: "Z origin in metres",
  },
  seed: {
    type: "integer",
    default: 23,
    min: 1,
    max: 999999,
    description: "Deterministic pattern seed",
  },
  density: {
    type: "integer",
    default: 8,
    min: 4,
    max: 12,
    description: "Repetition density",
  },
  rounding: {
    type: "number",
    default: 1,
    min: 0.6,
    max: 1.4,
    description: "Fillet radius multiplier",
  },
  accent: {
    type: "enum",
    default: "brass",
    options: ["brass", "chrome", "emissiveAmber", "clearcoatRed", "titanium"],
    description: "Accent material",
  },
  trim: {
    type: "enum",
    default: "darkSteel",
    options: ["darkSteel", "bronze", "anodizedBlack", "chrome"],
    description: "Trim finish",
  },
  decoration: {
    type: "boolean",
    default: true,
    description: "Include decorative trim",
  },
  smoothness: {
    type: "number",
    default: 1,
    min: 0.85,
    max: 1.05,
    description: "Surface tessellation multiplier",
  },
} as const;
type Controls = InferParams<typeof params>;
export class Kit {
  readonly sb: ScriptBuilder;
  readonly q: number;
  readonly n: number;
  readonly rand: () => number;
  constructor(
    readonly p: Controls,
    detail: Detail,
    id: string,
  ) {
    this.sb = new ScriptBuilder("m", detail, id).setGroup(id);
    this.q = DETAIL_ORDER.indexOf(detail);
    this.n = Math.round([10, 16, 24, 36, 44][this.q] * p.smoothness);
    this.rand = mulberry32(p.seed);
  }
  part(name: string, m: MaterialKey, shape: string) {
    const p = this.p;
    this.sb.part(
      name,
      shape +
        scale(
          p.size * p.widthScale,
          p.size * p.depthScale,
          p.size * p.heightScale,
        ) +
        rot(0, 0, p.yaw) +
        move(p.x, p.y, p.z),
      { mat: mat(m) },
    );
  }
  box(name: string, m: MaterialKey, d: Vec3, at: Vec3, r = 0.012, a?: Vec3) {
    this.part(
      name,
      m,
      roundedBox(...d, r * this.p.rounding, 1 + this.q, {
        at,
        rot: a,
        smoothAngle: 38,
      }),
    );
  }
  ball(name: string, m: MaterialKey, d: Vec3, at: Vec3, a?: Vec3, n = this.n) {
    this.part(name, m, ellipsoid(...d, n, undefined, { at, rot: a }));
  }
  cyl(name: string, m: MaterialKey, r: number, h: number, at: Vec3, a?: Vec3) {
    this.part(
      name,
      m,
      roundedCyl(
        r,
        h,
        Math.min(r, h) * 0.09 * this.p.rounding,
        this.n,
        2 + this.q,
        { z0: -h / 2, at, rot: a },
      ),
    );
  }
  ring(name: string, m: MaterialKey, r: number, t: number, at: Vec3, a?: Vec3) {
    this.part(name, m, torusRing(r, t, this.n, 6 + 2 * this.q, { at, rot: a }));
  }
  turned(
    name: string,
    m: MaterialKey,
    profile: Vec2[],
    at: Vec3 = [0, 0, 0],
    a?: Vec3,
  ) {
    this.part(name, m, lathe(profile, this.n * 2, { at, rot: a }));
  }
  rod(name: string, m: MaterialKey, b: Vec3, t: Vec3, r: number, tip = r) {
    const x = t[0] - b[0],
      y = t[1] - b[1],
      z = t[2] - b[2],
      l = Math.hypot(x, y, z);
    this.part(
      name,
      m,
      "cone(" +
        [fmt(r), fmt(tip), fmt(l), "segs=" + this.n].join(",") +
        ") | smooth(42)" +
        rot(
          0,
          (Math.atan2(Math.hypot(x, y), z) * 180) / Math.PI,
          (Math.atan2(y, x) * 180) / Math.PI,
        ) +
        move(b[0] + x / 2, b[1] + y / 2, b[2] + z / 2),
    );
  }
}
export function asset(
  category: TemplateCategory,
  id: string,
  title: string,
  keywords: string[],
  draw: (k: Kit, p: Controls) => void,
) {
  return defineTemplate({
    category,
    id,
    title,
    keywords,
    description: title + " with individually finished, editable parts",
    unit: "m",
    params,
    estimateTris: (p, d) =>
      Math.round(
        (p.density + 12) *
          [200, 500, 1100, 2200, 3200][DETAIL_ORDER.indexOf(d)],
      ),
    generate(p, detail) {
      const k = new Kit(p, detail, id);
      draw(k, p);
      return k.sb.build();
    },
  });
}
