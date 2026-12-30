import { withReturnPath } from "./return-path";

/** Where the link in the confirmation email ends up: the sign-in page, which then continues to `returnPath`. */
export function emailConfirmedUrl(returnPath: string): string {
  const url = new URL(withReturnPath("/signin", returnPath), window.location.origin);
  url.searchParams.set("confirmed", "1");
  return url.toString();
}
