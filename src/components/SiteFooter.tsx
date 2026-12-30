import { Link } from "react-router-dom";
import { Disclaimer } from "@/components/Disclaimer";

export function SiteFooter() {
  return (
    <footer className="border-t py-8">
      <div className="container mx-auto max-w-3xl px-4 text-center">
        <img src="/logo-red.svg" alt="Vetted Coverage" width={144} height={20} className="mx-auto mb-6 h-5 w-auto" />
        <Disclaimer />
        <nav aria-label="Legal" className="mt-4 flex justify-center gap-4 text-xs text-muted-foreground">
          <Link to="/privacy" className="hover:text-foreground hover:underline">
            Privacy Policy
          </Link>
          <Link to="/terms" className="hover:text-foreground hover:underline">
            Terms of Service
          </Link>
        </nav>
        <p className="mt-4 text-xs text-muted-foreground">&copy; {new Date().getFullYear()} Vetted Coverage</p>
      </div>
    </footer>
  );
}
