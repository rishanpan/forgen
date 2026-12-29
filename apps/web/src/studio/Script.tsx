import * as monaco from "monaco-editor/esm/vs/editor/editor.api.js";
import EditorWorker from "monaco-editor/esm/vs/editor/editor.worker?worker";
import { useEffect, useRef } from "react";
import { Play } from "lucide-react";
import { Button } from "@/components/ui";
Object.assign(self, {
  MonacoEnvironment: { getWorker: () => new EditorWorker() },
});
monaco.languages.register({ id: "sculta" });
monaco.languages.setMonarchTokensProvider("sculta", {
  tokenizer: {
    root: [
      [/#.*$/, "comment"],
      [/"[^"]*"/, "string"],
      [/\b(def|if|else|for|in|and|or|not|true|false)\b/, "keyword"],
      [/[a-zA-Z_]\w*(?=\s*\()/, "function"],
      [/\b\d+(\.\d*)?([Ee][+-]?\d+)?/, "number"],
      [/[|=+*/-]/, "operator"],
    ],
  },
});
monaco.editor.defineTheme("forgen", {
  base: "vs-dark",
  inherit: true,
  rules: [
    { token: "function", foreground: "F4B489" },
    { token: "string", foreground: "ADC894" },
    { token: "number", foreground: "F4D08E" },
    { token: "comment", foreground: "A4A69A" },
    { token: "keyword", foreground: "E0874F" },
  ],
  colors: {
    "editor.background": "#121311",
    "editor.foreground": "#F2F0E9",
    "editorLineNumber.foreground": "#92948B",
    "editorCursor.foreground": "#E0874F",
  },
});
type Props = {
  draft: string;
  code: string;
  setDraft: (value: string) => void;
  busy: boolean;
  apply: () => void;
  error?: string;
};
export default function Script(props: Props) {
  const host = useRef<HTMLDivElement>(null),
    editor = useRef<monaco.editor.IStandaloneCodeEditor | null>(null),
    current = useRef(props);
  current.current = props;
  useEffect(() => {
    const ed = monaco.editor.create(host.current!, {
      value: current.current.draft,
      language: "sculta",
      theme: "forgen",
      automaticLayout: true,
      minimap: { enabled: false },
      fontFamily: "Geist Mono",
      fontSize: 13,
      lineNumbersMinChars: 3,
      folding: false,
      wordWrap: "on",
      tabSize: 2,
      scrollBeyondLastLine: false,
      ariaLabel: "Sculta-Pipe script",
      padding: { top: 14 },
    });
    editor.current = ed;
    ed.onDidChangeModelContent(() => current.current.setDraft(ed.getValue()));
    ed.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => {
      if (!current.current.busy) current.current.apply();
    });
    return () => {
      const model = ed.getModel();
      ed.dispose();
      model?.dispose();
      editor.current = null;
    };
  }, []);
  useEffect(() => {
    const ed = editor.current;
    if (!ed) return;
    if (ed.getValue() !== props.draft) ed.setValue(props.draft);
    ed.updateOptions({ readOnly: props.busy });
    const model = ed.getModel()!,
      line = Math.min(
        model.getLineCount(),
        Number(props.error?.match(/line (\d+)/)?.[1] ?? 1),
      );
    monaco.editor.setModelMarkers(
      model,
      "sculta",
      props.error
        ? [
            {
              message: props.error,
              startLineNumber: line,
              endLineNumber: line,
              startColumn: 1,
              endColumn: model.getLineMaxColumn(line),
              severity: monaco.MarkerSeverity.Error,
            },
          ]
        : [],
    );
    if (props.error) ed.revealLineInCenter(line);
  }, [props.draft, props.error, props.busy]);
  return (
    <div className="script">
      <div className="script-host" ref={host} />
      {props.error && <p role="alert">{props.error}</p>}
      <div className="row end">
        <Button
          variant="secondary"
          disabled={props.busy || props.code === props.draft}
          onClick={() => props.setDraft(props.code)}
        >
          Discard
        </Button>
        <Button
          busy={props.busy}
          disabled={!props.draft.trim() || props.code === props.draft}
          onClick={props.apply}
        >
          <Play />
          Apply script
        </Button>
      </div>
    </div>
  );
}
