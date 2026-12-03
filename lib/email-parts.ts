// Split an email into its four editable parts and put it back together. Pure TypeScript (client and server).
//
//   greeting  "Hi Dana,"
//   part 1    Company Hook          } these two share a paragraph in the written email
//   part 2    Industry Trend        }
//   part 3    Sortment Value
//   part 4    Meeting Request
//   sign-off  the sender's name
//
// The split uses the same reading of the email as the on-screen checklist (analyzeEmail), so the boxes always match the checklist.
// It is only offered when joining the pieces back gives exactly the same words, so editing a part can never lose text.

import { analyzeEmail, PART_META } from "./email-rubric";

export type PartId = 1 | 2 | 3 | 4;
export interface EmailParts { greeting: string; parts: Record<PartId, string>; signoff: string }

const squash = (s: string) => s.replace(/\s+/g, " ").trim();

/** Join the pieces the way the written emails are laid out: hook and trend share a paragraph; value and ask each get their own. */
export function composeEmail(e: EmailParts): string {
  const p = e.parts;
  const blocks = [e.greeting.trim(), [p[1], p[2]].map((x) => x.trim()).filter(Boolean).join(" "), p[3].trim(), p[4].trim(), e.signoff.trim()].filter(Boolean);
  return blocks.join("\n\n");
}

/**
 * Break a body into greeting, four parts and sign-off. Returns null when the email does not split cleanly (text that belongs to no part would be lost),
 * in which case the screen offers one big box instead.
 */
export function splitEmail(body: string, ctx: { company: string; facts?: string[]; competitors?: string[] }): EmailParts | null {
  const r = analyzeEmail(body, ctx);
  const ranged = r.parts.filter((p) => p.start >= 0).sort((a, b) => a.start - b.start);
  if (!ranged.length) return null;
  const parts: Record<PartId, string> = { 1: "", 2: "", 3: "", 4: "" };
  for (const p of r.parts) if (p.start >= 0) parts[p.id] = body.slice(p.start, p.end).trim();
  const greeting = body.slice(0, ranged[0].start).trim();
  const signoff = body.slice(ranged[ranged.length - 1].end).trim();
  // Text between two parts that no part owns would vanish on re-compose: refuse the split rather than lose it.
  for (let i = 0; i + 1 < ranged.length; i++) if (squash(body.slice(ranged[i].end, ranged[i + 1].start))) return null;
  const e: EmailParts = { greeting, parts, signoff };
  return squash(composeEmail(e)) === squash(body) ? e : null;
}

/** The body with one part replaced (or, if that part was missing, added in its natural place). Other text is untouched. */
export function replacePart(e: EmailParts, id: PartId, text: string): EmailParts {
  return { ...e, parts: { ...e.parts, [id]: text.replace(/\s+/g, " ").trim() } };
}

export const PART_LABEL: Record<PartId, string> = Object.fromEntries(PART_META.map((m) => [m.id, m.label])) as Record<PartId, string>;
export const partNumber = (id: PartId) => `0${id}`;
