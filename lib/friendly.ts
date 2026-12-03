import type { Company } from "./ui-types";

/** Plain-language labels for the screens: fit badges, status tags, the eight "why it fits" pillars, initials. Pure. */

export type FitTone = "strong" | "good" | "possible" | "weak" | "none";
export interface FitLabel { label: string; tone: FitTone }
export function fitLabel(score: number | null | undefined): FitLabel {
  if (score == null) return { label: "Not scored yet", tone: "none" };
  if (score >= 80) return { label: "Strong Fit", tone: "strong" };
  if (score >= 65) return { label: "Good Fit", tone: "good" };
  if (score >= 50) return { label: "Possible Fit", tone: "possible" };
  return { label: "Weak Fit", tone: "weak" };
}
/** Tailwind classes for each tone: badge, bar. */
export const FIT_CLASS: Record<FitTone, { badge: string; bar: string }> = {
  strong: { badge: "border-emerald-200 bg-emerald-50 text-emerald-700", bar: "bg-emerald-500" },
  good: { badge: "border-indigo-200 bg-indigo-50 text-indigo-700", bar: "bg-indigo-500" },
  possible: { badge: "border-amber-200 bg-amber-50 text-amber-700", bar: "bg-amber-500" },
  weak: { badge: "border-slate-200 bg-slate-100 text-slate-600", bar: "bg-slate-400" },
  none: { badge: "border-slate-200 bg-slate-100 text-slate-500", bar: "bg-slate-300" },
};

export type StatusLabel = "Approved" | "Sent" | "Ready to Email" | "Needs Review" | "Contact Found";
/**
 * One friendly tag per company:
 *   Sent / Approved        the email has been sent, or approved by a person
 *   Ready to Email         a draft exists and its contact has a verified email
 *   Needs Review           a draft exists but the contact's email is not verified yet
 *   Contact Found          a contact was found but there is no draft yet
 * (no tag when none of those is true yet)
 */
export function statusTag(c: Pick<Company, "draft" | "contacts" | "rejected">): StatusLabel | null {
  if (c.rejected) return null;
  if (c.draft?.sentAt) return "Sent";
  if (c.draft?.humanVerified) return "Approved";
  const primary = c.contacts.find((k) => k.isPrimary) ?? c.contacts[0];
  const verified = !!primary?.email && (primary.verificationStatus === "valid" || primary.verificationStatus === "accept_all");
  if (c.draft) return verified ? "Ready to Email" : "Needs Review";
  if (c.contacts.length) return "Contact Found";
  return null;
}
export const STATUS_CLASS: Record<StatusLabel, string> = {
  Approved: "border-emerald-200 bg-emerald-50 text-emerald-700",
  Sent: "border-slate-200 bg-slate-100 text-slate-600",
  "Ready to Email": "border-orange-200 bg-orange-50 text-orange-700",
  "Needs Review": "border-amber-200 bg-amber-50 text-amber-700",
  "Contact Found": "border-sky-200 bg-sky-50 text-sky-700",
};

/** The eight scoring pillars in plain English. */
export const PILLARS: { id: string; name: string; ask: string }[] = [
  { id: "industry_fit", name: "Right industry", ask: "Does it work in an industry you target?" },
  { id: "geography_fit", name: "In your region", ask: "Is it based where you sell?" },
  { id: "headcount_in_range", name: "Right size", ask: "Is the team the size you want?" },
  { id: "revenue_in_range", name: "Revenue fits", ask: "Does its revenue fit your range?" },
  { id: "multi_location", name: "Several offices", ask: "Does it run more than one office?" },
  { id: "lean_marketing", name: "Small marketing team", ask: "Is its marketing team small, so it needs help?" },
  { id: "legacy_tool_detected", name: "Uses tools you connect to", ask: "Does it use tools that keep client data in separate places?" },
  { id: "growth_or_ma_signal", name: "Growing right now", ask: "Is it opening offices, merging, or hiring for outreach, lifecycle, email/SMS, growth or research roles?" },
];
export type PillarState = "full" | "partial" | "none";
export const pillarState = (points: number, max: number): PillarState => (points >= max ? "full" : points > 0 ? "partial" : "none");
export const PILLAR_WORD: Record<PillarState, string> = { full: "Strong match", partial: "Partial match", none: "Not a match" };

export function initials(name: string): string {
  const words = name.replace(/[^A-Za-z0-9&\s]/g, " ").split(/\s+/).filter((w) => w && !/^(llp|llc|plc|pllc|pc|the|and|inc)$/i.test(w));
  if (!words.length) return "?";
  return (words.length === 1 ? words[0].slice(0, 2) : words[0][0] + words[1][0]).toUpperCase();
}
const AVATAR_TINTS = [
  "bg-indigo-100 text-indigo-700", "bg-violet-100 text-violet-700", "bg-emerald-100 text-emerald-700",
  "bg-orange-100 text-orange-700", "bg-sky-100 text-sky-700", "bg-teal-100 text-teal-700", "bg-amber-100 text-amber-700", "bg-rose-100 text-rose-700",
];
export const avatarTint = (name: string) => AVATAR_TINTS[[...name].reduce((a, c) => a + c.charCodeAt(0), 0) % AVATAR_TINTS.length];
