import { useReferences } from "@/components/References";
import { useRef, useState, useEffect } from "react";
import {
  ArrowUp,
  ChevronDown,
  X,
  Check,
  LoaderCircle,
  MessagesSquare,
} from "lucide-react";
import { Failure } from "@/components/ui";
import { types } from "@/lib/utils";
import type { Start } from "@/lib/api";
import { DetailSelect } from "@/components/Detail";
import { levels, type Detail, type Stage } from "@forgen/shared";
export type Turn = {
  text: string;
  part?: string;
  steps: Stage[];
  percent?: number;
  etaSeconds?: number;
  result?: string;
};
interface Props {
  level: Detail;
  landscape?: boolean;
  cancel?: () => void;
  qualityToggle?: () => void;
  full: boolean;
  initialPrompt: string;
  turns: Turn[];
  empty: boolean;
  selected: string;
  send: (start: Start) => void;
  busy: boolean;
  blocked: boolean;
  review?: () => void;
  clear: () => void;
}
export function Composer({
  level,
  landscape,
  cancel,
  qualityToggle,
  full,
  initialPrompt,
  turns,
  empty,
  selected,
  send,
  busy,
  blocked,
  review,
  clear,
}: Props) {
  const [detail, change] = useState(level);
  useEffect(() => change(level), [level]);
  const [prompt, setPrompt] = useState(initialPrompt),
    [category, choose] = useState(types[0]),
    [error, fail] = useState<unknown>(),
    [expanded, toggle] = useState(false);
  const refs = useReferences(fail),
    log = useRef<HTMLDivElement>(null);
  const latest = turns.at(-1);
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [expanded, turns]);
  function submit() {
    if (!prompt.trim() || blocked || busy || refs.reading) return;
    send({
      prompt: prompt.trim(),
      detail,
      category: empty ? category : undefined,
      images: refs.images,
    });
    setPrompt("");
    refs.clear();
    toggle(true);
  }
  return (
    <div className={"composer " + (empty ? "starter" : "")}>
      {empty && !turns.length && <h2>What would you like to build?</h2>}
      {latest && (
        <div className="thread">
          {busy && (
            <div className="live-run">
              <div className="row between">
                <strong>{latest.steps.at(-1) ?? "Preparing"}</strong>
                <span>
                  {latest.percent ?? 0}% ·{" "}
                  {latest.etaSeconds
                    ? latest.etaSeconds > 60
                      ? Math.ceil(latest.etaSeconds / 60) + " min left"
                      : latest.etaSeconds + " s left"
                    : "Estimating…"}
                </span>
              </div>
              <progress
                aria-label="Model progress"
                max={100}
                value={latest.percent ?? 0}
              />
            </div>
          )}
          <button
            className="row between"
            aria-expanded={expanded}
            onClick={() => toggle(!expanded)}
          >
            <span className="row">
              <MessagesSquare />{" "}
              {busy ? "Steps" : (latest.result ?? "Edit history")}
            </span>
            <ChevronDown />
          </button>
          {expanded && (
            <div role="log" ref={log} className="scroll">
              {turns.map((turn, i) => (
                <div key={i}>
                  <p>
                    {turn.part && <b>{turn.part} · </b>}
                    {turn.text}
                  </p>
                  <div className="steps">
                    {turn.steps.map((name, j) => (
                      <span className="row" key={j}>
                        {busy &&
                        turn === latest &&
                        j === turn.steps.length - 1 ? (
                          <LoaderCircle className="spin" />
                        ) : (
                          <Check />
                        )}
                        {name}
                      </span>
                    ))}
                  </div>
                  {turn.result && <small>{turn.result}</small>}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
      {review && (
        <button className="review-link" onClick={review}>
          Review pending edit →
        </button>
      )}
      <form
        {...refs.handlers}
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        {selected && !empty && (
          <button
            type="button"
            className="chosen-chip row"
            onClick={clear}
            aria-label={"Clear part selection · " + selected}
          >
            {selected}
            <X />
          </button>
        )}
        <div className="row">
          <textarea
            id="chat-input"
            rows={empty ? 2 : 1}
            maxLength={6000}
            aria-label={empty ? "Model prompt" : "Edit instruction"}
            placeholder={
              empty
                ? "Describe what you want to create…"
                : selected
                  ? "Describe a change to this part…"
                  : "Ask for a change…"
            }
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (
                e.key === "Enter" &&
                !e.nativeEvent.isComposing &&
                !e.shiftKey
              ) {
                e.preventDefault();
                submit();
              }
            }}
          />
          {!empty && (
            <button
              className="send"
              disabled={!prompt.trim() || busy || blocked}
              aria-label="Send edit"
            >
              <ArrowUp />
            </button>
          )}
        </div>
        <div className="build-options">
          <DetailSelect
            landscape={empty ? category === "Landscape" : landscape}
            value={detail}
            onChange={change}
            disabled={blocked}
          />
          {cancel ? (
            <button type="button" onClick={cancel}>
              Cancel
            </button>
          ) : (
            !empty &&
            level !== "extreme" &&
            (level !== "ultra" || landscape) && (
              <button
                type="button"
                disabled={blocked}
                onClick={() =>
                  send({
                    prompt:
                      "Add detail while preserving the dimensions and existing parts.",
                    detail:
                      levels[
                        Math.max(
                          levels.indexOf(level) + 1,
                          levels.indexOf(detail),
                        )
                      ],
                  })
                }
              >
                Add detail
              </button>
            )
          )}
          {qualityToggle && (
            <button
              type="button"
              aria-pressed={full}
              disabled={blocked}
              onClick={qualityToggle}
            >
              Full quality
            </button>
          )}
        </div>
        {!busy && refs.controls}
        {empty && (
          <div className="row categories">
            {types.map((t) => (
              <button
                type="button"
                aria-pressed={category === t}
                key={t}
                onClick={() => {
                  choose(t);
                  if (t !== "Landscape" && detail === "extreme")
                    change("ultra");
                }}
              >
                {t}
              </button>
            ))}
            <button
              className="send push"
              disabled={!prompt.trim() || busy || blocked}
              aria-label="Generate model"
            >
              <ArrowUp />
            </button>
          </div>
        )}
        {!!error && <Failure error={error} />}
      </form>
    </div>
  );
}
