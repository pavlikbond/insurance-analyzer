import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { usePolicies } from "@/hooks/usePolicies";
import { useDeletePolicy } from "@/hooks/usePolicies";
import { useReviews } from "@/hooks/useReviews";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { StatusChip } from "@/components/ui/status-chip";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FileText, Upload, Trash2 } from "lucide-react";
import { toast } from "sonner";

export function Policies() {
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [policyToDelete, setPolicyToDelete] = useState<string | null>(null);
  const navigate = useNavigate();

  const { data: policiesData, isLoading } = usePolicies();
  const deletePolicy = useDeletePolicy();
  const { data: reviewsData } = useReviews();
  // Map each policy to its review so the table can show the review's status.
  const reviewByPolicy = new Map((reviewsData?.reviews ?? []).map((r) => [r.policy?.id, r]));

  const policies = policiesData?.policies || [];

  const handleDeleteClick = (e: React.MouseEvent, policyId: string) => {
    e.stopPropagation();
    setPolicyToDelete(policyId);
    setDeleteDialogOpen(true);
  };

  const handleDeleteConfirm = async () => {
    if (!policyToDelete) return;

    try {
      await deletePolicy.mutateAsync(policyToDelete);
      toast.success("Policy deleted successfully");
      setDeleteDialogOpen(false);
      setPolicyToDelete(null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to delete policy");
    }
  };

  const handleRowClick = (policyId: string) => {
    navigate(`/policies/${policyId}`);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col items-start gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-3xl font-bold">Policies</h1>
          <p className="text-muted-foreground mt-2">Your uploaded policies, stored securely</p>
        </div>
        <Link to="/upload">
          <Button>
            <Upload className="mr-2 h-4 w-4" />
            Request a Review
          </Button>
        </Link>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>All Policies</CardTitle>
          <CardDescription>Click on a policy to see its details and review</CardDescription>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="text-center py-8 text-muted-foreground">Loading policies...</div>
          ) : policies.length === 0 ? (
            <div className="text-center py-8">
              <FileText className="mx-auto h-12 w-12 text-muted-foreground mb-4" />
              <p className="text-muted-foreground mb-4">No policies yet</p>
              <Link to="/upload">
                <Button>Request Your First Review</Button>
              </Link>
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>File Name</TableHead>
                  <TableHead className="hidden lg:table-cell">Coverage Period</TableHead>
                  <TableHead className="hidden lg:table-cell">Description</TableHead>
                  <TableHead className="hidden lg:table-cell">Review</TableHead>
                  <TableHead className="hidden lg:table-cell">Uploaded</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {policies.map((policy) => (
                  <TableRow
                    key={policy.id}
                    className="cursor-pointer hover:bg-muted/50"
                    onClick={() => handleRowClick(policy.id)}
                  >
                    <TableCell className="[overflow-wrap:anywhere] whitespace-normal font-medium">
                      {policy.originalFileName}
                      <div className="mt-1 flex flex-wrap items-center gap-2 font-normal lg:hidden">
                        {reviewByPolicy.get(policy.id) && <StatusChip status={reviewByPolicy.get(policy.id)!.status} />}
                        <span className="text-xs text-muted-foreground">
                          Uploaded {new Date(policy.uploadedAt).toLocaleDateString()}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell className="hidden lg:table-cell">
                      {new Date(policy.coverageStart).toLocaleDateString()}
                      {policy.coverageEnd && ` - ${new Date(policy.coverageEnd).toLocaleDateString()}`}
                    </TableCell>
                    <TableCell className="hidden max-w-[200px] truncate lg:table-cell">{policy.description || "—"}</TableCell>
                    <TableCell className="hidden lg:table-cell">
                      {reviewByPolicy.get(policy.id) ? (
                        <StatusChip status={reviewByPolicy.get(policy.id)!.status} />
                      ) : (
                        <span className="text-muted-foreground">Not requested</span>
                      )}
                    </TableCell>
                    <TableCell className="hidden lg:table-cell">{new Date(policy.uploadedAt).toLocaleDateString()}</TableCell>
                    <TableCell className="text-right" onClick={(e) => e.stopPropagation()}>
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`Delete ${policy.originalFileName}`}
                        onClick={(e) => handleDeleteClick(e, policy.id)}
                        className="hover:bg-destructive/10 hover:text-destructive"
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Dialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete Policy</DialogTitle>
            <DialogDescription>
              This permanently deletes the PDF and cancels any unpaid review request. A review you've already received
              stays available under Reviews. This cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteDialogOpen(false)} disabled={deletePolicy.isPending}>
              Cancel
            </Button>
            <Button variant="destructive" onClick={handleDeleteConfirm} disabled={deletePolicy.isPending}>
              {deletePolicy.isPending ? "Deleting..." : "Delete"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
