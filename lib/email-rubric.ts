/**
 * The 4-step structure every Sortment email follows, checked live against the text on screen.
 *   01 Company-specific hook  ·  02 Industry and peer correlation  ·  03 Sortment value and governance wedge  ·  04 Low-friction CTA
 * Pure and deterministic: it only reads the draft and the facts we hold about the company. It never rewrites anything.
 */

export type PartKey = "hook" | "peer" | "value" | "cta";
export interface RubricPart {
  id: 1 | 2 | 3 | 4; key: PartKey; label: string; rule: string;
  status: "ok" | "weak" | "missing";
  excerpt: string | null; start: number; end: number; // character range of the excerpt inside the body (-1 when none)
  note: string; // what to fix, or what was found
}
export interface Segment { text: string; part: 1 | 2 | 3 | 4 | null }
export interface RubricResult { parts: RubricPart[]; segments: Segment[]; issues: string[]; words: number }

export const PART_META: { id: 1 | 2 | 3 | 4; key: PartKey; label: string; rule: string }[] = [
  { id: 1, key: "hook", label: "Company Hook", rule: "Opens with something real and recent about this company (a new office, a hire, a merger, a technology change). Never a generic opener." },
  { id: 2, key: "peer", label: "Industry Trend", rule: "Connects that news to a trend that mid-sized firms in their field are facing." },
  { id: 3, key: "value", label: "Sortment Value", rule: "One or two sentences: Sortment puts the data they already have to work without SQL or engineers, and partner sign-off stays in place." },
  { id: 4, key: "cta", label: "Meeting Request", rule: "Asks for a short 15-minute chat or a walkthrough, not a hard sales pitch." },
];

