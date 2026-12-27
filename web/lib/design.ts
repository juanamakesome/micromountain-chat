/** Canva-style Design Canvas types, presets, starter templates, and full-res PNG/PDF exporters. */

export type DesignPreset = "ig-square" | "ig-story" | "tv-menu" | "flyer";
export type DesignLayerType = "text" | "badge" | "image" | "shape";
export type DesignFont = "display" | "sans" | "mono";

export interface DesignBackground {
  color: string;
  gradient_to?: string | null;
  gradient_angle?: number;
  image_id?: string | null;
  overlay_opacity?: number;
}

export interface DesignLayer {
  id: string;
  type: DesignLayerType;
  /** Percentage coordinates (0-100) relative to canvas width/height */
  x: number;
  y: number;
  w: number;
  h: number;
  text?: string;
  image_id?: string;
  fit?: "contain" | "cover";
  font?: DesignFont;
  font_size?: number;
  bold?: boolean;
  align?: "left" | "center" | "right";
  color?: string;
  bg_color?: string;
  radius?: number;
  shadow?: boolean;
  opacity?: number;
}

export interface DesignScene {
  preset: DesignPreset;
  width: number;
  height: number;
  background: DesignBackground;
  layers: DesignLayer[];
}

export const DESIGN_PRESETS: Record<
  DesignPreset,
  { label: string; short: string; width: number; height: number }
> = {
  "ig-square": { label: "Instagram Square (1080×1080)", short: "1:1 Post", width: 1080, height: 1080 },
  "ig-story": { label: "Story / Reel (1080×1920)", short: "9:16 Story", width: 1080, height: 1920 },
  "tv-menu": { label: "TV Menu Slide (1920×1080)", short: "16:9 Menu", width: 1920, height: 1080 },
  flyer: { label: "Printable Flyer (8.5×11)", short: "Flyer", width: 1275, height: 1650 },
};

export interface DesignTemplate {
  id: string;
  name: string;
  scene: DesignScene;
}

