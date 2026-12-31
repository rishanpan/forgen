import { useEffect, useState, type ImgHTMLAttributes } from "react";
import { request } from "@/lib/api";
import { useSession } from "@/lib/session";
type Entry = { refs: number; url: Promise<string>; abort: AbortController };
const images = new Map<string, Entry>();
export function Preview({
  path,
  ...props
}: Omit<ImgHTMLAttributes<HTMLImageElement>, "src" | "crossOrigin"> & {
  path: string;
}) {
  const owner = useSession().data?.id;
  const key =
    (path.startsWith("/api/library/") ? "public" : owner) + ":" + path;
  const [image, set] = useState<{ key: string; src: string }>();
  useEffect(() => {
    let entry = images.get(key);
    if (!entry) {
      const abort = new AbortController();
      const url = request(path, undefined, "GET", abort.signal)
        .then((r) => r.blob())
        .then((blob) => URL.createObjectURL(blob));
      entry = { refs: 0, url, abort };
      images.set(key, entry);
    }
    entry.refs++;
    let active = true;
    void entry.url.then(
      (src) => {
        if (active) set({ key, src });
      },
      () => {
        if (active) set(undefined);
      },
    );
    return () => {
      active = false;
      if (!--entry.refs) {
        images.delete(key);
        entry.abort.abort();
        void entry.url.then(
          (src) => URL.revokeObjectURL(src),
          () => undefined,
        );
      }
    };
  }, [key, path]);
  return <img {...props} src={image?.key === key ? image.src : undefined} />;
}
