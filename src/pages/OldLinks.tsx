import { Link, Navigate, useLocation, useParams } from "react-router-dom";
import { useCaseOfReview } from "@/hooks/useCases";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** /policies/:id from before cases existed. Each policy became a case with the same id. */
export function OldPolicyLink() {
  const { id } = useParams<{ id: string }>();
  return <Navigate to={`/cases/${id}`} replace />;
}

/** /reviews/:id from older emails and Stripe checkouts, which add ?checkout=... to it. */
export function OldReviewLink() {
  const { id } = useParams<{ id: string }>();
  const { search } = useLocation();
  const { data, isLoading } = useCaseOfReview(id);
  if (data) return <Navigate to={`/cases/${data.caseId}${search}`} replace />;
  if (isLoading) return <div className="py-8 text-center">Loading review...</div>;
  return (
    <div className="py-8 text-center">
      <p className="mb-4 text-muted-foreground">Review not found</p>
      <Link to="/cases" className={cn(buttonVariants({ variant: "outline" }))}>
        Back to your cases
      </Link>
    </div>
  );
}
