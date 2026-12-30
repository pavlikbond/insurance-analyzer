import { useParams, Link } from "react-router-dom";
import { usePolicy } from "@/hooks/usePolicies";
import { useReviews } from "@/hooks/useReviews";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { StatusChip } from "@/components/ui/status-chip";
import { Download, ArrowLeft } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

export function PolicyDetail() {
  const { id } = useParams<{ id: string }>();
  const { data: policy, isLoading } = usePolicy(id!);
  const { data: reviewsData } = useReviews();
  const review = reviewsData?.reviews.find((r) => r.policy?.id === id);

  const handleDownloadPolicy = () => {
    if (!policy?.s3Url) {
      toast.error("Download URL not available");
      return;
    }
    window.open(policy.s3Url, "_blank");
  };

  if (isLoading) {
    return <div className="text-center py-8">Loading policy...</div>;
  }

  if (!policy) {
    return (
      <div className="text-center py-8">
        <p className="text-muted-foreground mb-4">Policy not found</p>
        <Link to="/policies" className={cn(buttonVariants({ variant: "outline" }))}>
          Back to Policies
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-3xl">
      <Link to="/policies" className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "-ml-3")}>
        <ArrowLeft className="mr-2 h-4 w-4" />
        Back
      </Link>

      <div className="flex items-center gap-2">
        <h1 className="text-2xl sm:text-3xl font-bold">{policy.originalFileName}</h1>
        <Button onClick={handleDownloadPolicy} variant="ghost" size="icon" className="h-8 w-8" title="Download Policy PDF">
          <Download className="h-4 w-4" />
        </Button>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Review</CardTitle>
          <CardDescription>The professional review of this policy</CardDescription>
        </CardHeader>
        <CardContent>
          {review ? (
            <div className="flex flex-wrap items-center gap-4">
              <StatusChip status={review.status} />
              <Link to={`/reviews/${review.id}`} className={cn(buttonVariants({ variant: "outline" }))}>
                {review.status === "completed"
                  ? "Read your review"
                  : review.status === "pending"
                    ? "Finish payment"
                    : "View progress"}
              </Link>
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-sm text-muted-foreground">No review has been requested for this policy.</p>
              <Link to="/upload" className={cn(buttonVariants())}>
                Request a review
              </Link>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Policy information</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div>
            <p className="text-sm font-medium text-muted-foreground">Coverage period</p>
            <p>
              {new Date(policy.coverageStart).toLocaleDateString()}
              {policy.coverageEnd && ` – ${new Date(policy.coverageEnd).toLocaleDateString()}`}
            </p>
          </div>
          <div>
            <p className="text-sm font-medium text-muted-foreground">Uploaded</p>
            <p>{new Date(policy.uploadedAt).toLocaleDateString()}</p>
          </div>
          <div>
            <p className="text-sm font-medium text-muted-foreground">File size</p>
            <p>{(policy.fileSize / 1024 / 1024).toFixed(2)} MB</p>
          </div>
          {policy.description && (
            <div>
              <p className="text-sm font-medium text-muted-foreground">Description</p>
              <p className="whitespace-pre-wrap">{policy.description}</p>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
