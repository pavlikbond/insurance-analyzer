import { Suspense, lazy } from "react";
import type { ReviewEditorProps } from "./ReviewEditorImpl";

// The editor library is only downloaded by staff who open a review
const Editor = lazy(() => import("./ReviewEditorImpl"));

/**
 * Formatting editor whose value is a markdown string. Changing `value` from outside (e.g. appending the AI draft)
 * replaces the text as one undoable step. Mount it only once the stored value has loaded.
 */
export function ReviewEditor(props: ReviewEditorProps) {
  return (
    <Suspense fallback={<div className="min-h-[420px] rounded-md border p-4 text-sm">Loading editor...</div>}>
      <Editor {...props} />
    </Suspense>
  );
}
