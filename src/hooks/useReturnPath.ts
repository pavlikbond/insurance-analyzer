import { useSearchParams } from "react-router-dom";
import { safeReturnPath } from "@/lib/return-path";

/** The page to open after signing in, from the `next` query parameter. Always a path inside this app. */
export function useReturnPath(): string {
  const [searchParams] = useSearchParams();
  return safeReturnPath(searchParams.get("next"));
}
