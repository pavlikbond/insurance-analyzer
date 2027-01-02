import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ArrowDown, ArrowUp } from "lucide-react";
import { useAdminHistory } from "@/hooks/useReviews";
import { CallBadge } from "@/components/CallCard";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatusChip } from "@/components/ui/status-chip";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { HistoryItem, ReviewStatus } from "@/types/review";

const ALL = "all";
// A delivered review with no recorded publisher
const UNKNOWN = "unknown";

const STATUSES: [ReviewStatus, string][] = [
  ["queued", "In queue"],
  ["in_progress", "In review"],
  ["completed", "Delivered"],
  ["cancelled", "Cancelled"],
];

const client = (item: HistoryItem) => item.customerName || item.customerEmail;
const reviewerName = (item: HistoryItem) => item.reviewer?.name ?? (item.status === "completed" ? "Unknown" : undefined);
const reviewerKey = (item: HistoryItem) => item.reviewer?.id ?? (item.status === "completed" ? UNKNOWN : undefined);
const shortDate = (value: string | undefined) => (value ? new Date(value).toLocaleDateString() : "—");

const COLUMNS = {
  client: { label: "Client", value: client },
  case: { label: "Case", value: (item: HistoryItem) => item.name },
  reviewer: { label: "Reviewer", value: reviewerName },
  status: { label: "Status", value: (item: HistoryItem) => STATUSES.find(([s]) => s === item.status)?.[1] },
  paid: { label: "Paid", value: (item: HistoryItem) => item.paidAt },
  delivered: { label: "Delivered", value: (item: HistoryItem) => item.completedAt },
} satisfies Record<string, { label: string; value: (item: HistoryItem) => string | undefined }>;

type Column = keyof typeof COLUMNS;
const isDateColumn = (column: Column) => column === "paid" || column === "delivered";

/** Rows without a value go last, whichever way round. Equal ones keep the server's order: latest paid first. */
function sortBy(items: HistoryItem[], column: Column, descending: boolean): HistoryItem[] {
  const { value } = COLUMNS[column];
  return [...items].sort((a, b) => {
    const [x, y] = [value(a), value(b)];
    if (!x || !y) return Number(!x) - Number(!y);
    return x.localeCompare(y, undefined, { sensitivity: "base" }) * (descending ? -1 : 1);
  });
}

