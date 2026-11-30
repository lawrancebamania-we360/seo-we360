// Slack member IDs for the team, so the #seo digest can @mention people
// (SN-1). Keyed by first name (lower-case), matched to the dashboard profile's
// first name. Member IDs aren't secrets - they're visible to everyone in the
// workspace. Someone missing here is shown by name, without a ping.

export const SLACK_MEMBER_IDS: Record<string, string> = {
  tanu: "U0BPS9ENZSQ",
  soumya: "U0B823RH9U3",
  leena: "U0AFHSVH73J",
  aditya: "U057J9SBZ37",
  dinesh: "U02RQCSMDNV",
  namrata: "U0C4YU37U0Z",
  lokesh: "U0365F7CVRT",
  naveen: "U0C4WRX2S2W",
  lawrance: "U0APZFAB2Q7",
};

/** "<@U123>" for a known person, else their first name in bold. */
export function slackMention(fullName: string | null | undefined): string {
  const first = (fullName ?? "").trim().split(/\s+/)[0] ?? "";
  const id = SLACK_MEMBER_IDS[first.toLowerCase()];
  if (id) return `<@${id}>`;
  return first ? `*${first}*` : "*Unassigned*";
}
