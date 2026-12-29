import { useRef, useState, useEffect } from "react";
import {
  ArrowUp,
  ChevronDown,
  Paperclip,
  X,
  Check,
  LoaderCircle,
  MessagesSquare,
} from "lucide-react";
import { Icon, Failure } from "@/components/ui";
import { readImage, types } from "@/lib/utils";
import type { Start } from "@/lib/api";
import type { Stage } from "@forgen/shared";
export type Turn = {
  text: string;
  part?: string;
  steps: Stage[];
  result?: string;
};
interface Props {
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
  const [prompt, setPrompt] = useState(initialPrompt),
    [category, choose] = useState(types[0]),
    [image, attach] = useState<string>(),
    [error, fail] = useState<unknown>(),
    [expanded, toggle] = useState(false);
  const file = useRef<HTMLInputElement>(null),
    log = useRef<HTMLDivElement>(null);
  const latest = turns.at(-1);
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [expanded, turns]);
  function submit() {
    if (!prompt.trim() || blocked || busy) return;
    send({
      prompt: prompt.trim(),
      category: empty ? category : undefined,
      image: empty ? image : undefined,
    });
    setPrompt("");
    attach(undefined);
    toggle(true);
  }
  return (
    <div className={"composer " + (empty ? "starter" : "")}>
      {empty && !turns.length && <h2>What would you like to build?</h2>}
      {latest && (
        <div className="thread">
          <button
            className="row between"
            aria-expanded={expanded}
            onClick={() => toggle(!expanded)}
          >
            <span className="row">
              <MessagesSquare />{" "}
              {busy
                ? (latest.steps.at(-1) ?? "Working")
                : (latest.result ?? "Edit history")}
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
        {empty && (
          <div className="row categories">
            {types.map((t) => (
              <button
                type="button"
                aria-pressed={category === t}
                key={t}
                onClick={() => choose(t)}
              >
                {t}
              </button>
            ))}
            <input
              type="file"
              ref={file}
              hidden
              aria-label="Reference image"
              accept="image/png,image/jpeg,image/webp"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f)
                  try {
                    attach(await readImage(f));
                    fail(undefined);
                  } catch (e) {
                    fail(e);
                  }
              }}
            />
            {image ? (
              <button
                type="button"
                className="attach"
                onClick={() => attach(undefined)}
              >
                <img alt="Reference" src={image} />
                <X />
              </button>
            ) : (
              <Icon
                label="Attach reference image"
                onClick={() => file.current?.click()}
              >
                <Paperclip />
              </Icon>
            )}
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
