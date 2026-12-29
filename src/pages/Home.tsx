import { Link } from "react-router-dom";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Disclaimer } from "@/components/Disclaimer";
import { useAuth } from "@/contexts/AuthContext";
import { usePricing } from "@/hooks/useReviews";
import { useUser } from "@/hooks/useUser";
import { formatPrice } from "@/lib/format";
import { homePath, isStaff } from "@/lib/roles";
import { cn } from "@/lib/utils";
import {
  UserCheck,
  Shield,
  CheckCircle2,
  ArrowRight,
  Upload,
  ClipboardList,
  FileText,
  Phone,
  Lock,
} from "lucide-react";

const FAQ = [
  {
    q: "Who actually reviews my policy?",
    a: "A real person, not software. Your review is written by an insurance professional who works with insurance carriers and claims every day, so they know which clauses tend to cost policyholders money.",
  },
  {
    q: "What do I get?",
    a: "A written review of your policy in plain English: what's covered, what isn't, where the gaps and fine-print traps are, and what to ask your carrier or agent. It's stored in your account next to your policy so you can come back to it any time.",
  },
  {
    q: "Why do you ask me questions about my home?",
    a: "A policy only tells half the story. Knowing things like your roof's age, past claims and what worries you lets the reviewer focus on what matters for your situation instead of giving generic advice.",
  },
  {
    q: "How long does it take?",
    a: "Usually 3–5 business days after payment. We email you as soon as your review is ready.",
  },
  {
    q: "What does the 30-minute call add?",
    a: "A one-on-one conversation after you've read your review, to walk through the findings, ask questions and decide on next steps. You can add it from your review page once it's delivered.",
  },
  {
    q: "Is my policy kept private?",
    a: "Your policy is stored securely and is only seen by you and your reviewer. We never sell your information.",
  },
];

const FAQ_JSON_LD = JSON.stringify({
  "@context": "https://schema.org",
  "@type": "FAQPage",
  mainEntity: FAQ.map(({ q, a }) => ({
    "@type": "Question",
    name: q,
    acceptedAnswer: { "@type": "Answer", text: a },
  })),
});

