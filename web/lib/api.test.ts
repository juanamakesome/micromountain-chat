import { describe, expect, it } from "vitest";
import { extractThinking } from "@/components/MessageItem";
import { parseSseBlock } from "@/lib/api";

describe("parseSseBlock", () => {
  it("parses typed SSE events", () => {
    const parsed = parseSseBlock('event: token\ndata: {"text":"Hello"}');
    expect(parsed).toEqual({ event: "token", data: { text: "Hello" } });
  });

  it("returns null on empty or malformed blocks", () => {
    expect(parseSseBlock("   ")).toBeNull();
    expect(parseSseBlock("event: token\ndata: not-json")).toBeNull();
  });
});

describe("extractThinking", () => {
  it("extracts inline <think> tags and merges explicit thinking", () => {
    const result = extractThinking("<think>step 1</think>\nFinal answer", "extra");
    expect(result.thinking).toBe("extra\n\nstep 1");
    expect(result.body).toBe("Final answer");
  });

  it("handles unclosed <think> tag while streaming", () => {
    const result = extractThinking("<think>still reasoning...");
    expect(result.thinking).toBe("still reasoning...");
    expect(result.body).toBe("");
  });
});
