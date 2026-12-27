import type { Conversation, ConversationColor } from "./types";

export interface SessionColorMeta {
  id: ConversationColor;
  label: string;
  dot: string;
  roseyIdle: string;
  roseyActive: string;
  roseyIcon: string;
  alpineDot: string;
}

export const SESSION_COLORS: readonly SessionColorMeta[] = [
  {
    id: "rose",
    label: "Dusty Rose",
    dot: "#d46c82",
    roseyIdle:
      "border-[#eed1d8] bg-[#fdf0f3]/75 text-[#5b3b46] hover:border-[#e3b7c2] hover:bg-[#fae3e9]",
    roseyActive:
      "border-[#d98c9e] bg-gradient-to-r from-[#fae1e7] to-[#f7d8e1] text-[#3c232d] shadow-[0_3px_12px_rgba(184,86,107,0.14)]",
    roseyIcon: "text-[#c45b72]",
    alpineDot: "#f472b6",
  },
  {
    id: "mint",
    label: "Plumbob Mint",
    dot: "#3aa682",
    roseyIdle:
      "border-[#cde9de] bg-[#effaf5]/75 text-[#335248] hover:border-[#a9d9c7] hover:bg-[#e1f5ec]",
    roseyActive:
      "border-[#6cc4a4] bg-gradient-to-r from-[#def5eb] to-[#d4f0e4] text-[#213e35] shadow-[0_3px_12px_rgba(42,138,110,0.14)]",
    roseyIcon: "text-[#2a8a6e]",
    alpineDot: "#34d399",
  },
  {
    id: "lavender",
    label: "Wisteria",
    dot: "#9474bd",
    roseyIdle:
      "border-[#dfd3ee] bg-[#f5f0fc]/75 text-[#493b5c] hover:border-[#c8b3e3] hover:bg-[#ece2f9]",
    roseyActive:
      "border-[#b194d6] bg-gradient-to-r from-[#ebe0f9] to-[#e3d5f7] text-[#322444] shadow-[0_3px_12px_rgba(139,106,176,0.15)]",
    roseyIcon: "text-[#7d5ba6]",
    alpineDot: "#c084fc",
  },
  {
    id: "honey",
    label: "Vanilla Honey",
    dot: "#cf9342",
    roseyIdle:
      "border-[#eeddc0] bg-[#fdf6e8]/80 text-[#57442a] hover:border-[#e2c697] hover:bg-[#faedd4]",
    roseyActive:
      "border-[#dfb168] bg-gradient-to-r from-[#fbedd3] to-[#f8e4bf] text-[#3f2e18] shadow-[0_3px_12px_rgba(184,130,51,0.14)]",
    roseyIcon: "text-[#b87f2d]",
    alpineDot: "#facc15",
  },
  {
    id: "sea",
    label: "Ariel Sea",
    dot: "#5792c7",
    roseyIdle:
      "border-[#cfe1f2] bg-[#eef6fd]/75 text-[#334b63] hover:border-[#adc9e4] hover:bg-[#e1effb]",
    roseyActive:
      "border-[#7fb0dc] bg-gradient-to-r from-[#dfeefb] to-[#d3e7f9] text-[#22384e] shadow-[0_3px_12px_rgba(87,146,199,0.14)]",
    roseyIcon: "text-[#427cb0]",
    alpineDot: "#38bdf8",
  },
  {
    id: "peach",
    label: "Warm Peach",
    dot: "#d98566",
    roseyIdle:
      "border-[#f1d6c9] bg-[#fdf2ec]/80 text-[#5c3e32] hover:border-[#e6ba9f] hover:bg-[#fbe6db]",
    roseyActive:
      "border-[#e39f83] bg-gradient-to-r from-[#fbe3d6] to-[#f9d8c7] text-[#42291f] shadow-[0_3px_12px_rgba(217,133,102,0.14)]",
    roseyIcon: "text-[#c46e4e]",
    alpineDot: "#fb923c",
  },
] as const;

const COLOR_MAP: Record<ConversationColor, SessionColorMeta> = Object.fromEntries(
  SESSION_COLORS.map((c) => [c.id, c])
) as Record<ConversationColor, SessionColorMeta>;

function hashString(input: string): number {
  let h = 0;
  for (let i = 0; i < input.length; i++) {
    h = (h * 31 + input.charCodeAt(i)) | 0;
  }
  return Math.abs(h);
}

/**
 * Returns a conversation's explicit color, or deterministically derives a
 * harmonious color from its project_id (so project chats group together) or id.
 */
export function resolveSessionColor(conv: Pick<Conversation, "id" | "project_id" | "color">): SessionColorMeta {
  if (conv.color && COLOR_MAP[conv.color]) {
    return COLOR_MAP[conv.color];
  }
  const seed = conv.project_id || conv.id;
  return SESSION_COLORS[hashString(seed) % SESSION_COLORS.length];
}
