import { describe, expect, it } from "vitest";
import { extractThinking } from "@/components/MessageItem";
import { parseSseBlock } from "@/lib/api";
import { computeLineDiff, parseCsv, serializeCsv } from "@/lib/csv";
import { createDefaultDesignScene, parseDesignScene } from "@/lib/design";
import {
  buildSandboxedPreviewDoc,
  isSafeImageUrl,
  isSafeLinkUrl,
} from "@/lib/urlSafety";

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

describe("URL & preview security helpers", () => {
  it("allows only local attachment/static images and raster data URIs", () => {
    expect(isSafeImageUrl("/api/files/abc-123")).toBe(true);
    expect(isSafeImageUrl("/images/edna-icon.webp")).toBe(true);
    expect(isSafeImageUrl("data:image/png;base64,iVBORw0KGgo=")).toBe(true);

    // Blocks external exfiltration URLs, path traversal, and SVG data URIs
    expect(isSafeImageUrl("https://evil.example/leak?secret=123")).toBe(false);
    expect(isSafeImageUrl("http://192.168.1.1/pixel.png")).toBe(false);
    expect(isSafeImageUrl("/images/../secret.png")).toBe(false);
    expect(isSafeImageUrl("data:image/svg+xml;base64,PHN2Zz4=")).toBe(false);
    expect(isSafeImageUrl("javascript:alert(1)")).toBe(false);
  });

  it("allows safe link schemes and blocks javascript/data/protocol-relative URLs", () => {
    expect(isSafeLinkUrl("https://fastapi.tiangolo.com")).toBe(true);
    expect(isSafeLinkUrl("http://example.com/test")).toBe(true);
    expect(isSafeLinkUrl("mailto:user@example.com")).toBe(true);
    expect(isSafeLinkUrl("#section-1")).toBe(true);
    expect(isSafeLinkUrl("/api/files/abc-123")).toBe(true);

    expect(isSafeLinkUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeLinkUrl("data:text/html,<script>alert(1)</script>")).toBe(false);
    expect(isSafeLinkUrl("//evil.example/phish")).toBe(false);
  });

  it("injects restrictive CSP meta into sandboxed HTML/SVG previews", () => {
    const htmlDoc = buildSandboxedPreviewDoc(
      "html",
      "<html><head><title>Test</title></head><body>Hi</body></html>",
      "#000",
      "#fff"
    );
    expect(htmlDoc).toContain('http-equiv="Content-Security-Policy"');
    expect(htmlDoc).toContain("default-src 'none'");

    const svgDoc = buildSandboxedPreviewDoc("svg", "<svg></svg>", "#000", "#fff");
    expect(svgDoc).toContain('http-equiv="Content-Security-Policy"');
    expect(svgDoc).toContain("<svg></svg>");
  });
});
