import { Link, useNavigate } from "react-router-dom";
import { useReviews } from "@/hooks/useReviews";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { StatusChip } from "@/components/ui/status-chip";
import { ClipboardCheck, Plus } from "lucide-react";

export function Reviews() {
  const navigate = useNavigate();
  const { data, isLoading } = useReviews();
  const reviews = data?.reviews ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col items-start gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-3xl font-bold">My reviews</h1>
          <p className="text-muted-foreground mt-2">Your written policy reviews, kept safe alongside your policies</p>
        </div>
        <Link to="/upload">
          <Button>
            <Plus className="mr-2 h-4 w-4" />
            New review
          </Button>
        </Link>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>All reviews</CardTitle>
          <CardDescription>Select a review to read it, or to finish payment if you haven't yet</CardDescription>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="py-8 text-center text-muted-foreground">Loading reviews...</div>
          ) : reviews.length === 0 ? (
            <div className="py-8 text-center">
              <ClipboardCheck className="mx-auto mb-4 h-12 w-12 text-muted-foreground" />
              <p className="mb-4 text-muted-foreground">No reviews yet</p>
              <Link to="/upload">
                <Button>Request your first review</Button>
              </Link>
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Policy</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="hidden md:table-cell">Requested</TableHead>
                  <TableHead className="hidden md:table-cell">Expected / delivered</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {reviews.map((review) => (
                  <TableRow
                    key={review.id}
                    className="cursor-pointer hover:bg-muted/50"
                    onClick={() => navigate(`/reviews/${review.id}`)}
                  >
                    <TableCell className="[overflow-wrap:anywhere] whitespace-normal font-medium">
                      {review.policy?.originalFileName ?? "(deleted policy)"}
                      <div className="text-xs font-normal text-muted-foreground md:hidden">
                        Requested {new Date(review.requestedAt).toLocaleDateString()}
                      </div>
                    </TableCell>
                    <TableCell>
                      <StatusChip status={review.status} />
                    </TableCell>
                    <TableCell className="hidden md:table-cell">{new Date(review.requestedAt).toLocaleDateString()}</TableCell>
                    <TableCell className="hidden md:table-cell">
                      {review.completedAt
                        ? new Date(review.completedAt).toLocaleDateString()
                        : review.dueAt
                          ? `by ${new Date(review.dueAt).toLocaleDateString()}`
                          : "—"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
