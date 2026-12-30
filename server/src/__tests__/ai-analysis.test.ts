import { Readable } from "node:stream";
import { beforeEach, expect, it, vi } from "vitest";

const create = vi.hoisted(() => vi.fn());
vi.mock("openai", () => ({
  default: class {
    chat = { completions: { create } };
  },
}));
// The "PDF" is its own text
vi.mock("pdf-parse", () => ({
  default: async (content: Buffer) => {
    if (content.toString() === "broken") throw new Error("bad PDF");
    return { text: content.toString() };
  },
}));

import { runPolicyAnalysis } from "../utils/ai-analysis.js";
import { s3Client } from "../utils/s3.js";

const file = (name: string, text: string) => ({ s3Bucket: "b", s3Key: text, originalFileName: name });

beforeEach(() => {
  create.mockReset().mockResolvedValue({ choices: [{ message: { content: "Draft" } }] });
  vi.spyOn(s3Client, "send").mockImplementation((async (command: { input: { Key: string } }) => ({
    Body: Readable.from([Buffer.from(command.input.Key)]),
  })) as never);
});

it("reads every document, and names the ones it couldn't read", async () => {
  const { text } = await runPolicyAnalysis([file("home.pdf", "Policy text"), file("scan.pdf", " "), file("bad.pdf", "broken"), file("extra.pdf", "Endorsement text")]);
  const prompt = create.mock.calls[0][0].messages[1].content as string;
  for (const part of ["home.pdf", "Policy text", "extra.pdf", "Endorsement text"]) expect(prompt).toContain(part);
  expect(text).toContain("scan.pdf, bad.pdf");
  expect(text).toMatch(/Draft$/);
});

it("fails when no document can be read", async () => {
  await expect(runPolicyAnalysis([file("scan.pdf", " ")])).rejects.toThrow("unreadable");
  expect(create).not.toHaveBeenCalled();
});
