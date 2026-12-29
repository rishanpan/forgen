import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
export const cn = (...values: ClassValue[]) => twMerge(clsx(values));
export const message = (e: unknown) =>
  e instanceof Error ? e.message : "Something went wrong. Try again.";
export const pretty = (s: string) =>
  s.replace(/[-_]/g, " ").replace(/^./, (s) => s.toUpperCase());
export const time = (date: number) =>
  new Date(date).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
export const num = (v: number) =>
  v.toLocaleString("en-US", { maximumFractionDigits: 3 });
export const money = (v: number) =>
  "$" + v.toFixed(v !== 0 && v < 0.01 ? 6 : 2);
export const types = ["Model", "Space", "Landscape", "Engineering part"];
export const formats = [
  "glb",
  "gltf",
  "stl",
  "obj",
  "3mf",
  "step",
  "ply",
  "usdz",
  "svg",
  "png",
] as const;
export const formatLabel = (f: string) =>
  f === "gltf" ? "glTF" : f === "svg" ? "SVG drawing" : f.toUpperCase();
export async function readImage(file: File) {
  if (
    !["image/png", "image/webp", "image/jpeg"].includes(file.type) ||
    file.size > 2097152
  )
    throw Error("Choose a PNG, JPEG or WebP up to 2 MiB.");
  return new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onerror = () => reject(Error("Could not read this file."));
    r.onload = () => resolve(String(r.result));
    r.readAsDataURL(file);
  });
}
