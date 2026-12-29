import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { toast } from "sonner";
import { ArrowLeft, Download, Loader2, Send, Sparkles } from "lucide-react";
import {
  useAdminAiDraft,
  useAdminDeliver, useAdminPublish, useAdminRefund,
  useAdminReview,
  useAdminSaveReview,
} from "@/hooks/useReviews";
import { useUser } from "@/hooks/useUser";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { StatusChip } from "@/components/ui/status-chip";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { MarkdownContent } from "@/components/MarkdownContent";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

export function AdminReviewDetail() {
  const { id = "" } = useParams<{ id: string }>();
  const { data: review, isLoading, error } = useAdminReview(id);
  const { data: user } = useUser();
  const canRefund = user?.role === "admin";
  const save = useAdminSaveReview(id);
  const aiDraft = useAdminAiDraft(id);
  const deliver = useAdminDeliver(id);
  const refund = useAdminRefund(id);
  const publish = useAdminPublish(id);
  const [editing, setEditing] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);
  const [notify, setNotify] = useState(true);

  const handleRefund = async (kind: "review" | "call") => {
    const what = kind === "review" ? "the review fee" : "the call add-on";
    if (!window.confirm(`Refund ${what} through Stripe? This cannot be undone.`)) return;
    try {
      const { refunded } = await refund.mutateAsync(kind);
      if (refunded) toast.success("Refund issued");
      else toast.info("Refund started. This page will show it once the bank confirms it.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Refund failed");
    }
  };

  const [assessment, setAssessment] = useState("");
  const [notes, setNotes] = useState("");
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);

  // Initialise the editors once per review; later refetches must not clobber what the reviewer is typing.
  useEffect(() => {
    if (review && loadedFor !== review.id) {
      setAssessment(review.assessment);
      setNotes(review.reviewerNotes);
      setLoadedFor(review.id);
    }
  }, [review, loadedFor]);

  if (isLoading) return <div className="py-8 text-center">Loading review...</div>;
  if (!review) {
    return (
      <div className="py-8 text-center">
        <p className="mb-4 text-muted-foreground">{error?.message ?? "Review not found"}</p>
        <Link to="/admin/reviews" className={cn(buttonVariants({ variant: "outline" }))}>
          Back to queue
        </Link>
      </div>
    );
  }

  const isDelivered = review.status === "completed";
  const dirty = assessment !== review.assessment || notes !== review.reviewerNotes;

  const handleSave = async () => {
    try {
      await save.mutateAsync({ assessment, reviewerNotes: notes });
      toast.success("Saved");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to save");
    }
  };

  const handleGenerateDraft = async () => {
    try {
      await aiDraft.mutateAsync();
      toast.success("AI draft generated");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to generate draft");
    }
  };

  const handleDeliver = async () => {
    try {
      // Save first so what the customer receives is exactly what's on screen.
      await save.mutateAsync({ assessment, reviewerNotes: notes });
      await deliver.mutateAsync();
      setConfirmOpen(false);
      toast.success("Review delivered and customer emailed");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to deliver");
    }
  };

  const published = review.publishedAssessment ?? "";
  const hasChanges = isDelivered && assessment !== published;
  // A delivered review opens read-only unless there is a draft to continue.
  const showEditor = !isDelivered || editing || hasChanges;

  const handlePublish = async () => {
    try {
      // Save first so internal notes aren't lost, and the draft survives if publishing fails.
      await save.mutateAsync({ assessment, reviewerNotes: notes });
      await publish.mutateAsync({ assessment, notify });
      setPublishOpen(false);
      setEditing(false);
      toast.success(notify ? "Update published and customer emailed" : "Update published");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to publish");
    }
  };

  const handleDiscard = async () => {
    if (!window.confirm("Discard your unpublished changes?")) return;
    try {
      await save.mutateAsync({ assessment: published, reviewerNotes: notes });
      setAssessment(published);
      setEditing(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to discard changes");
    }
  };

  const intakeRows = review.intake
    ? ([
        ["Policy type", review.intake.policyType],
        ["State", review.intake.state],
        ["Carrier", review.intake.carrier],
        ["Property / vehicle", review.intake.propertyDetails],
        ["Recent claims", review.intake.claimsHistory],
        ["Concerns", review.intake.concerns],
      ] as const).filter(([, v]) => !!v)
    : [];

  return (
    <div className="space-y-6">
      <Link to="/admin/reviews" className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "-ml-3")}>
        <ArrowLeft className="mr-2 h-4 w-4" />
        Queue
      </Link>

      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-3xl font-bold">{review.policy?.originalFileName ?? "Review"}</h1>
        <StatusChip status={review.status} />
        {review.callPaidAt && <Badge>Call paid</Badge>}
      </div>

      <div className="grid gap-6 lg:grid-cols-[22rem_1fr]">
        {/* Left: context */}
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Customer</CardTitle>
            </CardHeader>
            <CardContent className="space-y-1 text-sm">
              <p className="font-medium">{review.customer.name}</p>
              <p>
                <a className="text-primary hover:underline" href={`mailto:${review.customer.email}`}>
                  {review.customer.email}
                </a>
              </p>
              <p>{review.customer.phone ?? "No phone"}</p>
              {review.dueAt && (
                <p className="pt-2 text-muted-foreground">Due {new Date(review.dueAt).toLocaleDateString()}</p>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Policy</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              {review.policy && (
                <p>
                  <span className="text-muted-foreground">Coverage: </span>
                  {new Date(review.policy.coverageStart).toLocaleDateString()}
                  {review.policy.coverageEnd && ` – ${new Date(review.policy.coverageEnd).toLocaleDateString()}`}
                </p>
              )}
              {review.pdfUrl ? (
                <a
                  href={review.pdfUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
                >
                  <Download className="mr-2 h-4 w-4" />
                  Open policy PDF
                </a>
              ) : (
                <p className="text-muted-foreground">PDF link unavailable</p>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Customer's answers</CardTitle>
            </CardHeader>
            <CardContent>
              {intakeRows.length === 0 ? (
                <p className="text-sm text-muted-foreground">No answers provided.</p>
              ) : (
                <dl className="space-y-3 text-sm">
                  {intakeRows.map(([label, value]) => (
                    <div key={label}>
                      <dt className="text-muted-foreground">{label}</dt>
                      <dd className="whitespace-pre-wrap">{value}</dd>
                    </div>
                  ))}
                </dl>
              )}
            </CardContent>
          </Card>
        </div>

        {/* Right: work area */}
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Written review</CardTitle>
              <CardDescription>
                Markdown.{" "}
                {isDelivered
                  ? "Delivered. The customer only sees your changes once you publish them."
                  : "This is exactly what the customer sees once you deliver it."}
              </CardDescription>
              {hasChanges && <Badge variant="secondary" className="w-fit">Unpublished changes</Badge>}
            </CardHeader>
            <CardContent className="space-y-4">
              {!showEditor && (
                <div className="rounded-md border p-4">
                  <MarkdownContent content={published} />
                </div>
              )}
              <Tabs defaultValue="write" className={cn(!showEditor && "hidden")}>
                <TabsList>
                  <TabsTrigger value="write">Write</TabsTrigger>
                  <TabsTrigger value="preview">Preview</TabsTrigger>
                </TabsList>
                <TabsContent value="write">
                  <Textarea
                    value={assessment}
                    onChange={(e) => setAssessment(e.target.value)}
                    className="min-h-[420px] font-mono text-sm"
                    placeholder="## Summary&#10;&#10;..."
                  />
                </TabsContent>
                <TabsContent value="preview">
                  <div className="min-h-[420px] rounded-md border p-4">
                    {assessment.trim() ? (
                      <MarkdownContent content={assessment} />
                    ) : (
                      <p className="text-sm text-muted-foreground">Nothing to preview yet.</p>
                    )}
                  </div>
                </TabsContent>
              </Tabs>

              <div className="space-y-2">
                <Label htmlFor="notes">Internal notes (never shown to the customer)</Label>
                <Textarea id="notes" value={notes} onChange={(e) => setNotes(e.target.value)} className="min-h-[90px]" />
              </div>

              <div className="flex flex-wrap gap-3">
                <Button variant="outline" onClick={handleSave} disabled={save.isPending || !dirty}>
                  {save.isPending ? "Saving..." : dirty ? "Save" : "Saved"}
                </Button>
                {!isDelivered && (
                  <Button onClick={() => setConfirmOpen(true)} disabled={!assessment.trim() || deliver.isPending}>
                    <Send className="mr-2 h-4 w-4" />
                    Deliver to customer
                  </Button>
                )}
                {!showEditor && <Button onClick={() => setEditing(true)}>Edit review</Button>}
                {isDelivered && showEditor && (
                  <>
                    <Button
                      onClick={() => {
                        setNotify(true);
                        setPublishOpen(true);
                      }}
                      disabled={!hasChanges || !assessment.trim() || publish.isPending}
                    >
                      <Send className="mr-2 h-4 w-4" />
                      Publish update
                    </Button>
                    <Button
                      variant="ghost"
                      onClick={hasChanges ? handleDiscard : () => setEditing(false)}
                      disabled={save.isPending || publish.isPending}
                    >
                      {hasChanges ? "Discard changes" : "Cancel editing"}
                    </Button>
                  </>
                )}
                {canRefund && review.paidAt && review.status !== "cancelled" && (
                  <Button variant="outline" onClick={() => handleRefund("review")} disabled={refund.isPending}>
                    Refund review fee
                  </Button>
                )}
                {canRefund && review.callPaidAt && (
                  <Button variant="outline" onClick={() => handleRefund("call")} disabled={refund.isPending}>
                    Refund call add-on
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>

          {review.versions.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle>Published versions</CardTitle>
                <CardDescription>Everything the customer has been able to read.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-2">
                {review.versions.map((v) => (
                  <details key={v.version} className="rounded-md border p-3">
                    <summary className="cursor-pointer text-sm">
                      Version {v.version} · {new Date(v.publishedAt).toLocaleString()}
                      {v.publishedBy && ` · ${v.publishedBy}`}
                    </summary>
                    <div className="mt-3 max-h-[420px] overflow-y-auto border-t pt-3">
                      <MarkdownContent content={v.assessment} />
                    </div>
                  </details>
                ))}
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader>
              <CardTitle>AI draft (only you can see this)</CardTitle>
              <CardDescription>
                A starting point generated from the policy and the customer's answers. Always verify before using.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <Button variant="outline" onClick={handleGenerateDraft} disabled={aiDraft.isPending}>
                {aiDraft.isPending ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    Generating (can take a minute)...
                  </>
                ) : (
                  <>
                    <Sparkles className="mr-2 h-4 w-4" />
                    {review.aiDraft ? "Regenerate draft" : "Generate AI draft"}
                  </>
                )}
              </Button>
              {review.aiDraft && (
                <>
                  <div className="max-h-[420px] overflow-y-auto rounded-md border p-4">
                    <MarkdownContent content={review.aiDraft} />
                  </div>
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setEditing(true);
                      setAssessment((current) => (current.trim() ? `${current}\n\n---\n\n${review.aiDraft}` : review.aiDraft!));
                      toast.success("Draft added to the written review. Edit it before delivering.");
                    }}
                  >
                    Insert into written review
                  </Button>
                </>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      <Dialog open={publishOpen} onOpenChange={setPublishOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Publish this update?</DialogTitle>
            <DialogDescription>
              The customer will see the new text straight away, marked with today's date. Internal notes are not
              published.
            </DialogDescription>
          </DialogHeader>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} />
            Email the customer about this update
          </label>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPublishOpen(false)} disabled={publish.isPending}>
              Cancel
            </Button>
            <Button onClick={handlePublish} disabled={publish.isPending || save.isPending}>
              {publish.isPending ? "Publishing..." : "Publish update"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Deliver this review?</DialogTitle>
            <DialogDescription>
              The customer will be emailed a link to the written review. You can still edit it afterwards and publish
              updates.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmOpen(false)} disabled={deliver.isPending}>
              Cancel
            </Button>
            <Button onClick={handleDeliver} disabled={deliver.isPending || save.isPending}>
              {deliver.isPending ? "Delivering..." : "Deliver and email customer"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
