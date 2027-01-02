import { describe, expect, it } from "vitest";
import { passwordProblem } from "../utils/password-rules.js";

describe("new password rules", () => {
  it.each(["correct horse 1", "blue-kettle-river", "Tr4velling!soon", "ünïcode pass 9"])("accepts %s", (password) => {
    expect(passwordProblem(password)).toBeNull();
  });

  it.each([
    ["too short", "abc 12345"],
    ["no number or symbol", "correct horse"],
    ["no letter", "8274-1930-55"],
    ["a common word with extras", "Password123!"],
    ["few different characters", "aaaaaaaaa1"],
    ["too long", `a1${"bcdef".repeat(30)}`],
  ])("refuses one that is %s", (_why, password) => {
    expect(passwordProblem(password)).not.toBeNull();
  });
});
