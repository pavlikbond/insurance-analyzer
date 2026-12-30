import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAdminQueue } from "@/hooks/useReviews";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { StatusChip } from "@/components/ui/status-chip";
import type { AdminQueueItem } from "@/types/review";

type Filter = "todo" | "delivered" | "all";

function isOverdue(item: AdminQueueItem): boolean {
  return item.status !== "completed" && !!item.dueAt && new Date(item.dueAt).getTime() < Date.now();
}

/** The delivery date once delivered, otherwise the due date, flagged when it has passed. */
function DueDate({ item }: { item: AdminQueueItem }) {
  const date = item.status === "completed" ? item.completedAt : item.dueAt;
  if (!date) return "—";
  const overdue = isOverdue(item);
  return (
    <span className={overdue ? "font-semibold text-destructive" : ""}>
      {new Date(date).toLocaleDateString()}
      {overdue && " (overdue)"}
    </span>
  );
}

export function AdminQueue() {
  const navigate = useNavigate();
  const [filter, setFilter] = useState<Filter>("todo");
  const { data, isLoading, error } = useAdminQueue();

  const all = data?.reviews ?? [];
  const rows = all.filter((r) =>
    filter === "all" ? true : filter === "delivered" ? r.status === "completed" : r.status === "queued" || r.status === "in_progress"
  );
  const todoCount = all.filter((r) => r.status === "queued" || r.status === "in_progress").length;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold">Reviewer queue</h1>
        <p className="text-muted-foreground mt-2">
          {todoCount} {todoCount === 1 ? "review" : "reviews"} waiting, earliest due date first
        </p>
      </div>

      <Card>
        <CardHeader>
          <Tabs value={filter} onValueChange={(v) => setFilter(v as Filter)}>
            <TabsList>
              <TabsTrigger value="todo">To do</TabsTrigger>
              <TabsTrigger value="delivered">Delivered</TabsTrigger>
              <TabsTrigger value="all">All paid</TabsTrigger>
            </TabsList>
          </Tabs>
          <CardTitle className="sr-only">Reviews</CardTitle>
          <CardDescription className="sr-only">Paid reviews</CardDescription>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="py-8 text-center text-muted-foreground">Loading queue...</div>
          ) : error ? (
            <div className="py-8 text-center text-destructive">{error.message}</div>
          ) : rows.length === 0 ? (
            <div className="py-8 text-center text-muted-foreground">Nothing here.</div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Customer</TableHead>
                  <TableHead className="hidden md:table-cell">Policy</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="hidden md:table-cell">Due</TableHead>
                  <TableHead className="hidden md:table-cell">Call</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((item) => (
                  <TableRow
                    key={item.id}
                    className="cursor-pointer hover:bg-muted/50"
                    onClick={() => navigate(`/admin/reviews/${item.id}`)}
                  >
                    <TableCell className="[overflow-wrap:anywhere] whitespace-normal">
                      <div className="font-medium">{item.customerName || item.customerEmail}</div>
                      {item.customerName && <div className="text-xs text-muted-foreground">{item.customerEmail}</div>}
                      <div className="mt-1 text-xs md:hidden">
                        {item.policyName}
                        <div>
                          {item.status === "completed" ? "Delivered " : "Due "}
                          <DueDate item={item} />
                          {item.callPaid && " · Call paid"}
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="hidden max-w-[240px] truncate md:table-cell">{item.policyName}</TableCell>
                    <TableCell>
                      <StatusChip status={item.status} />
                    </TableCell>
                    <TableCell className="hidden md:table-cell">
                      <DueDate item={item} />
                    </TableCell>
                    <TableCell className="hidden md:table-cell">{item.callPaid ? <Badge>Call paid</Badge> : "—"}</TableCell>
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
