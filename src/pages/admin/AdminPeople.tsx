import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Copy, Search, TriangleAlert } from "lucide-react";
import {
  useCancelInvitation,
  useChangeRole,
  useInvitations,
  useInvite,
  usePeople,
  useReplaceInvitation,
} from "@/hooks/usePeople";
import { useUser } from "@/hooks/useUser";
import { Alert, AlertDescription } from "@/components/ui/alert";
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { InvitationResult, Person, StaffInvitation, StaffRole } from "@/types/people";
import type { Role } from "@/types/user";

const ROLE_LABELS: Record<Role, string> = { customer: "Customer", reviewer: "Reviewer", admin: "Admin" };

const ROLE_EFFECTS: Record<Role, string> = {
  customer: "They lose access to the review queue and to other customers' policies right away. Their own policies and reviews stay.",
  reviewer: "They can see every customer's policy and reviews, and write and deliver reviews. They can't refund or manage people.",
  admin: "They can do everything you can: handle reviews, issue refunds, and manage who has access, including you.",
};

const formatDate = (value: string) => new Date(value).toLocaleDateString();
const showError = (error: Error) => toast.error(error.message);

export function AdminPeople() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold">People</h1>
        <p className="text-muted-foreground mt-2">Who can review policies and manage the site</p>
      </div>
      <InvitationsCard />
      <AccountsCard />
    </div>
  );
}

// ---- Invitations ----