export const DESIGN_TEMPLATES: DesignTemplate[] = [
  {
    id: "new-drop",
    name: "New Drop Promo",
    scene: {
      preset: "ig-square",
      width: 1080,
      height: 1080,
      background: {
        color: "#0e2219",
        gradient_to: "#1b3d2c",
        gradient_angle: 145,
        overlay_opacity: 0.25,
      },
      layers: [
        {
          id: "badge-1",
          type: "badge",
          x: 32,
          y: 8,
          w: 36,
          h: 8,
          text: "FRESH DROP",
          font: "mono",
          font_size: 28,
          bold: true,
          align: "center",
          color: "#0e2219",
          bg_color: "#e4c265",
          radius: 999,
          shadow: false,
          opacity: 1,
        },
        {
          id: "title-1",
          type: "text",
          x: 8,
          y: 20,
          w: 84,
          h: 18,
          text: "WEEKEND INDICA\nSPECIAL",
          font: "display",
          font_size: 74,
          bold: true,
          align: "center",
          color: "#faf6ec",
          shadow: true,
          opacity: 1,
        },
        {
          id: "card-1",
          type: "shape",
          x: 16,
          y: 44,
          w: 68,
          h: 34,
          bg_color: "#143023",
          radius: 32,
          shadow: true,
          opacity: 0.9,
        },
        {
          id: "sub-1",
          type: "text",
          x: 20,
          y: 52,
          w: 60,
          h: 18,
          text: "Drop a product cutout here\nor ask Tina to style it",
          font: "sans",
          font_size: 34,
          bold: false,
          align: "center",
          color: "#a7c8b6",
          shadow: false,
          opacity: 0.9,
        },
        {
          id: "price-1",
          type: "badge",
          x: 26,
          y: 83,
          w: 48,
          h: 9,
          text: "28g · $99 ALL WEEKEND",
          font: "sans",
          font_size: 32,
          bold: true,
          align: "center",
          color: "#0e2219",
          bg_color: "#6ce82b",
          radius: 999,
          shadow: true,
          opacity: 1,
        },
      ],
    },
  },
  {
    id: "daily-deal",
    name: "Daily Deal Card",
    scene: {
      preset: "ig-square",
      width: 1080,
      height: 1080,
      background: {
        color: "#22151b",
        gradient_to: "#522536",
        gradient_angle: 135,
        overlay_opacity: 0.2,
      },
      layers: [
        {
          id: "deal-tag",
          type: "badge",
          x: 28,
          y: 10,
          w: 44,
          h: 8,
          text: "TODAY ONLY",
          font: "mono",
          font_size: 28,
          bold: true,
          align: "center",
          color: "#22151b",
          bg_color: "#f6c967",
          radius: 999,
          shadow: false,
          opacity: 1,
        },
        {
          id: "deal-headline",
          type: "text",
          x: 8,
          y: 26,
          w: 84,
          h: 24,
          text: "20% OFF\nPRE-ROLLS",
          font: "display",
          font_size: 92,
          bold: true,
          align: "center",
          color: "#fff8f0",
          shadow: true,
          opacity: 1,
        },
        {
          id: "deal-sub",
          type: "text",
          x: 12,
          y: 58,
          w: 76,
          h: 14,
          text: "Sativa · Hybrid · Indica\nIn-store pickup while supplies last",
          font: "sans",
          font_size: 36,
          bold: false,
          align: "center",
          color: "#f3cfd9",
          shadow: false,
          opacity: 1,
        },
        {
          id: "deal-footer",
          type: "text",
          x: 15,
          y: 84,
          w: 70,
          h: 8,
          text: "OPEN DAILY 10 AM – 10 PM",
          font: "mono",
          font_size: 26,
          bold: true,
          align: "center",
          color: "#f6c967",
          shadow: false,
          opacity: 0.95,
        },
      ],
    },
  },
  {
    id: "cozy-editorial",
    name: "Cozy Editorial",
    scene: {
      preset: "ig-square",
      width: 1080,
      height: 1080,
      background: {
        color: "#f9f1e4",
        gradient_to: "#f4dfe5",
        gradient_angle: 160,
        overlay_opacity: 0.1,
      },
      layers: [
        {
          id: "ed-badge",
          type: "badge",
          x: 34,
          y: 10,
          w: 32,
          h: 7,
          text: "STAFF PICK",
          font: "sans",
          font_size: 26,
          bold: true,
          align: "center",
          color: "#ffffff",
          bg_color: "#b8566b",
          radius: 999,
          shadow: false,
          opacity: 1,
        },
        {
          id: "ed-title",
          type: "text",
          x: 10,
          y: 23,
          w: 80,
          h: 22,
          text: "Autumn Harvest\nCollection",
          font: "display",
          font_size: 82,
          bold: true,
          align: "center",
          color: "#3c2831",
          shadow: false,
          opacity: 1,
        },
        {
          id: "ed-body",
          type: "text",
          x: 14,
          y: 52,
          w: 72,
          h: 18,
          text: "Small-batch craft cultivars\ncurated for cozy evenings",
          font: "sans",
          font_size: 36,
          bold: false,
          align: "center",
          color: "#6e515e",
          shadow: false,
          opacity: 1,
        },
        {
          id: "ed-pill",
          type: "badge",
          x: 28,
          y: 80,
          w: 44,
          h: 8,
          text: "ASK AT THE COUNTER",
          font: "sans",
          font_size: 26,
          bold: true,
          align: "center",
          color: "#ffffff",
          bg_color: "#2a8a6e",
          radius: 999,
          shadow: false,
          opacity: 1,
        },
      ],
    },
  },
  {
    id: "tv-menu",
    name: "TV Menu Board",
    scene: {
      preset: "tv-menu",
      width: 1920,
      height: 1080,
      background: {
        color: "#0b1318",
        gradient_to: "#132620",
        gradient_angle: 120,
        overlay_opacity: 0.2,
      },
      layers: [
        {
          id: "tv-tag",
          type: "badge",
          x: 5,
          y: 8,
          w: 22,
          h: 9,
          text: "FEATURED MENU",
          font: "mono",
          font_size: 28,
          bold: true,
          align: "center",
          color: "#0b1318",
          bg_color: "#6ce82b",
          radius: 999,
          shadow: false,
          opacity: 1,
        },
        {
          id: "tv-title",
          type: "text",
          x: 5,
          y: 22,
          w: 50,
          h: 22,
          text: "CRAFT FLOWER\n& LIVE RESIN",
          font: "display",
          font_size: 76,
          bold: true,
          align: "left",
          color: "#f2f7fb",
          shadow: true,
          opacity: 1,
        },
        {
          id: "tv-list",
          type: "text",
          x: 5,
          y: 52,
          w: 48,
          h: 34,
          text: "• 3.5g Craft Eighths — from $34\n• 28g Value Ounces — from $99\n• Live Resin 1g Carts — $42",
          font: "sans",
          font_size: 34,
          bold: false,
          align: "left",
          color: "#c9d9e4",
          shadow: false,
          opacity: 1,
        },
        {
          id: "tv-box",
          type: "shape",
          x: 58,
          y: 12,
          w: 36,
          h: 76,
          bg_color: "#162925",
          radius: 36,
          shadow: true,
          opacity: 0.9,
        },
        {
          id: "tv-placeholder",
          type: "text",
          x: 62,
          y: 44,
          w: 28,
          h: 12,
          text: "Drop product cutout\nhere",
          font: "sans",
          font_size: 30,
          bold: false,
          align: "center",
          color: "#89a89d",
          shadow: false,
          opacity: 0.9,
        },
      ],
    },
  },
];