export function AdminHistory() {
  const navigate = useNavigate();
  const { data, isLoading, error } = useAdminHistory();
  // Kept in the address, so coming back from a review shows the same list
  const [params, setParams] = useSearchParams();
  // The box has its own state: fed from the address, the cursor would jump to the end while typing
  const [search, setSearch] = useState(params.get("q") ?? "");
  const reviewer = params.get("reviewer") ?? ALL;
  const status = params.get("status") ?? ALL;
  const sortParam = params.get("sort") ?? "";
  const sort: Column = Object.hasOwn(COLUMNS, sortParam) ? (sortParam as Column) : "paid";
  const descending = params.has("dir") ? params.get("dir") === "desc" : isDateColumn(sort);

  const update = (changes: Record<string, string>) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        for (const [key, value] of Object.entries(changes)) {
          if (value && value !== ALL) next.set(key, value);
          else next.delete(key);
        }
        return next;
      },
      { replace: true }
    );

  // Dates start with the newest, everything else from A
  const sortOn = (column: Column) =>
    update({ sort: column, dir: (column === sort ? !descending : isDateColumn(column)) ? "desc" : "asc" });

  const all = data?.reviews ?? [];
  const reviewers = new Map<string, string>();
  for (const item of all) {
    const key = reviewerKey(item);
    if (key) reviewers.set(key, reviewerName(item)!);
  }
  const term = search.trim().toLowerCase();
  const rows = sortBy(
    all.filter(
      (item) =>
        (reviewer === ALL || reviewerKey(item) === reviewer) &&
        (status === ALL || item.status === status) &&
        [item.customerName, item.customerEmail, ...item.fileNames].some((text) => text.toLowerCase().includes(term))
    ),
    sort,
    descending
  );

  const open = (item: HistoryItem) =>
    navigate(`/admin/reviews/${item.id}`, { state: { fromHistory: `/admin/history?${params}` } });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold">Review history</h1>
        <p className="text-muted-foreground mt-2">Every paid review. The reviewer is whoever delivered it.</p>
      </div>

      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row">
          <Input
            type="search"
            aria-label="Search by client or file name"
            placeholder="Search by client or file name"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              update({ q: e.target.value });
            }}
            className="sm:max-w-xs"
          />
          <Select value={reviewer} onValueChange={(value) => update({ reviewer: value })}>
            <SelectTrigger aria-label="Reviewer" className="w-full sm:w-52">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All reviewers</SelectItem>
              {[...reviewers].sort((a, b) => a[1].localeCompare(b[1])).map(([id, name]) => (
                <SelectItem key={id} value={id}>
                  {name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={status} onValueChange={(value) => update({ status: value })}>
            <SelectTrigger aria-label="Status" className="w-full sm:w-44">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All statuses</SelectItem>
              {STATUSES.map(([value, label]) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <div className="py-8 text-center text-muted-foreground">Loading history...</div>
          ) : error ? (
            <div className="py-8 text-center text-destructive">{error.message}</div>
          ) : rows.length === 0 ? (
            <div className="py-8 text-center text-muted-foreground">
              {all.length === 0 ? "No paid reviews yet." : "No reviews match."}
            </div>
          ) : (
            <>
              <p className="mb-2 text-sm text-muted-foreground">
                {rows.length} {rows.length === 1 ? "review" : "reviews"}
              </p>
              <Table>
                <TableHeader>
                  <TableRow>
                    {(Object.keys(COLUMNS) as Column[]).map((column) => (
                      <TableHead
                        key={column}
                        aria-sort={column !== sort ? undefined : descending ? "descending" : "ascending"}
                        // Phones keep the client and status, and list the rest under the client
                        className={column === "client" || column === "status" ? "" : "hidden lg:table-cell"}
                      >
                        <button type="button" className="flex cursor-pointer items-center gap-1" onClick={() => sortOn(column)}>
                          {COLUMNS[column].label}
                          {column === sort &&
                            (descending ? <ArrowDown className="h-3 w-3" /> : <ArrowUp className="h-3 w-3" />)}
                        </button>
                      </TableHead>
                    ))}
                    <TableHead className="hidden lg:table-cell">Call</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((item) => (
                    <TableRow
                      key={item.id}
                      tabIndex={0}
                      className="cursor-pointer"
                      onClick={() => open(item)}
                      onKeyDown={(e) => e.key === "Enter" && open(item)}
                    >
                      <TableCell className="[overflow-wrap:anywhere] whitespace-normal">
                        <div className="font-medium">{client(item)}</div>
                        {item.customerName && <div className="text-xs text-muted-foreground">{item.customerEmail}</div>}
                        <div className="mt-1 text-xs lg:hidden">
                          <div>{item.name}</div>
                          <div>Paid {shortDate(item.paidAt)}</div>
                          {item.completedAt && (
                            <div>
                              Delivered {shortDate(item.completedAt)} by {reviewerName(item)}
                            </div>
                          )}
                          {item.call && (
                            <div className="mt-1">
                              <CallBadge call={item.call} />
                            </div>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="hidden max-w-[220px] truncate lg:table-cell">{item.name}</TableCell>
                      <TableCell className="hidden lg:table-cell">{reviewerName(item) ?? "—"}</TableCell>
                      <TableCell>
                        <StatusChip status={item.status} />
                      </TableCell>
                      <TableCell className="hidden lg:table-cell">{shortDate(item.paidAt)}</TableCell>
                      <TableCell className="hidden lg:table-cell">{shortDate(item.completedAt)}</TableCell>
                      <TableCell className="hidden lg:table-cell">
                        {item.call ? <CallBadge call={item.call} /> : "—"}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
