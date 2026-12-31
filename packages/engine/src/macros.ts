import hardware from "../macros/detail.sculta?raw";
import furniture from "../macros/furniture.sculta?raw";
import landscape from "../macros/landscape.sculta?raw";
import scene from "../macros/scene.sculta?raw";
import engineering from "../macros/engineering.sculta?raw";
const definitions = [landscape, scene, engineering, hardware, furniture]
  .join("\n")
  .split("\n")
  .filter((x) => x.startsWith("def "))
  .map((line) => ({ name: line.slice(4, line.indexOf("(")), line }));
export const macroDocs = definitions
  .map((x) => x.line.split(" = ")[0])
  .join("\n");
export function expand(code: string) {
  const clean = code.replace(/"[^"\n]*"|#[^\n]*/g, "");
  const defs = definitions.filter(
    ({ name }) =>
      new RegExp("\\b" + name + "\\s*\\(").test(clean) &&
      !new RegExp("\\bdef\\s+" + name + "\\b").test(clean),
  );
  return {
    script: [...defs.map((d) => d.line), code].join("\n"),
    prefix: defs.length,
  };
}
