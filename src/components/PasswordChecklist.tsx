import { Check, Circle } from "lucide-react";
import { cn } from "@/lib/utils";
import { PASSWORD_RULES } from "../../server/src/utils/password-rules";

/** The rules for a new password, each ticked as soon as what is typed meets it. */
export function PasswordChecklist({ password }: { password: string }) {
  return (
    <ul className="space-y-1 text-sm" aria-label="Password requirements">
      {PASSWORD_RULES.map((rule) => {
        const met = rule.test(password);
        const Icon = met ? Check : Circle;
        return (
          <li key={rule.id} className={cn("flex items-center gap-2", met ? "text-green-700 dark:text-green-400" : "text-muted-foreground")}>
            <Icon className={cn("h-4 w-4 shrink-0", !met && "scale-50")} aria-hidden="true" />
            {rule.label}
            <span className="sr-only">{met ? " (done)" : " (not yet)"}</span>
          </li>
        );
      })}
    </ul>
  );
}
