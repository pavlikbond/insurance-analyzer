import * as z from "zod";
import { passwordProblem } from "../../server/src/utils/password-rules";

/** A new password, checked by the same rules as the server. For sign-up and password reset, not sign-in. */
export const passwordSchema = z.string().superRefine((password, ctx) => {
  const problem = passwordProblem(password);
  if (problem) ctx.addIssue({ code: "custom", message: problem });
});

/**
 * Schema for signup form - password only (no confirmation)
 * Uses the same password validation as reset password for consistency.
 */
export const signUpSchema = z.object({
  email: z.string().email("Invalid email address"),
  password: passwordSchema,
});

/**
 * Schema for forms that require password confirmation
 * (e.g., reset password)
 */
export const passwordWithConfirmationSchema = z
  .object({
    password: passwordSchema,
    confirmPassword: z.string(),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "Passwords don't match",
    path: ["confirmPassword"],
  });
