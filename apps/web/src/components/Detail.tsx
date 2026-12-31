import { levels, quality, type Detail } from "@forgen/shared";
export function DetailSelect({
  value,
  onChange,
  landscape = false,
  disabled = false,
}: {
  value: Detail;
  onChange: (level: Detail) => void;
  disabled?: boolean;
  landscape?: boolean;
}) {
  return (
    <select
      className="quality-select"
      aria-label="Detail level"
      disabled={disabled}
      value={value}
      onChange={(e) => onChange(e.target.value as Detail)}
    >
      {levels
        .filter((v) => v !== "extreme" || landscape || value === "extreme")
        .map((level) => {
          const { label, cost, seconds } = quality[level];
          return (
            <option key={level} value={level}>
              {label} · ~${cost} ·{" "}
              {seconds < 60 ? seconds + "s" : seconds / 60 + " min"}
            </option>
          );
        })}
    </select>
  );
}
