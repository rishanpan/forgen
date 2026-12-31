import { unzlibSync } from "fflate";
import library from "./templates/bases.json";

// Only packed OBJ surfaces with fixed local identifiers are addressable.
// No caller-supplied file name, path or URL ever reaches the WASM asset store.
export function sculptReader(
  register: (key: string, bytes: Uint8Array) => void,
) {
  const seen = new Set<string>();
  let uses = 0;
  return (line: string) =>
    line.replace(/\bsculpt\("([a-z]+[LMH])"\)/g, (_, id: string) => {
      if (!Object.hasOwn(library, id) || ++uses > 48)
        throw Error("Unknown sculpt or scene asset limit exceeded");
      const key = "base_" + id + ".obj";
      if (!seen.has(id)) {
        seen.add(id);
        const binary = atob(library[id as keyof typeof library]);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i);
        register(key, unzlibSync(bytes));
      }
      return 'load("' + key + '")';
    });
}
