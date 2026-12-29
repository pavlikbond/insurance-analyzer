import type { Role } from "@/types/user";

/** Reviewers and admins. Staff accounts are for work only: they see none of the customer pages. */
export const isStaff = (role: Role | undefined) => role === "reviewer" || role === "admin";

/** Where the logo and "Go to ..." buttons lead a signed-in person. */
export const homePath = (role: Role | undefined) => (isStaff(role) ? "/admin/reviews" : "/dashboard");
