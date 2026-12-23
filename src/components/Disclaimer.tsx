import { cn } from "@/lib/utils";

/**
 * Neutral informational disclaimer.
 * TODO(owner): replace with licensing-specific language once the reviewer's licensing and the allowed scope
 * of advice are confirmed.
 */
export function Disclaimer({ className }: { className?: string }) {
  return (
    <p className={cn("text-xs text-muted-foreground", className)}>
      Policy reviews are provided for informational purposes only and are not legal advice. A review is not a
      guarantee of coverage, of any claim outcome, or of savings. Always confirm coverage decisions directly with
      your insurance carrier or agent.
    </p>
  );
}