export function createDefaultDesignScene(templateId = "new-drop"): DesignScene {
  const tpl = DESIGN_TEMPLATES.find((t) => t.id === templateId) || DESIGN_TEMPLATES[0];
  return JSON.parse(JSON.stringify(tpl.scene)) as DesignScene;
}

export function parseDesignScene(content: string): DesignScene {
  if (!content || !content.trim()) {
    return createDefaultDesignScene("new-drop");
  }
  try {
    const parsed = JSON.parse(content) as Partial<DesignScene>;
    const preset: DesignPreset =
      parsed.preset && parsed.preset in DESIGN_PRESETS ? parsed.preset : "ig-square";
    const dims = DESIGN_PRESETS[preset];
    return {
      preset,
      width: dims.width,
      height: dims.height,
      background: {
        color: parsed.background?.color || "#10211a",
        gradient_to: parsed.background?.gradient_to || null,
        gradient_angle: parsed.background?.gradient_angle ?? 135,
        image_id: parsed.background?.image_id || null,
        overlay_opacity: parsed.background?.overlay_opacity ?? 0.25,
      },
      layers: Array.isArray(parsed.layers) ? parsed.layers : [],
    };
  } catch {
    return createDefaultDesignScene("new-drop");
  }
}

export function fontFamilyCss(font?: DesignFont): string {
  if (font === "display") return '"Fraunces", Georgia, serif';
  if (font === "mono") return '"IBM Plex Mono", ui-monospace, monospace';
  return '"Nunito", ui-sans-serif, system-ui, sans-serif';
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function roundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const paragraphs = text.split("\n");
  const lines: string[] = [];
  for (const para of paragraphs) {
    const words = para.split(/\s+/);
    let current = "";
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidth || !current) {
        current = candidate;
      } else {
        lines.push(current);
        current = word;
      }
    }
    lines.push(current);
  }
  return lines;
}

