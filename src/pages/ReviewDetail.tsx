import { useEffect, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { ArrowLeft, CheckCircle2, Circle, Download, ExternalLink, Loader2, Phone } from "lucide-react";
import { useBuyCall, usePricing, useRestartCheckout, useReview, useSyncReview } from "@/hooks/useReviews";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { StatusChip } from "@/components/ui/status-chip";
import { MarkdownContent } from "@/components/MarkdownContent";
import { Disclaimer } from "@/components/Disclaimer";
import { formatPrice } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { ReviewStatus } from "@/types/review";

const STEPS: { key: string; label: string; reached: (s: ReviewStatus) => boolean }[] = [
  { key: "paid", label: "Payment received", reached: (s) => s !== "pending" && s !== "cancelled" },
  { key: "review", label: "Being reviewed", reached: (s) => s === "in_progress" || s === "completed" },
  { key: "done", label: "Review delivered", reached: (s) => s === "completed" },
];

export function ReviewDetail() {
  const { id } = useParams<{ id: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const { data: review, isLoading, refetch } = useReview(id);
  const { data: pricing } = usePricing();
  const sync = useSyncReview();
  const restartCheckout = useRestartCheckout();
  const buyCall = useBuyCall();
  const [isExporting, setIsExporting] = useState(false);
  const syncedRef = useRef(false);

  // Returning from Stripe: pull the payment state right away instead of waiting for the webhook.
  const checkoutResult = searchParams.get("checkout");
  useEffect(() => {
    if (!id || !checkoutResult || syncedRef.current) return;
    syncedRef.current = true;

    if (checkoutResult === "cancelled") {
      toast.info("Payment was cancelled. You can complete it any time from this page.");
    } else if (checkoutResult === "success") {
      sync
        .mutateAsync(id)
        .then((result) => {
          const isCall = searchParams.get("kind") === "call";
          const paid = isCall ? result.callPaid : result.status !== "pending" && result.status !== "cancelled";
          const processing = isCall ? result.callProcessing : result.reviewProcessing;
          if (paid) toast.success("Payment received. Thank you!");
          else if (processing) toast.info("Your payment is being processed. We'll email you as soon as it's confirmed.");
          else toast.error("We couldn't confirm your payment yet. Refresh in a moment.");
        })
        .catch(() => toast.error("We couldn't confirm your payment yet. Refresh in a moment."))
        .finally(() => refetch());
    }
    setSearchParams({}, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, checkoutResult]);

  const goToCheckout = async (start: () => Promise<{ checkoutUrl: string }>) => {
    try {
      const { checkoutUrl } = await start();
      window.location.href = checkoutUrl;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not start checkout");
      refetch(); // it may turn out to be paid already
    }
  };

  const handleDownloadPdf = async () => {
    if (!review?.assessment) return;
    setIsExporting(true);
    try {
      const base = review.policy?.originalFileName.replace(/\.[^/.]+$/, "") ?? "policy";
      // Loaded on demand to keep the PDF libraries out of the main bundle
      const { exportMarkdownToPDF } = await import("@/lib/pdf-export");
      await exportMarkdownToPDF(review.assessment, `${base}_review.pdf`);
    } catch {
      toast.error("Failed to export PDF. Please try again.");
    } finally {
      setIsExporting(false);
    }
  };

  if (isLoading) {
    return <div className="py-8 text-center">Loading review...</div>;
  }
  if (!review) {
    return (
      <div className="py-8 text-center">
        <p className="mb-4 text-muted-foreground">Review not found</p>
        <Link to="/reviews" className={cn(buttonVariants({ variant: "outline" }))}>
          Back to reviews
        </Link>
      </div>
    );
  }

  const isPending = review.status === "pending";
  const isDelivered = review.status === "completed";

  return (
    <div className="space-y-6 max-w-4xl">
      <Link to="/reviews" className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "-ml-3")}>
        <ArrowLeft className="mr-2 h-4 w-4" />
        All reviews
      </Link>

      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl sm:text-3xl font-bold">{review.policy?.originalFileName ?? "Policy review"}</h1>
        <StatusChip status={review.status} />
      </div>

      {isPending && (
        <Card className="border-primary/40 bg-primary/5">
          <CardHeader>
            <CardTitle>Finish your payment to start your review</CardTitle>
            <CardDescription>
              Your policy and answers are saved. Your review begins as soon as payment is complete.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button
              size="lg"
              disabled={restartCheckout.isPending}
              onClick={() => goToCheckout(() => restartCheckout.mutateAsync(review.id))}
            >
              {restartCheckout.isPending ? "Loading..." : `Pay ${pricing ? formatPrice(pricing.reviewPriceCents) : ""} securely`}
            </Button>
          </CardContent>
        </Card>
      )}

      {!isPending && review.status !== "cancelled" && (
        <Card>
          <CardHeader>
            <CardTitle>Progress</CardTitle>
            {!isDelivered && review.dueAt && (
              <CardDescription>
                We aim to deliver within 3–5 business days — by {new Date(review.dueAt).toLocaleDateString()} at the
                latest. We'll email you when it's ready.
              </CardDescription>
            )}
            {isDelivered && review.completedAt && (
              <CardDescription>Delivered on {new Date(review.completedAt).toLocaleDateString()}</CardDescription>
            )}
          </CardHeader>
          <CardContent>
            <ol className="flex flex-col gap-3 sm:flex-row sm:gap-8">
              {STEPS.map((step) => {
                const done = step.reached(review.status);
                return (
                  <li key={step.key} className="flex items-center gap-2">
                    {done ? (
                      <CheckCircle2 className="h-5 w-5 text-primary" />
                    ) : (
                      <Circle className="h-5 w-5 text-muted-foreground" />
                    )}
                    <span className={done ? "font-medium" : "text-muted-foreground"}>{step.label}</span>
                  </li>
                );
              })}
            </ol>
          </CardContent>
        </Card>
      )}

      {isDelivered && review.assessment && (
        <Card>
          <CardHeader className="flex flex-col items-start gap-4 sm:flex-row sm:justify-between">
            <div>
              <CardTitle>Your written review</CardTitle>
              <CardDescription>Prepared by an insurance professional who reviewed your policy personally</CardDescription>
              {review.assessmentUpdatedAt && (
                <p className="mt-1 text-sm font-medium">
                  Updated on {new Date(review.assessmentUpdatedAt).toLocaleDateString()}
                </p>
              )}
            </div>
            <Button variant="outline" onClick={handleDownloadPdf} disabled={isExporting}>
              <Download className="mr-2 h-4 w-4" />
              {isExporting ? "Preparing..." : "Download PDF"}
            </Button>
          </CardHeader>
          <CardContent>
            <MarkdownContent content={review.assessment} />
          </CardContent>
        </Card>
      )}

      {isDelivered && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Phone className="h-5 w-5" />
              Talk it through
            </CardTitle>
            <CardDescription>
              A 30-minute call to go over the findings, ask questions and decide on next steps.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {review.callPaid ? (
              review.bookingUrl ? (
                <a
                  href={review.bookingUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={cn(buttonVariants({ size: "lg" }))}
                >
                  Schedule your call
                  <ExternalLink className="ml-2 h-4 w-4" />
                </a>
              ) : (
                <p className="text-sm text-muted-foreground">
                  Your call is paid for. We'll reach out by email or phone to schedule a time.
                </p>
              )
            ) : (
              <Button
                size="lg"
                disabled={buyCall.isPending}
                onClick={() => goToCheckout(() => buyCall.mutateAsync(review.id))}
              >
                {buyCall.isPending ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    Loading...
                  </>
                ) : (
                  `Add a 30-minute call${pricing ? ` — ${formatPrice(pricing.callPriceCents)}` : ""}`
                )}
              </Button>
            )}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Your policy</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          {review.policy && (
            <p>
              <span className="text-muted-foreground">Coverage period: </span>
              {new Date(review.policy.coverageStart).toLocaleDateString()}
              {review.policy.coverageEnd && ` – ${new Date(review.policy.coverageEnd).toLocaleDateString()}`}
            </p>
          )}
          {review.pdfUrl && (
            <a
              href={review.pdfUrl}
              target="_blank"
              rel="noopener noreferrer"
              className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
            >
              <Download className="mr-2 h-4 w-4" />
              Open policy PDF
            </a>
          )}
          {review.intake && (
            <div className="space-y-2 border-t pt-3">
              <p className="font-medium">What you told us</p>
              <dl className="grid gap-2 sm:grid-cols-[10rem_1fr]">
                {(
                  [
                    ["Policy type", review.intake.policyType],
                    ["State", review.intake.state],
                    ["Carrier", review.intake.carrier],
                    ["Property / vehicle", review.intake.propertyDetails],
                    ["Recent claims", review.intake.claimsHistory],
                    ["Concerns", review.intake.concerns],
                  ] as const
                )
                  .filter(([, value]) => !!value)
                  .map(([label, value]) => (
                    <div key={label} className="contents">
                      <dt className="text-muted-foreground">{label}</dt>
                      <dd className="whitespace-pre-wrap">{value}</dd>
                    </div>
                  ))}
              </dl>
            </div>
          )}
        </CardContent>
      </Card>

      <Disclaimer />
    </div>
  );
}
