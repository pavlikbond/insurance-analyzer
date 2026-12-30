import { Link, useNavigate } from "react-router-dom";
import { useCases } from "@/hooks/useCases";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { StatusChip } from "@/components/ui/status-chip";
import { ClipboardCheck, Plus } from "lucide-react";

export function Cases() {
  const navigate = useNavigate();
  const { data, isLoading } = useCases();
  const cases = data?.cases ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col items-start gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-3xl font-bold">My cases</h1>
          <p className="text-muted-foreground mt-2">Each case keeps your documents and their written review together</p>
        </div>
        <Link to="/upload">
          <Button>
            <Plus className="mr-2 h-4 w-4" />
            New case
          </Button>
        </Link>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>All cases</CardTitle>
          <CardDescription>Select a case to read its review, or to finish payment if you haven't yet</CardDescription>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="py-8 text-center text-muted-foreground">Loading cases...</div>
          ) : cases.length === 0 ? (
            <div className="py-8 text-center">
              <ClipboardCheck className="mx-auto mb-4 h-12 w-12 text-muted-foreground" />
              <p className="mb-4 text-muted-foreground">No cases yet</p>
              <Link to="/upload">
                <Button>Request your first review</Button>
              </Link>
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Case</TableHead>
                  <TableHead>Review</TableHead>
                  <TableHead className="hidden md:table-cell">Created</TableHead>
                  <TableHead className="hidden md:table-cell">Expected / delivered</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {cases.map((item) => (
                  <TableRow
                    key={item.id}
                    className="cursor-pointer hover:bg-muted/50"
                    onClick={() => navigate(`/cases/${item.id}`)}
                  >
                    <TableCell className="[overflow-wrap:anywhere] whitespace-normal font-medium">
                      <Link to={`/cases/${item.id}`} onClick={(e) => e.stopPropagation()}>
                        {item.name}
                      </Link>
                      <div className="text-xs font-normal text-muted-foreground md:hidden">
                        Created {new Date(item.createdAt).toLocaleDateString()}
                      </div>
                    </TableCell>
                    <TableCell>
                      {item.review ? (
                        <StatusChip status={item.review.status} />
                      ) : (
                        <span className="text-muted-foreground">Not requested</span>
                      )}
                    </TableCell>
                    <TableCell className="hidden md:table-cell">{new Date(item.createdAt).toLocaleDateString()}</TableCell>
                    <TableCell className="hidden md:table-cell">
                      {item.review?.completedAt
                        ? new Date(item.review.completedAt).toLocaleDateString()
                        : item.review?.dueAt
                          ? `by ${new Date(item.review.dueAt).toLocaleDateString()}`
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
