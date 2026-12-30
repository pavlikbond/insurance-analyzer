import type { ReactNode } from "react";
import { SiteFooter } from "@/components/SiteFooter";

export const CONTACT_EMAIL = "support@vettedcoverage.com";

export function ContactLink() {
  return (
    <a href={`mailto:${CONTACT_EMAIL}`} className="text-primary hover:underline">
      {CONTACT_EMAIL}
    </a>
  );
}

export interface LegalSection {
  title: string;
  body: ReactNode;
}

interface LegalPageProps {
  title: string;
  path: string;
  updated: string;
  intro: ReactNode;
  sections: LegalSection[];
}

export function LegalPage({ title, path, updated, intro, sections }: LegalPageProps) {
  return (
    <div>
      {/* React moves these into <head> */}
      <title>{`${title} | Vetted Coverage`}</title>
      <link rel="canonical" href={`https://vettedcoverage.com${path}`} />

      <main className="container mx-auto max-w-3xl px-4 py-16">
        <h1 className="text-4xl font-bold tracking-tight">{title}</h1>
        <p className="mt-2 text-sm text-muted-foreground">Last updated {updated}</p>
        <p className="mt-6">{intro}</p>
        {sections.map((section) => (
          <section key={section.title} className="mt-10">
            <h2 className="mb-3 text-2xl">{section.title}</h2>
            <div className="space-y-3 text-muted-foreground [&_ul]:list-disc [&_ul]:space-y-2 [&_ul]:pl-6">
              {section.body}
            </div>
          </section>
        ))}
      </main>

      <SiteFooter />
    </div>
  );
}