export function Home() {
  const { isAuthenticated } = useAuth();
  const { data: pricing } = usePricing();
  const reviewPrice = formatPrice(pricing?.reviewPriceCents ?? 25000);
  const callPrice = formatPrice(pricing?.callPriceCents ?? 10000);
  const { data: user } = useUser();
  const staff = isStaff(user?.role);
  const ctaTo = !isAuthenticated ? "/signup" : staff ? homePath(user?.role) : "/upload";
  // Hidden for the moment it takes to learn a signed-in person's role, so staff don't see the customer button first
  const ctaHidden = isAuthenticated && !user && "invisible";

  return (
    <div>
      {/* Here, not in index.html, so other routes don't claim to be copies of this page. React moves it into <head>. */}
      <link rel="canonical" href="https://vettedcoverage.com/" />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: FAQ_JSON_LD }} />

      {/* Hero Section */}
      <section className="relative overflow-hidden bg-gradient-to-b from-primary/10 via-background to-background">
        <div className="container mx-auto px-4 py-24 md:py-32">
          <div className="mx-auto max-w-4xl text-center">
            <div className="mb-6 inline-flex items-center gap-2 rounded-full border bg-background px-4 py-2 text-sm">
              <UserCheck className="h-4 w-4 text-primary" />
              <span>Reviewed by a real person, not a chatbot</span>
            </div>
            <h1 className="mb-6 text-4xl font-bold tracking-tight sm:text-5xl md:text-6xl">
              Your Homeowner's Policy Has Gaps.
              <span className="text-primary"> You Just Don't Know It Yet.</span>
            </h1>
            <p className="mb-8 text-lg text-muted-foreground sm:text-xl">
              Confusing fine print and options you weren't sure about when you signed up. Most policies have holes that
              only show up when you need coverage most. An insurance professional who deals with carriers every day will
              read yours and tell you what they find.
            </p>
            <div className="flex flex-col items-center justify-center gap-4 sm:flex-row">
              <Link to={ctaTo} className={cn(buttonVariants({ size: "lg" }), "w-full sm:w-auto", ctaHidden)}>
                {staff ? "Go to queue" : `Get My Policy Reviewed — ${reviewPrice}`}
                <ArrowRight className="ml-2 h-4 w-4" />
              </Link>
              {!isAuthenticated && (
                <Link
                  to="/signin"
                  className={cn(buttonVariants({ size: "lg", variant: "outline" }), "w-full sm:w-auto")}
                >
                  Already have an account? Sign In
                </Link>
              )}
            </div>
            <p className="mt-4 text-sm text-muted-foreground">Written review in 3–5 business days</p>
          </div>
        </div>
      </section>

      {/* How it works */}
      <section id="how-it-works" className="py-24 scroll-mt-20">
        <div className="container mx-auto px-4">
          <div className="mb-16 text-center">
            <h2 className="mb-4 text-3xl font-bold tracking-tight sm:text-4xl">How it works</h2>
            <p className="mx-auto max-w-2xl text-lg text-muted-foreground">
              Four simple steps. You spend about five minutes; we do the heavy lifting.
            </p>
          </div>

          <div className="grid gap-8 md:grid-cols-2 lg:grid-cols-4">
            {[
              {
                icon: Upload,
                title: "1. Upload your policy",
                text: "Securely upload the PDF from your carrier. Don't worry about formatting.",
              },
              {
                icon: ClipboardList,
                title: "2. Tell us about your situation",
                text: "A short questionnaire about your property, past claims and what worries you.",
              },
              {
                icon: FileText,
                title: "3. Get your written review",
                text: "Within 3–5 business days, a clear plain-English report lands in your inbox and your account.",
              },
              {
                icon: Phone,
                title: "4. Talk it through (optional)",
                text: `Add a 30-minute call for ${callPrice} to go over the findings and your next steps.`,
              },
            ].map(({ icon: Icon, title, text }) => (
              <Card key={title}>
                <CardHeader>
                  <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-lg bg-primary/10">
                    <Icon className="h-6 w-6 text-primary" />
                  </div>
                  <CardTitle>{title}</CardTitle>
                  <CardDescription>{text}</CardDescription>
                </CardHeader>
              </Card>
            ))}
          </div>
        </div>
      </section>

      {/* Benefits Section */}
      <section id="features" className="bg-muted/50 py-24 scroll-mt-20">
        <div className="container mx-auto px-4">
          <div className="grid gap-12 lg:grid-cols-2 lg:gap-16">
            <div>
              <h2 className="mb-6 text-3xl font-bold tracking-tight sm:text-4xl">Stop Guessing About Your Coverage</h2>
              <p className="mb-8 text-lg text-muted-foreground">
                Insurance policies are dense and full of fine print. Instead of spending hours trying to decode yours,
                have someone who knows where the problems hide read it for you, and get a report you can act on.
              </p>
              <ul className="space-y-4">
                {[
                  "A real person personally reads your policy, not an automated summary",
                  "Reviewed with your situation in mind, not generic advice",
                  "Coverage gaps and hidden clauses flagged before they cost you",
                  "Plain-English written review with clear recommendations",
                  "Your policy and review stored safely in your account",
                ].map((benefit) => (
                  <li key={benefit} className="flex items-start gap-3">
                    <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
                    <span>{benefit}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div className="flex items-center justify-center">
              <div className="relative">
                <div className="absolute -inset-4 rounded-lg bg-primary/20 blur-2xl" />
                <Card className="relative">
                  <CardHeader>
                    <CardTitle>Example of what a review can flag</CardTitle>
                    <CardDescription>Illustrative only</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="rounded-lg border border-destructive/20 bg-destructive/5 p-3">
                      <p className="text-sm font-medium text-destructive">Possible gap: roof coverage</p>
                      <p className="text-xs text-muted-foreground">
                        Roof damage may be paid at depreciated value rather than replacement cost.
                      </p>
                    </div>
                    <div className="rounded-lg border p-3">
                      <p className="text-sm font-medium">Worth asking your carrier</p>
                      <p className="text-xs text-muted-foreground">
                        Whether a separate wind/hail deductible applies, and how it's calculated.
                      </p>
                    </div>
                    <div className="rounded-lg border p-3">
                      <p className="text-sm font-medium">Check your limits</p>
                      <p className="text-xs text-muted-foreground">
                        Whether your dwelling limit still matches current rebuilding costs.
                      </p>
                    </div>
                  </CardContent>
                </Card>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Pricing Section */}
      <section id="pricing" className="py-24 scroll-mt-20">
        <div className="container mx-auto px-4">
          <div className="mb-16 text-center">
            <h2 className="mb-4 text-3xl font-bold tracking-tight sm:text-4xl">Simple, Transparent Pricing</h2>
            <p className="mx-auto max-w-2xl text-lg text-muted-foreground">
              One flat price per policy. No subscription, no surprises.
            </p>
          </div>

          <div className="mx-auto grid max-w-4xl gap-8 md:grid-cols-2">
            <Card className="border-primary">
              <CardHeader>
                <CardTitle>Policy Review</CardTitle>
                <CardDescription>A personal written review of one policy</CardDescription>
                <div className="mt-4">
                  <span className="text-4xl font-bold">{reviewPrice}</span>
                  <span className="text-muted-foreground"> per policy</span>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                <ul className="space-y-3">
                  {[
                    "Personal review by a real insurance professional",
                    "Written report: coverage, exclusions, gaps and recommendations",
                    "Tailored to your property, claims history and concerns",
                    "Delivered in 3–5 business days",
                    "Policy and report stored in your account",
                  ].map((feature) => (
                    <li key={feature} className="flex items-center gap-2">
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-primary" />
                      <span className="text-sm">{feature}</span>
                    </li>
                  ))}
                </ul>
                <Link to={ctaTo} className={cn(buttonVariants(), "w-full", ctaHidden)}>
                  {staff ? "Go to queue" : "Get My Policy Reviewed"}
                  <ArrowRight className="ml-2 h-4 w-4" />
                </Link>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>30-Minute Call</CardTitle>
                <CardDescription>Optional add-on once your review is ready</CardDescription>
                <div className="mt-4">
                  <span className="text-4xl font-bold">+{callPrice}</span>
                  <span className="text-muted-foreground"> per review</span>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                <ul className="space-y-3">
                  {[
                    "One-on-one call with your reviewer",
                    "Walk through the findings together",
                    "Ask questions about your specific situation",
                    "Decide on next steps with confidence",
                  ].map((feature) => (
                    <li key={feature} className="flex items-center gap-2">
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-primary" />
                      <span className="text-sm">{feature}</span>
                    </li>
                  ))}
                </ul>
                <p className="text-sm text-muted-foreground">
                  Added from your review page after it's delivered. Only pay for it if you want it.
                </p>
              </CardContent>
            </Card>
          </div>
        </div>
      </section>

      {/* FAQ */}
      <section id="faq" className="bg-muted/50 py-24 scroll-mt-20">
        <div className="container mx-auto px-4">
          <div className="mx-auto max-w-3xl">
            <h2 className="mb-10 text-center text-3xl font-bold tracking-tight sm:text-4xl">Common questions</h2>
            <div className="space-y-6">
              {FAQ.map(({ q, a }) => (
                <div key={q}>
                  <h3 className="mb-2 flex items-start gap-2 font-semibold">
                    <Shield className="mt-1 h-4 w-4 shrink-0 text-primary" />
                    {q}
                  </h3>
                  <p className="pl-6 text-muted-foreground">{a}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* CTA Section */}
      <section className="bg-primary py-24 text-primary-foreground">
        <div className="container mx-auto px-4">
          <div className="mx-auto max-w-3xl text-center">
            <Lock className="mx-auto mb-6 h-12 w-12" />
            <h2 className="mb-4 text-3xl font-bold tracking-tight sm:text-4xl">
              Ready to Know What's Really in Your Policy?
            </h2>
            <p className="mb-8 text-lg text-primary-foreground/90">
              Upload your policy today and get a personal review from someone who knows where the problems hide.
            </p>
            <Link to={ctaTo} className={cn(buttonVariants({ size: "lg", variant: "secondary" }), ctaHidden)}>
              {staff ? "Go to queue" : `Get My Policy Reviewed — ${reviewPrice}`}
              <ArrowRight className="ml-2 h-4 w-4" />
            </Link>
          </div>
        </div>
      </section>

      <footer className="border-t py-8">
        <div className="container mx-auto max-w-3xl px-4 text-center">
          <img src="/logo-red.svg" alt="Vetted Coverage" width={144} height={20} className="mx-auto mb-6 h-5 w-auto" />
          <Disclaimer />
          <p className="mt-4 text-xs text-muted-foreground">&copy; {new Date().getFullYear()} Vetted Coverage</p>
        </div>
      </footer>
    </div>
  );
}