/** Render a DesignScene at full target resolution onto an HTMLCanvasElement. */
export async function renderDesignToCanvas(scene: DesignScene): Promise<HTMLCanvasElement> {
  const dims = DESIGN_PRESETS[scene.preset] || DESIGN_PRESETS["ig-square"];
  const W = dims.width;
  const H = dims.height;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;

  if (typeof document !== "undefined" && document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch {
      // ignore font wait errors
    }
  }

  // 1. Background fill or gradient
  if (scene.background.gradient_to) {
    const rad = (((scene.background.gradient_angle ?? 135) - 90) * Math.PI) / 180;
    const cx = W / 2;
    const cy = H / 2;
    const len = Math.hypot(W, H) / 2;
    const grad = ctx.createLinearGradient(
      cx - Math.cos(rad) * len,
      cy - Math.sin(rad) * len,
      cx + Math.cos(rad) * len,
      cy + Math.sin(rad) * len
    );
    grad.addColorStop(0, scene.background.color || "#10211a");
    grad.addColorStop(1, scene.background.gradient_to);
    ctx.fillStyle = grad;
  } else {
    ctx.fillStyle = scene.background.color || "#10211a";
  }
  ctx.fillRect(0, 0, W, H);

  // 2. Background photo + scrim
  if (scene.background.image_id) {
    const bgImg = await loadImage(`/api/files/${scene.background.image_id}`);
    if (bgImg) {
      const scale = Math.max(W / bgImg.width, H / bgImg.height);
      const dw = bgImg.width * scale;
      const dh = bgImg.height * scale;
      ctx.drawImage(bgImg, (W - dw) / 2, (H - dh) / 2, dw, dh);
      const overlay = scene.background.overlay_opacity ?? 0.25;
      if (overlay > 0) {
        ctx.fillStyle = `rgba(0,0,0,${overlay})`;
        ctx.fillRect(0, 0, W, H);
      }
    }
  }

  const fontScale = Math.min(W, H) / 1080;

  // 3. Layers
  for (const layer of scene.layers) {
    const lx = (layer.x / 100) * W;
    const ly = (layer.y / 100) * H;
    const lw = (layer.w / 100) * W;
    const lh = (layer.h / 100) * H;

    ctx.save();
    ctx.globalAlpha = layer.opacity ?? 1;

    if (layer.shadow) {
      ctx.shadowColor = "rgba(0, 0, 0, 0.38)";
      ctx.shadowBlur = Math.round(24 * fontScale);
      ctx.shadowOffsetY = Math.round(10 * fontScale);
    }

    if (layer.type === "shape") {
      roundedRectPath(ctx, lx, ly, lw, lh, (layer.radius ?? 24) * fontScale);
      ctx.fillStyle = layer.bg_color || "#1b362b";
      ctx.fill();
    } else if (layer.type === "badge") {
      roundedRectPath(ctx, lx, ly, lw, lh, (layer.radius ?? 999) * fontScale);
      ctx.fillStyle = layer.bg_color || "#e4c265";
      ctx.fill();
      ctx.shadowColor = "transparent";
      const fSize = Math.round((layer.font_size ?? 28) * fontScale);
      ctx.font = `${layer.bold !== false ? "700" : "500"} ${fSize}px ${fontFamilyCss(layer.font)}`;
      ctx.fillStyle = layer.color || "#10211a";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(layer.text || "", lx + lw / 2, ly + lh / 2, lw - 24 * fontScale);
    } else if (layer.type === "text") {
      const fSize = Math.round((layer.font_size ?? 48) * fontScale);
      ctx.font = `${layer.bold !== false ? "700" : "400"} ${fSize}px ${fontFamilyCss(layer.font)}`;
      ctx.fillStyle = layer.color || "#ffffff";
      const align = layer.align || "center";
      ctx.textAlign = align;
      ctx.textBaseline = "top";
      const lines = wrapCanvasText(ctx, layer.text || "", lw);
      const lineH = fSize * 1.22;
      const totalH = lines.length * lineH;
      const startY = ly + Math.max(0, (lh - totalH) / 2);
      const anchorX = align === "left" ? lx : align === "right" ? lx + lw : lx + lw / 2;
      lines.forEach((line, idx) => {
        ctx.fillText(line, anchorX, startY + idx * lineH);
      });
    } else if (layer.type === "image" && layer.image_id) {
      const img = await loadImage(`/api/files/${layer.image_id}`);
      if (img) {
        const radius = (layer.radius ?? 0) * fontScale;
        if (radius > 0) {
          roundedRectPath(ctx, lx, ly, lw, lh, radius);
          ctx.clip();
        }
        const fit = layer.fit || "contain";
        const scale =
          fit === "cover"
            ? Math.max(lw / img.width, lh / img.height)
            : Math.min(lw / img.width, lh / img.height);
        const dw = img.width * scale;
        const dh = img.height * scale;
        ctx.drawImage(img, lx + (lw - dw) / 2, ly + (lh - dh) / 2, dw, dh);
      }
    }
    ctx.restore();
  }

  return canvas;
}

