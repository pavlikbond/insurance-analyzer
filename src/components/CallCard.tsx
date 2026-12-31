import { useState } from "react";
import { toast } from "sonner";
import { Phone, PhoneMissed } from "lucide-react";
import { useCallAction } from "@/hooks/useCalls";
import { useUser } from "@/hooks/useUser";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { formatDateTime, fromLocalInput, toLocalInput } from "@/lib/dates";
import type { AdminCall, AdminCallSummary, CallAttempt, CallOutcome } from "@/types/review";

const showError = (error: Error) => toast.error(error.message);

function callState(call: AdminCallSummary) {
  if (call.completedAt) return "Call completed";
  if (!call.claimedBy) return "Call unclaimed";
  return call.scheduledAt ? "Call scheduled" : "Call to schedule";
}

export function CallBadge({ call }: { call: AdminCallSummary }) {
  return <Badge variant={call.completedAt ? "secondary" : "default"}>{callState(call)}</Badge>;
}

/** Staff only: who makes a paid call, when, and what happened. */
export function CallCard({ call }: { call: AdminCall }) {
  const { data: user } = useUser();
  const action = useCallAction(call.id);
  const [scheduling, setScheduling] = useState(false);
  // What the log dialog is open for: a new attempt or one being edited
  const [logging, setLogging] = useState<CallOutcome | CallAttempt | null>(null);

  const isMine = !!call.claimedBy && call.claimedBy.id === user?.id;
  const canManage = isMine || user?.role === "admin";
  const isOpen = !call.completedAt;

  const handleUnclaim = () => {
    if (call.scheduledAt && !window.confirm("Unclaim this call? This also removes the scheduled time.")) return;
    action.mutate({ type: "unclaim" }, { onError: showError });
  };

  const handleClearTime = () => {
    if (!window.confirm("Remove the scheduled time? The customer will no longer see it.")) return;
    action.mutate({ type: "schedule", scheduledAt: null }, { onError: showError });
  };

  const handleRemove = (attempt: CallAttempt) => {
    const reopens = attempt.outcome === "talked" ? " The call will no longer be completed." : "";
    if (!window.confirm(`Remove this entry and its notes?${reopens}`)) return;
    action.mutate({ type: "remove", attemptId: attempt.id }, { onError: showError });
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          30-minute call
          <CallBadge call={call} />
        </CardTitle>
        <CardDescription>
          {isOpen
            ? "Claim the call, agree on a time with the customer by email, then set it here."
            : "The customer was reached. You can still correct what was logged."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        <dl className="space-y-3">
          <div>
            <dt className="text-muted-foreground">Claimed by (only staff see this)</dt>
            <dd className="flex flex-wrap items-center gap-2">
              {call.claimedBy ? `${call.claimedBy.name}${isMine ? " (you)" : ""}` : "Nobody yet"}
              {isOpen && !call.claimedBy && (
                <Button size="sm" disabled={action.isPending} onClick={() => action.mutate({ type: "claim" }, { onError: showError })}>
                  Claim call
                </Button>
              )}
              {isOpen && call.claimedBy && canManage && (
                <Button size="sm" variant="ghost" disabled={action.isPending} onClick={handleUnclaim}>
                  Unclaim
                </Button>
              )}
            </dd>
          </div>
          {call.claimedBy && (
            <div>
              <dt className="text-muted-foreground">Scheduled for (the customer sees this)</dt>
              <dd className="flex flex-wrap items-center gap-2">
                {call.scheduledAt ? formatDateTime(call.scheduledAt) : "No time set"}
                {isOpen && canManage && (
                  <>
                    <Button size="sm" variant="outline" disabled={action.isPending} onClick={() => setScheduling(true)}>
                      {call.scheduledAt ? "Change time" : "Set time"}
                    </Button>
                    {call.scheduledAt && (
                      <Button size="sm" variant="ghost" disabled={action.isPending} onClick={handleClearTime}>
                        Remove time
                      </Button>
                    )}
                  </>
                )}
              </dd>
            </div>
          )}
        </dl>

        {isOpen && call.claimedBy && canManage && (
          <div className="flex flex-wrap gap-3">
            <Button disabled={action.isPending} onClick={() => setLogging("talked")}>
              <Phone className="mr-2 h-4 w-4" />
              Mark call completed
            </Button>
            <Button variant="outline" disabled={action.isPending} onClick={() => setLogging("no_answer")}>
              <PhoneMissed className="mr-2 h-4 w-4" />
              Log no answer
            </Button>
          </div>
        )}

        {call.attempts.length > 0 && (
          <ul className="space-y-2" aria-label="Call log">
            {call.attempts.map((attempt) => (
              <li key={attempt.id} className="rounded-md border p-3">
                <p className="font-medium">
                  {attempt.outcome === "talked"
                    ? `Talked for ${attempt.durationMinutes} min`
                    : `No answer, ${attempt.leftMessage ? "left a message" : "no message left"}`}
                </p>
                <p className="text-muted-foreground">
                  {formatDateTime(attempt.madeAt)}
                  {attempt.madeBy && ` · ${attempt.madeBy}`}
                </p>
                {attempt.notes && <p className="mt-2 whitespace-pre-wrap [overflow-wrap:anywhere]">{attempt.notes}</p>}
                {canManage && (
                  <div className="mt-2 flex gap-2">
                    <Button size="sm" variant="outline" disabled={action.isPending} onClick={() => setLogging(attempt)}>
                      Edit
                    </Button>
                    <Button size="sm" variant="ghost" disabled={action.isPending} onClick={() => handleRemove(attempt)}>
                      Remove
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </CardContent>

      {/* Mounted only while open, so each starts from the current values */}
      {scheduling && <ScheduleDialog call={call} onClose={() => setScheduling(false)} />}
      {logging && <AttemptDialog call={call} target={logging} onClose={() => setLogging(null)} />}
    </Card>
  );
}

function ScheduleDialog({ call, onClose }: { call: AdminCall; onClose: () => void }) {
  const action = useCallAction(call.id);
  const [time, setTime] = useState(call.scheduledAt ? toLocalInput(new Date(call.scheduledAt)) : "");
  const scheduledAt = fromLocalInput(time);

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!scheduledAt) return;
    action.mutate(
      { type: "schedule", scheduledAt },
      {
        onSuccess: () => {
          toast.success("Call time saved");
          onClose();
        },
        onError: showError,
      }
    );
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <form onSubmit={handleSubmit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>{call.scheduledAt ? "Change the call time" : "Set the call time"}</DialogTitle>
            <DialogDescription>
              The customer sees this time on their case page, but isn't emailed about it. Agree on it with them first.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="call-time">Date and time, in your time zone</Label>
            <Input id="call-time" type="datetime-local" required value={time} onChange={(e) => setTime(e.target.value)} />
            {scheduledAt && <p className="text-sm text-muted-foreground">{formatDateTime(scheduledAt)}</p>}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={action.isPending}>
              Cancel
            </Button>
            <Button type="submit" disabled={!scheduledAt || action.isPending}>
              {action.isPending ? "Saving..." : "Save time"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function AttemptDialog({ call, target, onClose }: { call: AdminCall; target: CallOutcome | CallAttempt; onClose: () => void }) {
  const action = useCallAction(call.id);
  const existing = typeof target === "string" ? null : target;
  const outcome = typeof target === "string" ? target : target.outcome;
  const talked = outcome === "talked";
  const [time, setTime] = useState(() => toLocalInput(existing ? new Date(existing.madeAt) : new Date()));
  const [duration, setDuration] = useState(existing?.durationMinutes?.toString() ?? "");
  const [leftMessage, setLeftMessage] = useState(existing?.leftMessage ?? false);
  const [notes, setNotes] = useState(existing?.notes ?? "");

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const madeAt = fromLocalInput(time);
    if (!madeAt) return;
    const attempt = { madeAt, notes, ...(talked ? { durationMinutes: Number(duration) } : { leftMessage }) };
    action.mutate(existing ? { type: "edit", attemptId: existing.id, attempt } : { type: "log", outcome, attempt }, {
      onSuccess: () => {
        toast.success(existing ? "Saved" : talked ? "Call completed" : "Call attempt logged");
        onClose();
      },
      onError: showError,
    });
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      {/* A stray click outside must not throw away the notes */}
      <DialogContent onInteractOutside={(event) => event.preventDefault()}>
        <form onSubmit={handleSubmit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>{existing ? "Edit call log" : talked ? "Mark call completed" : "Log no answer"}</DialogTitle>
            <DialogDescription>Only staff see this. The customer never does.</DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="attempt-time">When you called</Label>
            <Input id="attempt-time" type="datetime-local" required value={time} onChange={(e) => setTime(e.target.value)} />
          </div>
          {talked ? (
            <div className="space-y-2">
              <Label htmlFor="attempt-duration">Duration in minutes</Label>
              <Input
                id="attempt-duration"
                type="number"
                required
                min={1}
                max={600}
                step={1}
                value={duration}
                onChange={(e) => setDuration(e.target.value)}
              />
            </div>
          ) : (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={leftMessage} onChange={(e) => setLeftMessage(e.target.checked)} />
              I left a message
            </label>
          )}
          <div className="space-y-2">
            <Label htmlFor="attempt-notes">{talked ? "What was discussed" : "Notes (optional)"}</Label>
            <Textarea
              id="attempt-notes"
              required={talked}
              maxLength={20_000}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="min-h-[120px]"
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={action.isPending}>
              Cancel
            </Button>
            <Button type="submit" disabled={action.isPending || (talked && !notes.trim())}>
              {action.isPending ? "Saving..." : existing ? "Save" : talked ? "Mark completed" : "Log attempt"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
