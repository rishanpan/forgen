import { Images, X } from "lucide-react";
import { useRef, useState, type ClipboardEvent, type DragEvent } from "react";
import { readImage } from "@/lib/utils";
import "./references.css";
export function useReferences(fail: (error: unknown) => void) {
  const input = useRef<HTMLInputElement>(null);
  const [images, set] = useState<string[]>([]);
  const [hover, drag] = useState(false);
  const [reading, pending] = useState(false);
  async function add(list: FileList) {
    const files = Array.from(list);
    if (!files.length || reading) return;
    pending(true);
    try {
      if (images.length + files.length > 4)
        throw Error("Choose up to four reference images.");
      const values = await Promise.all(files.map(readImage));
      set((old) => [...old, ...values].slice(0, 4));
      fail(undefined);
    } catch (error) {
      fail(error);
    } finally {
      pending(false);
    }
  }
  const handlers = {
    onPaste: (e: ClipboardEvent) => {
      if (e.clipboardData.files.length) {
        e.preventDefault();
        void add(e.clipboardData.files);
      }
    },
    onDragOver: (e: DragEvent) => {
      if (e.dataTransfer.types.includes("Files")) {
        e.preventDefault();
        drag(true);
      }
    },
    onDragLeave: (e: DragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null))
        drag(false);
    },
    onDrop: (e: DragEvent) => {
      if (e.dataTransfer.files.length) {
        e.preventDefault();
        drag(false);
        void add(e.dataTransfer.files);
      }
    },
  };
  const controls = (
    <div className={"reference-files" + (hover ? " accepting" : "")}>
      <input
        ref={input}
        type="file"
        hidden
        multiple
        accept="image/png,image/jpeg,image/webp"
        aria-label="Reference image"
        onChange={(e) => {
          if (e.target.files) void add(e.target.files);
          e.target.value = "";
        }}
      />
      {images.map((url, i) => (
        <button
          key={i}
          className="ref-thumb"
          type="button"
          aria-label={"Remove reference " + (i + 1)}
          onClick={() => set((old) => old.filter((_, j) => j !== i))}
        >
          <img alt={"Reference " + (i + 1)} src={url} />
          <X size={13} />
        </button>
      ))}
      {images.length < 4 && (
        <button
          className="add-ref"
          type="button"
          disabled={reading}
          onClick={() => input.current?.click()}
        >
          <Images size={16} />
          {hover
            ? "Drop here"
            : reading
              ? "Reading…"
              : images.length
                ? "Add"
                : "References"}
        </button>
      )}
      {!images.length && <span>Drop or paste</span>}
    </div>
  );
  return { images, reading, handlers, controls, clear: () => set([]) };
}
