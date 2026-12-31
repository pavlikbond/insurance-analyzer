import { useEffect, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { ArrowLeft, CheckCircle2, Circle, Download, ExternalLink, Loader2, Phone } from "lucide-react";
import { useCallCheckout, useCase, usePricing, useReviewCheckout, useSyncCase } from "@/hooks/useCases";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { StatusChip } from "@/components/ui/status-chip";
import { MarkdownContent } from "@/components/MarkdownContent";
import { CaseDocuments } from "@/components/CaseDocuments";
import { Disclaimer } from "@/components/Disclaimer";
import { formatDateTime } from "@/lib/dates";
import { formatPrice } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { ReviewStatus } from "@/types/review";

const STEPS: { key: string; label: string; reached: (s: ReviewStatus) => boolean }[] = [
  { key: "paid", label: "Payment received", reached: (s) => s !== "pending" && s !== "cancelled" },
  { key: "review", label: "Being reviewed", reached: (s) => s === "in_progress" || s === "completed" },
  { key: "done", label: "Review delivered", reached: (s) => s === "completed" },
];

export function CaseDetail() {
  const { id } = useParams<{ id: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const { data: item, isLoading, refetch } = useCase(id);
  const review = item?.review;
  const { data: pricing } = usePricing();
  const sync = useSyncCase();
  const reviewCheckout = useReviewCheckout();
  const buyCall = useCallCheckout();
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
          const paid = isCall ? result.callPaid : !!result.status && result.status !== "pending" && result.status !== "cancelled";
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
    if (!item || !review?.assessment) return;
    setIsExporting(true);
    try {
      const base = item.name.replace(/\.[^/.]+$/, "");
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
    return <div className="py-8 text-center">Loading case...</div>;
  }
  if (!item) {
    return (
      <div className="py-8 text-center">
        <p className="mb-4 text-muted-foreground">Case not found</p>
        <Link to="/cases" className={cn(buttonVariants({ variant: "outline" }))}>
          Back to your cases
        </Link>
      </div>
    );
  }

  const isDelivered = review?.status === "completed";

  return (
    <div className="space-y-6 max-w-4xl">
      <Link to="/cases" className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "-ml-3")}>
        <ArrowLeft className="mr-2 h-4 w-4" />
        All cases
      </Link>

      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl sm:text-3xl font-bold [overflow-wrap:anywhere]">{item.name}</h1>
        {review && <StatusChip status={review.status} />}
      </div>

      {item.canPay && (
        <Card className="border-primary/40 bg-primary/5">
          <CardHeader>
            <CardTitle>Finish your payment to start your review</CardTitle>
            <CardDescription>
              Your documents and answers are saved. Your review begins as soon as payment is complete.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button
              size="lg"
              disabled={reviewCheckout.isPending}
              onClick={() => goToCheckout(() => reviewCheckout.mutateAsync(item.id))}
            >
              {reviewCheckout.isPending ? "Loading..." : `Pay ${pricing ? formatPrice(pricing.reviewPriceCents) : ""} securely`}
            </Button>
          </CardContent>
        </Card>
      )}

      {review && review.status !== "pending" && review.status !== "cancelled" && (
        <Card>
          <CardHeader>
            <CardTitle>Progress</CardTitle>
            {!isDelivered && (
              <CardDescription>
                Usually 3–5 business days. If we need more information from you, it may take longer. We'll email you when
                it's ready.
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

      {review?.assessment && (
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
            {item.call ? (
              item.call.completedAt ? (
                <p className="text-sm">Your call took place on {new Date(item.call.completedAt).toLocaleDateString()}.</p>
              ) : item.call.scheduledAt ? (
                <div className="space-y-1 text-sm">
                  <p>
                    Your call is scheduled for <strong>{formatDateTime(item.call.scheduledAt)}</strong>.
                  </p>
                  <p className="text-muted-foreground">
                    {item.contactPhone && `We'll call you at ${item.contactPhone}. `}To change the time, reply to the email
                    where we agreed on it.
                  </p>
                </div>
              ) : item.bookingUrl ? (
                <a
                  href={item.bookingUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={cn(buttonVariants({ size: "lg" }))}
                >
                  Schedule your call
                  <ExternalLink className="ml-2 h-4 w-4" />
                </a>
              ) : (
                <p className="text-sm text-muted-foreground">
                  Your call is paid for. We'll email you to agree on a time, and it will show here once it's set.
                </p>
              )
            ) : (
              <Button
                size="lg"
                disabled={buyCall.isPending}
                onClick={() => goToCheckout(() => buyCall.mutateAsync(item.id))}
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
          <CardTitle>Your documents</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <CaseDocuments item={item} />
          {item.coverageStart && (
            <p>
              <span className="text-muted-foreground">Coverage period: </span>
              {new Date(item.coverageStart).toLocaleDateString()}
              {item.coverageEnd && ` – ${new Date(item.coverageEnd).toLocaleDateString()}`}
            </p>
          )}
          {!review && !item.canPay && (
            <p>
              No review was requested for this case.{" "}
              <Link to="/upload" className="text-primary hover:underline">
                Request a review
              </Link>
            </p>
          )}
          {item.intake && (
            <div className="space-y-2 border-t pt-3">
              <p className="font-medium">What you told us</p>
              <dl className="grid gap-2 sm:grid-cols-[10rem_1fr]">
                {(
                  [
                    ["Policy type", item.intake.policyType],
                    ["State", item.intake.state],
                    ["Carrier", item.intake.carrier],
                    ["Property / vehicle", item.intake.propertyDetails],
                    ["Recent claims", item.intake.claimsHistory],
                    ["Concerns", item.intake.concerns],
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