function InvitationsCard() {
  const { data, isLoading, error } = useInvitations();
  const invite = useInvite();
  const replace = useReplaceInvitation();
  const cancel = useCancelInvitation();
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<StaffRole>("reviewer");
  const [result, setResult] = useState<InvitationResult | null>(null);
  const [cancelling, setCancelling] = useState<StaffInvitation | null>(null);

  const invitations = data?.invitations ?? [];
  const isBusy = invite.isPending || replace.isPending || cancel.isPending;

  const handleInvite = (event: React.FormEvent) => {
    event.preventDefault();
    invite.mutate(
      { email, role },
      {
        onSuccess: (created) => {
          setResult(created);
          setEmail("");
        },
        onError: showError,
      }
    );
  };

  const handleCancel = () => {
    if (!cancelling) return;
    cancel.mutate(cancelling.id, {
      onSuccess: () => {
        if (result?.invitation.id === cancelling.id) setResult(null);
        toast.success("Invitation cancelled");
      },
      onError: showError,
      onSettled: () => setCancelling(null),
    });
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Invite someone</CardTitle>
        <CardDescription>
          They get a link to accept with their own account. It works once, only for this email, and expires after 7 days.
          Staff accounts are for work only, so any policies and reviews already on it are hidden while they're staff.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <form onSubmit={handleInvite} className="flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="flex-1 space-y-2">
            <Label htmlFor="invite-email">Email</Label>
            <Input
              id="invite-email"
              type="email"
              required
              placeholder="name@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="invite-role">Role</Label>
            <Select value={role} onValueChange={(value) => setRole(value as StaffRole)}>
              <SelectTrigger id="invite-role" className="w-full sm:w-36">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="reviewer">Reviewer</SelectItem>
                <SelectItem value="admin">Admin</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <Button type="submit" disabled={isBusy}>
            {invite.isPending ? "Inviting..." : "Send invitation"}
          </Button>
        </form>

        {result && <InvitationLink key={result.link} result={result} />}

        {isLoading ? (
          <p className="text-sm text-muted-foreground">Loading invitations...</p>
        ) : error ? (
          <p className="text-sm text-destructive">{error.message}</p>
        ) : (
          invitations.length > 0 && (
            <ul className="divide-y rounded-md border" aria-label="Invitations">
              {invitations.map((invitation) => (
                <li key={invitation.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <p className="font-medium break-all">{invitation.email}</p>
                    <p className="text-sm text-muted-foreground">
                      {ROLE_LABELS[invitation.role]}
                      {invitation.status === "accepted" && ", accepted"}
                      {invitation.status === "pending" && `, expires ${formatDate(invitation.expiresAt)}`}
                      {invitation.status === "expired" && `, expired ${formatDate(invitation.expiresAt)}`}
                    </p>
                  </div>
                  {invitation.status !== "accepted" && (
                    <div className="flex gap-2">
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={isBusy}
                        onClick={() => replace.mutate(invitation.id, { onSuccess: setResult, onError: showError })}
                      >
                        Send new link
                      </Button>
                      <Button variant="ghost" size="sm" disabled={isBusy} onClick={() => setCancelling(invitation)}>
                        Cancel
                      </Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )
        )}
      </CardContent>

      <Dialog open={!!cancelling} onOpenChange={(open) => !open && setCancelling(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Cancel this invitation?</DialogTitle>
            <DialogDescription>The link sent to {cancelling?.email} stops working.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCancelling(null)} disabled={cancel.isPending}>
              Keep it
            </Button>
            <Button onClick={handleCancel} disabled={cancel.isPending}>
              {cancel.isPending ? "Cancelling..." : "Cancel invitation"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

function InvitationLink({ result: { invitation, link, emailSent } }: { result: InvitationResult }) {
  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      toast.success("Link copied");
    } catch {
      toast.error("Couldn't copy. Select the link and copy it yourself.");
    }
  };

  return (
    <Alert variant={emailSent ? "default" : "destructive"}>
      <AlertDescription className="w-full space-y-3">
        <p>
          {emailSent
            ? `We emailed the invitation to ${invitation.email}. You can also share the link yourself.`
            : `The invitation was created, but the email to ${invitation.email} could not be sent. Copy the link and send it to them yourself.`}{" "}
          This is the only time the link is shown.
        </p>
        <div className="flex w-full gap-2">
          <Input
            readOnly
            value={link}
            aria-label="Invitation link"
            className="text-foreground"
            onFocus={(e) => e.target.select()}
          />
          <Button type="button" variant="outline" className="text-foreground" onClick={handleCopy}>
            <Copy className="h-4 w-4" />
            Copy link
          </Button>
        </div>
      </AlertDescription>
    </Alert>
  );
}

// ---- Accounts ----

function AccountsCard() {
  const [input, setInput] = useState("");
  const [search, setSearch] = useState("");
  const { data, isLoading, error } = usePeople(search);
  const { data: me } = useUser();
  const [change, setChange] = useState<{ person: Person; role: Role } | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setSearch(input.trim()), 300);
    return () => clearTimeout(timer);
  }, [input]);

  const people = data?.people ?? [];

  return (
    <Card>
      <CardHeader>
        <CardTitle>Accounts</CardTitle>
        <CardDescription>Everyone who has signed up. Changing a role takes effect immediately.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="relative">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            aria-label="Search accounts"
            placeholder="Search by name or email"
            className="pl-9"
            value={input}
            onChange={(e) => setInput(e.target.value)}
          />
        </div>

        {isLoading ? (
          <p className="py-4 text-center text-muted-foreground">Loading accounts...</p>
        ) : error ? (
          <p className="py-4 text-center text-destructive">{error.message}</p>
        ) : people.length === 0 ? (
          <p className="py-4 text-center text-muted-foreground">No accounts match.</p>
        ) : (
          <ul className="divide-y rounded-md border" aria-label="Accounts">
            {people.map((person) => (
              <li key={person.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="font-medium">
                    {person.name || person.email} {!person.emailVerified && <Badge variant="outline">Email not verified</Badge>}
                  </p>
                  {person.name && <p className="text-sm text-muted-foreground break-all">{person.email}</p>}
                </div>
                {person.id === me?.id ? (
                  <p className="text-sm text-muted-foreground">{ROLE_LABELS[person.role]} (you)</p>
                ) : (
                  <Select value={person.role} onValueChange={(role) => setChange({ person, role: role as Role })}>
                    <SelectTrigger className="w-full sm:w-36" aria-label={`Role of ${person.email}`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {Object.entries(ROLE_LABELS).map(([value, label]) => (
                        <SelectItem key={value} value={value}>
                          {label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </li>
            ))}
          </ul>
        )}
        {data && data.total > people.length && (
          <p className="text-sm text-muted-foreground">
            Showing {people.length} of {data.total}. Search to find the others.
          </p>
        )}
      </CardContent>
      {change && <ChangeRoleDialog {...change} onClose={() => setChange(null)} />}
    </Card>
  );
}

function ChangeRoleDialog({ person, role, onClose }: { person: Person; role: Role; onClose: () => void }) {
  const changeRole = useChangeRole();

  const handleConfirm = () =>
    changeRole.mutate(
      { id: person.id, role },
      {
        onSuccess: () => toast.success(`${person.email} is now ${role === "admin" ? "an" : "a"} ${role}`),
        onError: showError,
        onSettled: onClose,
      }
    );

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="leading-snug break-words">
            Change {person.name || person.email} from {person.role} to {role}?
          </DialogTitle>
          <DialogDescription className="break-words">
            {person.email}. {ROLE_EFFECTS[role]}
          </DialogDescription>
        </DialogHeader>
        {role !== "customer" && !person.emailVerified && (
          <Alert variant="destructive">
            <TriangleAlert className="h-4 w-4" />
            <AlertDescription>
              This email was never verified, so the account may belong to someone else who typed it in. Unless you're sure
              it's theirs, close this and send an invitation instead.
            </AlertDescription>
          </Alert>
        )}
        {person.role === "customer" && role !== "customer" && person.hasOwnData && (
          <Alert>
            <TriangleAlert className="h-4 w-4" />
            <AlertDescription>
              This account has policies or reviews of its own. Staff accounts are for work only, so they won't be able to
              see them. Nothing is deleted: it all comes back if you make them a customer again. For their own policy they
              can use a separate customer account.
            </AlertDescription>
          </Alert>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={changeRole.isPending}>
            Keep as {person.role}
          </Button>
          <Button onClick={handleConfirm} disabled={changeRole.isPending}>
            {changeRole.isPending ? "Changing..." : `Make ${role}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
