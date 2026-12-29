import type { Role } from "./user";

export type StaffRole = Exclude<Role, "customer">;

export interface Person {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  /** Has policies or reviews, which are hidden from them while they're staff. */
  hasOwnData: boolean;
  role: Role;
  createdAt: string;
}

export interface PeopleResponse {
  people: Person[];
  total: number;
}

export interface StaffInvitation {
  id: string;
  email: string;
  role: StaffRole;
  status: "pending" | "accepted" | "cancelled" | "expired";
  createdAt: string;
  expiresAt: string;
}

/** The link is only available right after creating or replacing an invitation. */
export interface InvitationResult {
  invitation: StaffInvitation;
  link: string;
  emailSent: boolean;
}
