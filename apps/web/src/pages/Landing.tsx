import { useRef, useState } from "react";
import { Link } from "react-router";
import {
  ArrowRight,
  ArrowUpRight,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  Paperclip,
  Shuffle,
  X,
  Box,
} from "lucide-react";
import { Shell, Brand, useStart } from "@/components/Shell";
import { Button, Failure, Icon } from "@/components/ui";
import { formats, formatLabel, readImage } from "@/lib/utils";

const slides = [
  [
    "rangefinder",
    "Rangefinder",
    "A retro orange camera with a knurled lens and a textured hand grip",
  ],
  [
    "alpine-spine",
    "Alpine spine",
    "An alpine mountain ridge with a forest along its eastern slope",
  ],
  [
    "spur-pinion",
    "Spur pinion",
    "A steel spur gear with six weight relief holes and a brass hub",
  ],
];
const picks = [
  ["studio-speaker", "Studio speaker", "Product"],
  ["alpine-spine", "Alpine spine", "Landscape"],
  ["spur-pinion", "Spur pinion", "Engineering"],
  ["reading-nook", "Reading nook", "Interior"],
  ["cargo-pickup", "Cargo pickup", "Vehicle"],
  ["hill-pavilion", "Hill pavilion", "Architecture"],
  ["harbor-lantern", "Harbor lantern", "Prop"],
  ["survey-drone", "Survey drone", "Vehicle"],
];
export default function Landing() {
  const [slide, setSlide] = useState(0),
    [prompt, setPrompt] = useState(""),
    [image, setImage] = useState<string>(),
    [example, setExample] = useState(0);
  const file = useRef<HTMLInputElement>(null),
    field = useRef<HTMLTextAreaElement>(null);
  const { busy, error, start, setError } = useStart();
  const [slug, title, desc] = slides[slide];
  function submit() {
    if (!prompt.trim()) return field.current?.focus();
    void start({ prompt: prompt.trim(), image });
  }
  return (
    <Shell marketing>
      <section className="hero wrap">
        <div className="intro">
          <h1>
            Describe it.
            <br />
            <em>Shape it.</em>
          </h1>
          <p>
            Turn a prompt into an editable 3D model. Refine it by hand or in
            chat, then export a watertight solid.
          </p>
          <form
            className="prompt"
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <textarea
              aria-label="Describe your model"
              ref={field}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Describe what you want to create…"
              maxLength={6000}
              onKeyDown={(e) => {
                if (
                  e.key === "Enter" &&
                  !e.shiftKey &&
                  !e.nativeEvent.isComposing
                ) {
                  e.preventDefault();
                  submit();
                }
              }}
            />
            <div className="row">
              <input
                type="file"
                hidden
                ref={file}
                accept="image/png,image/jpeg,image/webp"
                aria-label="Reference image"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (f)
                    try {
                      setImage(await readImage(f));
                      setError(undefined);
                    } catch (err) {
                      setError(err);
                    }
                }}
              />
              {image ? (
                <button
                  className="attach"
                  type="button"
                  onClick={() => setImage(undefined)}
                >
                  <img src={image} alt="Reference" />
                  <X />
                  Remove
                </button>
              ) : (
                <button
                  type="button"
                  className="attach"
                  onClick={() => file.current?.click()}
                >
                  <Paperclip />
                  Reference
                </button>
              )}
              <Button busy={busy} type="submit" className="push">
                Create model
                <ArrowUp />
              </Button>
            </div>
          </form>
          <button
            className="inspire"
            onClick={() => {
              setPrompt(slides[example][2]);
              setExample((example + 1) % slides.length);
              field.current?.focus();
            }}
          >
            <Shuffle />
            Try an example
          </button>
          {error != null && <Failure error={error} />}
        </div>
        <div className="showcase" role="group" aria-label="Featured models">
          <div className="drawing">
            <svg className="guides" viewBox="0 0 600 480" aria-hidden="true">
              <g fill="none" stroke="currentColor" strokeWidth=".8">
                <ellipse
                  cx="300"
                  cy="249"
                  rx="302"
                  ry="139"
                  transform="rotate(-24 300 249)"
                  strokeDasharray="4 5"
                />
                <path d="M12 345 551 82M59 121l500 213" opacity=".6" />
                {[
                  [76, 101],
                  [534, 67],
                  [563, 344],
                  [36, 372],
                ].map(([x, y]) => (
                  <path key={x} d={`M${x - 5} ${y}h10m-5 -5v10`} />
                ))}
              </g>
            </svg>
            <button
              className="object"
              disabled={busy}
              aria-label={"Open " + title + " in studio"}
              onClick={() => start({ example: slug })}
            >
              <img
                key={slug}
                fetchPriority="high"
                src={"/objects/" + slug + ".webp"}
                alt={desc}
              />
            </button>
          </div>
          <div className="model-index row">
            <div className="row">
              <Box />
              <button
                className="row"
                disabled={busy}
                onClick={() => start({ example: slug })}
              >
                {title}
                <ArrowUpRight />
              </button>
            </div>
            <div className="row push">
              <Icon
                label="Previous model"
                onClick={() => setSlide((slide + 2) % 3)}
              >
                <ChevronLeft />
              </Icon>
              <span className="mono">
                0{slide + 1} <span>/ 03</span>
              </span>
              <Icon
                label="Next model"
                onClick={() => setSlide((slide + 1) % 3)}
              >
                <ChevronRight />
              </Icon>
            </div>
          </div>
        </div>
      </section>
      <section className="wrap picks">
        <div className="row between">
          <h2>From the library</h2>
          <Link to="/library" className="row textlink">
            View all models <ArrowRight />
          </Link>
        </div>
        <div className="cards">
          {picks.map(([id, name, category]) => (
            <button
              className="model-card"
              key={id}
              disabled={busy}
              onClick={() => start({ example: id })}
            >
              <div className="art">
                <img loading="lazy" src={"/objects/" + id + ".webp"} alt="" />
                <ArrowUpRight />
              </div>
              <div className="caption">
                <strong>{name}</strong>
                <small>{category}</small>
              </div>
            </button>
          ))}
        </div>
      </section>
      <section id="studio" className="wrap story">
        <div>
          <h2>After the first draft</h2>
          <p>
            Select a part and ask for a change. Review the difference before you
            accept, or adjust a dimension yourself. Every saved edit stays in
            your history.
          </p>
          <Link className="row textlink" to="/app">
            Open studio <ArrowUpRight />
          </Link>
        </div>
        <img
          src="/studio.webp"
          alt="Forgen editor showing the scene tree, selected model, live dimensions and edit composer"
          loading="lazy"
          width="1280"
          height="800"
        />
      </section>
      <section id="formats" className="wrap formats">
        <h2>Export your work</h2>
        <div>
          {formats.map((f) => (
            <span key={f}>{formatLabel(f)}</span>
          ))}
        </div>
      </section>
      <footer className="wrap row">
        <Brand />
        <Link className="push" to="/library">
          Library
        </Link>
        <Link to="/app">Studio</Link>
      </footer>
    </Shell>
  );
}
