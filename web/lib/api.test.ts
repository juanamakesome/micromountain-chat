import { describe, expect, it } from "vitest";
import { extractThinking } from "@/components/MessageItem";
import { parseSseBlock } from "@/lib/api";
import { computeLineDiff, parseCsv, serializeCsv } from "@/lib/csv";
import { createDefaultDesignScene, parseDesignScene } from "@/lib/design";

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

describe("CSV utilities", () => {
  it("round-trips quoted commas and escaped quotes", () => {
    const raw = 'Name,Note,Amount\n"Smith, Jenn","Said ""hello""",42\nBob,Plain,10';
    const rows = parseCsv(raw);
    expect(rows).toEqual([
      ["Name", "Note", "Amount"],
      ["Smith, Jenn", 'Said "hello"', "42"],
      ["Bob", "Plain", "10"],
    ]);
    expect(serializeCsv(rows)).toBe(raw);
  });

  it("computes line diffs between document versions", () => {
    const diff = computeLineDiff("Line 1\nOld line\nLine 3", "Line 1\nNew line\nLine 3");
    expect(diff).toEqual([
      { type: "same", text: "Line 1" },
      { type: "remove", text: "Old line" },
      { type: "add", text: "New line" },
      { type: "same", text: "Line 3" },
    ]);
  });
});

describe("Design Canvas helpers", () => {
  it("parses valid design scenes and falls back cleanly on invalid input", () => {
    const def = createDefaultDesignScene("new-drop");
    expect(def.preset).toBe("ig-square");
    expect(def.layers.length).toBeGreaterThan(0);

    const parsed = parseDesignScene(JSON.stringify(def));
    expect(parsed.width).toBe(1080);
    expect(parsed.height).toBe(1080);

    const fallback = parseDesignScene("not-json");
    expect(fallback.preset).toBe("ig-square");
    expect(fallback.layers.length).toBeGreaterThan(0);
  });
});
