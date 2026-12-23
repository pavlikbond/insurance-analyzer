import { Link } from "react-router-dom";
import { useReviews } from "@/hooks/useReviews";
import { usePolicies } from "@/hooks/usePolicies";
import { useUser } from "@/hooks/useUser";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { StatusChip } from "@/components/ui/status-chip";
import { ClipboardCheck, FileText, Plus } from "lucide-react";
import { cn } from "@/lib/utils";

export function Dashboard() {
  const { data: user } = useUser();
  const { data: reviewsData, isLoading } = useReviews();
  const { data: policiesData } = usePolicies();

  const reviews = reviewsData?.reviews ?? [];
  const inProgress = reviews.filter((r) => r.status === "queued" || r.status === "in_progress");
  const delivered = reviews.filter((r) => r.status === "completed");
  const awaitingPayment = reviews.filter((r) => r.status === "pending");

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold">Welcome back{user?.name ? `, ${user.name}` : ""}!</h1>
          <p className="text-muted-foreground mt-2">Your policy reviews and documents, all in one place</p>
        </div>
        <Link to="/upload" className={cn(buttonVariants({ size: "lg" }))}>
          <Plus className="mr-2 h-4 w-4" />
          Request a review
        </Link>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-2">
              <ClipboardCheck className="h-4 w-4" /> In progress
            </CardDescription>
            <CardTitle className="text-3xl">{inProgress.length}</CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-2">
              <ClipboardCheck className="h-4 w-4" /> Delivered
            </CardDescription>
            <CardTitle className="text-3xl">{delivered.length}</CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-2">
              <FileText className="h-4 w-4" /> Policies stored
            </CardDescription>
            <CardTitle className="text-3xl">{policiesData?.total ?? 0}</CardTitle>
          </CardHeader>
        </Card>
      </div>

      {awaitingPayment.length > 0 && (
        <Card className="border-primary/40 bg-primary/5">
          <CardHeader>
            <CardTitle>Finish your payment</CardTitle>
            <CardDescription>
              {awaitingPayment.length === 1
                ? "You have a review waiting on payment."
                : `You have ${awaitingPayment.length} reviews waiting on payment.`}{" "}
              Your review starts as soon as payment is complete.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Link to={`/reviews/${awaitingPayment[0].id}`} className={cn(buttonVariants())}>
              Continue
            </Link>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Recent reviews</CardTitle>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="py-6 text-center text-muted-foreground">Loading...</div>
          ) : reviews.length === 0 ? (
            <div className="py-6 text-center">
              <p className="mb-4 text-muted-foreground">
                Upload your policy and a real insurance professional will review it for you.
              </p>
              <Link to="/upload" className={cn(buttonVariants())}>
                Request your first review
              </Link>
            </div>
          ) : (
            <ul className="divide-y">
              {reviews.slice(0, 5).map((review) => (
                <li key={review.id}>
                  <Link
                    to={`/reviews/${review.id}`}
                    className="-mx-2 flex items-center justify-between gap-4 rounded-md px-2 py-3 hover:bg-muted/50"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-medium">{review.policy?.originalFileName ?? "(deleted policy)"}</p>
                      <p className="text-xs text-muted-foreground">
                        Requested {new Date(review.requestedAt).toLocaleDateString()}
                        {review.dueAt &&
                          review.status !== "completed" &&
                          ` · expected by ${new Date(review.dueAt).toLocaleDateString()}`}
                      </p>
                    </div>
                    <StatusChip status={review.status} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
