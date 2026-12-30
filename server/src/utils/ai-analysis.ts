import { GetObjectCommand } from "@aws-sdk/client-s3";
import OpenAI from "openai";
import pdfParse from "pdf-parse";
import { appConfig } from "../config/index.js";
import type { Document } from "../db/schema.js";
import { s3Client } from "./s3.js";

const openai = new OpenAI({
  apiKey: appConfig.openaiApiKey,
});

export const AI_MODEL = "gpt-4o-mini";

/**
 * Analysis prompt for OpenAI
 */
export const ANALYSIS_PROMPT = `You are an expert insurance policy analyst. Analyze the provided insurance policy document and provide a comprehensive, detailed report in Markdown format.

Please examine the document thoroughly and provide a well-structured Markdown report that includes:

1. **Executive Summary**: A comprehensive high-level overview of the policy that should be 3-5 paragraphs. Include:
   - Overall policy purpose and type
   - Key features and notable aspects
   - Most important coverage highlights
   - Any critical information policyholders should know upfront

2. **Key Terms & Conditions**: Extract and summarize important terms including:
   - Deductibles (amounts and types)
   - Coverage limits (per category and aggregate)
   - Premium amounts and payment terms
   - Policy period dates
   - Renewal terms

3. **Coverage Details**: Detailed breakdown of what is covered, including:
   - Types of coverage (property, liability, etc.)
   - Coverage amounts and limits
   - Specific protections and benefits
   - Any special endorsements or riders

4. **Exclusions**: List all exclusions, limitations, and what is NOT covered:
   - Common exclusions
   - Specific policy exclusions
   - Any conditions that void coverage

5. **Premiums & Payment Information**: 
   - Premium amounts (annual, monthly, etc.)
   - Payment schedule
   - Payment methods accepted
   - Late payment terms

6. **Potential Issues & Concerns**: Identify any:
   - Hidden clauses or fine print
   - Coverage gaps that policyholders should be aware of
   - Unusual terms or conditions
   - Areas where the policy might be insufficient

7. **Roofing & Siding Analysis** (if applicable): If this is a property insurance policy, analyze:
   - Roof coverage specifics
   - Siding coverage details
   - Any special conditions or limitations for these items

8. **Recommendations**: Provide actionable recommendations for the policyholder regarding:
   - Areas to review carefully
   - Questions to ask their agent
   - Potential improvements or additional coverage to consider

**IMPORTANT**: 
- Format your entire response as a well-structured Markdown document. Use proper Markdown syntax including:
  - Headers (##, ###) for section titles
  - **Bold** for important terms
  - Bullet points (-) for lists
  - Tables where appropriate
  - Clear section breaks
- DO NOT wrap your response in code blocks (do not use triple backticks with markdown or any other language identifier)
- Return the markdown directly as plain text, not inside a code fence

Be thorough but concise, and focus on actionable insights that help the policyholder understand their coverage.`;

export interface PolicyAnalysisResult {
  text: string;
  tokensUsed: number;
  model: string;
}

/** Remove a wrapping ```markdown code fence if the model added one. */
function stripCodeFence(text: string): string {
  let out = text.trim();
  if (out.startsWith("```markdown")) {
    out = out.replace(/^```markdown\s*/i, "").replace(/\s*```\s*$/, "");
  } else if (out.startsWith("```")) {
    out = out.replace(/^```\s*\w*\s*/i, "").replace(/\s*```\s*$/, "");
  }
  return out.trim();
}

type StoredDocument = Pick<Document, "s3Bucket" | "s3Key" | "originalFileName">;

/** Text of a PDF in S3. Null if it has none, such as a scan. */
async function readDocument(document: StoredDocument): Promise<string | null> {
  const s3Response = await s3Client.send(new GetObjectCommand({ Bucket: document.s3Bucket, Key: document.s3Key }));
  if (!s3Response.Body) {
    throw new Error("Failed to retrieve file from S3");
  }

  const chunks: Buffer[] = [];
  for await (const chunk of s3Response.Body as NodeJS.ReadableStream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }

  try {
    const { text } = await pdfParse(Buffer.concat(chunks));
    return text?.trim() ? text : null;
  } catch (error) {
    console.warn("[AI] Could not read a PDF", error);
    return null;
  }
}

/**
 * Download the documents of a case from S3, extract their text and ask the model for a Markdown analysis.
 * `context` is optional free text about the customer (e.g. intake answers) appended to the prompt.
 * Documents without readable text are named at the top of the result, so the reviewer knows to read them.
 * Throws if none can be read, or on any other failure; callers decide how to surface it.
 */
export async function runPolicyAnalysis(documents: StoredDocument[], context?: string): Promise<PolicyAnalysisResult> {
  const readable: string[] = [];
  const unreadable: string[] = [];
  for (const document of documents) {
    const text = await readDocument(document);
    if (text) readable.push(`## Document: ${document.originalFileName}\n\n${text}`);
    else unreadable.push(document.originalFileName);
  }
  if (readable.length === 0) {
    throw new Error("PDF appears to be empty or unreadable");
  }

  const contextBlock = context ? `\n\n---\n\nCustomer context (provided by the policyholder):\n\n${context}` : "";

  const completion = await openai.chat.completions.create({
    model: AI_MODEL,
    messages: [
      {
        role: "system",
        content: "You are an expert insurance policy analyst. Provide detailed, thorough analysis of insurance policies.",
      },
      {
        role: "user",
        content: `${ANALYSIS_PROMPT}${contextBlock}\n\n---\n\nInsurance Policy Documents:\n\n${readable.join("\n\n---\n\n")}`,
      },
    ],
    temperature: 0.3,
    max_tokens: 4000,
  });

  const raw = completion.choices[0]?.message?.content;
  if (!raw) {
    throw new Error("OpenAI did not return a valid response");
  }

  const note = unreadable.length ? `**Not included, because no text could be read:** ${unreadable.join(", ")}\n\n` : "";
  return { text: note + stripCodeFence(raw), tokensUsed: completion.usage?.total_tokens || 0, model: AI_MODEL };
}
