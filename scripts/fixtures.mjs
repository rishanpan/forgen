// Offline replies for exercising the real parsing, validation and export pipeline.
export function fixture(text, entry) {
  const task = text.split("\n")[1] ?? "";
  if (task.startsWith("PLAN.")) {
    const name = entry.script.includes("landscape(")
      ? "terrain"
      : (entry.script.match(/^(\w+)\s*=\s*[a-z_]+\(/m)?.[1] ?? "body");
    const size = entry.stats.size;
    return {
      units: entry.units,
      dimensions: size,
      parts: [
        {
          name,
          bounds: [[0, 0, 0], size],
          role: entry.title,
          features: entry.tags,
        },
      ],
      materials: entry.tags,
      layout: {
        floor: entry.title,
        walls: [],
        openings: [],
        zones: entry.tags,
      },
    };
  }
  if (task.startsWith("DETAIL.") || task.startsWith("FINISH."))
    return { edits: [] };
  if (text.includes("Inspect the last image"))
    return { approved: true, edits: [], missing: [] };
  return { script: entry.script };
}
