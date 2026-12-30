import { useRef, useState } from "react";
import { FileText, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useAddDocument, useDeleteDocument } from "@/hooks/useCases";
import { acceptPdfs, MAX_DOCUMENTS } from "@/lib/documents";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { CaseDocument, CaseDetails } from "@/types/case";

/** Links to the files of a case. `action` adds something after each one. */
export function DocumentList<T extends CaseDocument>({
  documents,
  action,
}: {
  documents: T[];
  action?: (document: T) => React.ReactNode;
}) {
  return (
    <ul className="divide-y">
      {documents.map((document) => (
        <li key={document.id} className="flex items-center justify-between gap-3 py-2">
          <div className="flex min-w-0 items-start gap-2">
            <FileText className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
            <div className="min-w-0">
              {document.url ? (
                <a
                  href={document.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-medium text-primary [overflow-wrap:anywhere] hover:underline"
                >
                  {document.name}
                </a>
              ) : (
                <span className="font-medium [overflow-wrap:anywhere]">{document.name}</span>
              )}
              <p className="text-xs text-muted-foreground">
                Added {new Date(document.uploadedAt).toLocaleDateString()} · {(document.fileSize / 1024 / 1024).toFixed(2)} MB
              </p>
            </div>
          </div>
          {action?.(document)}
        </li>
      ))}
    </ul>
  );
}

/** The customer's documents, which they can delete unless a paid review still needs them. */
export function CaseDocuments({ item }: { item: CaseDetails }) {
  const [toDelete, setToDelete] = useState<CaseDocument | null>(null);
  const deleteDocument = useDeleteDocument();
  const addDocument = useAddDocument();
  const [isAdding, setIsAdding] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const canDelete = item.review?.status !== "queued" && item.review?.status !== "in_progress";
  const cancelsReview = item.documents.length === 1 && item.review?.status === "pending";

  const handleAdd = async (files: File[]) => {
    const accepted = acceptPdfs(files, MAX_DOCUMENTS - item.documents.length);
    if (accepted.length === 0) return;
    setIsAdding(true);
    let added = 0;
    try {
      for (const file of accepted) {
        await addDocument.mutateAsync({ caseId: item.id, file });
        added++;
      }
      toast.success(added === 1 ? "Document added" : `${added} documents added`);
    } catch (error) {
      const reason = error instanceof Error ? error.message : "Failed to upload the document";
      toast.error(added > 0 ? `Only ${added} of ${accepted.length} documents were added. ${reason}` : reason);
    } finally {
      setIsAdding(false);
    }
  };

  const handleDelete = async () => {
    if (!toDelete) return;
    try {
      await deleteDocument.mutateAsync({ caseId: item.id, documentId: toDelete.id });
      toast.success("Document deleted");
      setToDelete(null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to delete the document");
    }
  };

  return (
    <>
      {item.documents.length === 0 ? (
        <p className="text-muted-foreground">The documents of this case were deleted.</p>
      ) : (
        <DocumentList
          documents={item.documents}
          action={
            canDelete
              ? (document) => (
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`Delete ${document.name}`}
                    onClick={() => setToDelete(document)}
                    className="hover:bg-destructive/10 hover:text-destructive"
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                )
              : undefined
          }
        />
      )}

      {item.canAddDocuments && (
        <div>
          <input
            ref={inputRef}
            type="file"
            accept="application/pdf,.pdf"
            multiple
            className="hidden"
            aria-label="Add documents"
            onChange={(e) => {
              const files = [...(e.target.files ?? [])];
              e.target.value = ""; // so the same file can be chosen again
              handleAdd(files);
            }}
          />
          <Button variant="outline" size="sm" disabled={isAdding} onClick={() => inputRef.current?.click()}>
            <Plus className="mr-2 h-4 w-4" />
            {isAdding ? "Uploading..." : "Add documents"}
          </Button>
          <p className="mt-1 text-xs text-muted-foreground">PDF files only, max 10MB each</p>
        </div>
      )}

      <Dialog open={!!toDelete} onOpenChange={(open) => !open && setToDelete(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete this document?</DialogTitle>
            <DialogDescription className="[overflow-wrap:anywhere]">
              This permanently deletes {toDelete?.name}.{" "}
              {cancelsReview && "It is the only document of this case, so your unpaid review request is cancelled too. "}
              {item.review?.status === "completed" && "Your written review stays available. "}
              This cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setToDelete(null)} disabled={deleteDocument.isPending}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={handleDelete} disabled={deleteDocument.isPending}>
              {deleteDocument.isPending ? "Deleting..." : "Delete"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