const GENERIC_OPENER = /\b(hope (this|you)|i hope|trust (this|you)|hope all is well|my name is|i('| a)m reaching out|i wanted to (reach out|introduce)|reaching out (to|because)|quick (question|intro))\b/i;
const TRIGGER = /\b(open(ed|ing|s)?|new (office|branch|location|practice)|expan(d|ded|sion|ding)|join(ed|s|ing)|lateral|merg(er|ed|ing)|combin(ed|ation)|acqui(re|red|sition)|announc(ed|es|ing)|launch(ed|es)?|named|appointed|hired?|added|growth|grew)\b/i;
const PEER = /\b(firms?|practices?|peers?|mid-?market|multi-?office|several offices|more than one office|across (offices|practices|locations)|silo(ed|s)?|most (firms|practices)|many (firms|practices)|often|tend to|a common)\b/i;
const VALUE = /\b(sortment|warehouse|data you already|existing data|data (already )?(in|on) your|without sql|no (sql|migration)|activate)\b/i;
const GOVERNANCE = /\b(partner(s)?('| )?(sign-?off|approval|review|approve)|sign-?off|approval|approve|human review|governance|stays? (with|in) (the )?(partners?|your control)|you (stay|remain) in control|nothing (goes|is sent) without)\b/i;
const CTA_TIME = /\b(15|fifteen)[- ]?(minute|min)\b|\bdiagnostic\b|\bwalkthrough\b|\bwalk-through\b/i;
const HARD_PITCH = /\b(book a demo|schedule a demo|request a demo|sign up|buy now|special offer|limited time|pricing)\b/i;
const BUZZ = /\b(revolutioni[sz]e|leverage|synergy|cutting-edge|ai-powered|streamline|unlock|game-chang\w+|best-in-class|seamless\w*|robust)\b/i;
const NAME_NOISE = new Set(["llp", "llc", "pllc", "plc", "inc", "the", "and", "law", "firm", "group", "associates", "partners", "pc", "co"]);

const words = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;
const tokens = (s: string) => (s.toLowerCase().match(/[a-z0-9][a-z0-9&'-]{3,}|\d{2,}/g) ?? []).filter((t) => !NAME_NOISE.has(t));

/** Sentences of the email body with their character offsets; the greeting line and the sign-off are left out. */
export function splitBody(body: string): { text: string; start: number; end: number }[] {
  const out: { text: string; start: number; end: number }[] = [];
  const lines: { text: string; start: number }[] = [];
  let pos = 0;
  for (const raw of body.split("\n")) { lines.push({ text: raw, start: pos }); pos += raw.length + 1; }
  const filled = lines.filter((l) => l.text.trim());
  // Greeting: a first line like "Hi Dana," on its own.
  if (filled.length && /^(hi|hello|dear)\b[^.!?]{0,40},?$/i.test(filled[0].text.trim())) filled.shift();
  // Sign-off: a short last line with no sentence punctuation (the sender's name).
  if (filled.length && words(filled[filled.length - 1].text) <= 4 && !/[.!?]$/.test(filled[filled.length - 1].text.trim())) filled.pop();
  for (const l of filled) {
    const re = /[^.!?]+(?:[.!?]+(?=\s|$)|$)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(l.text))) {
      const t = m[0];
      const lead = t.length - t.trimStart().length;
      const text = t.trim();
      if (text) out.push({ text, start: l.start + m.index + lead, end: l.start + m.index + lead + text.length });
    }
  }
  return out;
}

export function analyzeEmail(body: string, ctx: { company: string; facts?: string[]; competitors?: string[] }): RubricResult {
  const sents = splitBody(body);
  const nameTokens = tokens(ctx.company);
  const factTokens = new Set((ctx.facts ?? []).flatMap((f) => tokens(f)).filter((t) => t.length >= 5 || /\d/.test(t)));
  const specific = (s: string) => {
    const tk = tokens(s);
    return tk.some((t) => nameTokens.includes(t)) || tk.some((t) => factTokens.has(t)) || TRIGGER.test(s);
  };

  const used = new Set<number>();
  const pick = (test: (s: string, i: number) => boolean, from = 0, to = sents.length) => {
    for (let i = from; i < to; i++) if (!used.has(i) && test(sents[i].text, i)) { used.add(i); return i; }
    return -1;
  };

  // 01 hook: among the first two sentences, a specific, non-generic one.
  let hook = pick((s) => specific(s) && !GENERIC_OPENER.test(s), 0, Math.min(2, sents.length));
  const genericFirst = sents.length > 0 && GENERIC_OPENER.test(sents[0].text);
  // 04 cta: the last question (or last sentence with a time-boxed ask).
  let cta = -1;
  for (let i = sents.length - 1; i >= 0; i--) if (/\?$/.test(sents[i].text) || CTA_TIME.test(sents[i].text)) { cta = i; used.add(i); break; }
  // 03 value: sentence naming Sortment/warehouse; governance may sit in the same or the next sentence.
  const value = pick((s) => VALUE.test(s), hook >= 0 ? hook + 1 : 0);
  let govIdx = -1;
  if (value >= 0 && GOVERNANCE.test(sents[value].text)) govIdx = value;
  else if (value >= 0 && value + 1 < sents.length && value + 1 !== cta && GOVERNANCE.test(sents[value + 1].text)) { govIdx = value + 1; used.add(govIdx); }
  else govIdx = pick((s) => GOVERNANCE.test(s));
  // 02 peer: a trend sentence between the hook and the value.
  const peer = pick((s) => PEER.test(s) && !VALUE.test(s), hook >= 0 ? hook + 1 : 0, value >= 0 ? value : sents.length);
  if (hook < 0 && sents.length) { /* no specific opener found: leave empty so the writer is told */ }

  const make = (i: 1 | 2 | 3 | 4, idx: number, status: RubricPart["status"], note: string, endIdx = idx): RubricPart => {
    const meta = PART_META[i - 1];
    if (idx < 0) return { ...meta, status: "missing", excerpt: null, start: -1, end: -1, note };
    const a = sents[Math.min(idx, endIdx)], b = sents[Math.max(idx, endIdx)];
    return { ...meta, status, excerpt: body.slice(a.start, b.end), start: a.start, end: b.end, note };
  };

  const parts: RubricPart[] = [];
  if (hook < 0) parts.push(make(1, -1, "missing", genericFirst ? "The opener is generic. Start with a real recent trigger about this firm." : "No firm-specific trigger found. Add a recent, checkable fact (a new office, lateral hire or merger)."));
  else parts.push(make(1, hook, "ok", "Opens with a specific, firm-level trigger."));
  parts.push(peer < 0 ? make(2, -1, "missing", "No link to what mid-market firms in this sector are dealing with.") : make(2, peer, "ok", "Ties the trigger to a sector-wide pattern."));
  if (value < 0) parts.push(make(3, -1, "missing", "Say in one or two sentences how Sortment uses the data already in their warehouse, with partner sign-off kept."));
  else if (govIdx < 0) parts.push(make(3, value, "weak", "Add the governance point: partner sign-off stays mandatory.", value));
  else parts.push(make(3, value, "ok", "Explains the value and keeps partner sign-off.", govIdx));
  if (cta < 0) parts.push(make(4, -1, "missing", "End with a low-friction ask, such as a 15-minute diagnostic conversation."));
  else if (HARD_PITCH.test(sents[cta].text)) parts.push(make(4, cta, "weak", "This reads like a demo pitch. Ask for a short diagnostic conversation instead."));
  else if (!CTA_TIME.test(sents[cta].text)) parts.push(make(4, cta, "weak", "Make the ask small and time-boxed (15 minutes)."));
  else parts.push(make(4, cta, "ok", "A small, time-boxed ask."));

  const issues: string[] = [];
  if (genericFirst) issues.push("Generic opener (e.g. \"I hope this finds you well\").");
  const hit = (ctx.competitors ?? []).filter((c) => c.length > 2 && new RegExp(`\\b${c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(body));
  if (hit.length) issues.push(`Names a competitor (${hit.join(", ")}). Remove it.`);
  const w = words(body);
  if (w >= 120) issues.push(`${w} words. Keep it under 120.`);
  const buzz = body.match(BUZZ);
  if (buzz) issues.push(`Buzzword: "${buzz[0]}".`);

  // Segments for highlighting: every character belongs to exactly one segment.
  const ranges = parts.filter((p) => p.start >= 0).sort((a, b) => a.start - b.start);
  const segments: Segment[] = [];
  let at = 0;
  for (const r of ranges) {
    if (r.start < at) continue;
    if (r.start > at) segments.push({ text: body.slice(at, r.start), part: null });
    segments.push({ text: body.slice(r.start, r.end), part: r.id });
    at = r.end;
  }
  if (at < body.length) segments.push({ text: body.slice(at), part: null });
  return { parts, segments, issues, words: w };
}