function safeStem(title: string): string {
  return (title.trim().replace(/[^a-zA-Z0-9._ -]+/g, "_") || "design").slice(0, 80);
}

export async function exportDesignPng(scene: DesignScene, title: string): Promise<void> {
  const canvas = await renderDesignToCanvas(scene);
  const url = canvas.toDataURL("image/png");
  const a = document.createElement("a");
  a.href = url;
  a.download = `${safeStem(title)}.png`;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/** Build a valid single-page PDF 1.4 wrapping a crisp JPEG image (zero external libraries). */
export async function exportDesignPdf(scene: DesignScene, title: string): Promise<void> {
  const canvas = await renderDesignToCanvas(scene);
  const jpegDataUrl = canvas.toDataURL("image/jpeg", 0.94);
  const b64 = jpegDataUrl.split(",")[1] || "";
  const binStr = atob(b64);
  const imgBytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i++) imgBytes[i] = binStr.charCodeAt(i);

  // Page size in PDF points (72 pt/in), keeping exact aspect ratio scaled to max 612pt wide
  const ptW = 612;
  const ptH = Math.round((canvas.height / canvas.width) * ptW);

  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [0];
  let byteLen = 0;

  const pushStr = (s: string) => {
    const b = enc.encode(s);
    chunks.push(b);
    byteLen += b.length;
  };
  const pushBytes = (b: Uint8Array) => {
    chunks.push(b);
    byteLen += b.length;
  };

  pushStr("%PDF-1.4\n");

  offsets.push(byteLen);
  pushStr("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");

  offsets.push(byteLen);
  pushStr("2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n");

  offsets.push(byteLen);
  pushStr(
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${ptW} ${ptH}] ` +
      `/Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>\nendobj\n`
  );

  offsets.push(byteLen);
  pushStr(
    `4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${canvas.width} /Height ${canvas.height} ` +
      `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${imgBytes.length} >>\nstream\n`
  );
  pushBytes(imgBytes);
  pushStr("\nendstream\nendobj\n");

  const contentStream = `q\n${ptW} 0 0 ${ptH} 0 0 cm\n/Im0 Do\nQ\n`;
  offsets.push(byteLen);
  pushStr(
    `5 0 obj\n<< /Length ${contentStream.length} >>\nstream\n${contentStream}endstream\nendobj\n`
  );

  const xrefPos = byteLen;
  pushStr(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`);
  for (let i = 1; i < offsets.length; i++) {
    pushStr(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`);
  }
  pushStr(
    `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`
  );

  const merged = new Uint8Array(byteLen);
  let cursor = 0;
  for (const c of chunks) {
    merged.set(c, cursor);
    cursor += c.length;
  }

  const blob = new Blob([merged], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${safeStem(title)}.pdf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
