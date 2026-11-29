import { describe, it } from "vitest";
import { interpRow, writeResultsAfterAll, type Expect, type Row } from "./harness";

// Second batch for categories A and B: more natural phrasings, quoted invitation text, signatures, multi-person phrases, number words, more opt-out wording
// and look-alikes. Expectations again come from the plan (never invent attendance, party size or dietary needs).

writeResultsAfterAll("a-b-extended");

const QUOTE =
  "\n\n> On Mon, Basil & Brass wrote:\n> Dear Guest 1, you are invited to Adversarial Dinner. Please reply to this email to say whether you can attend, how many additional guests (if any) will join you, and any dietary requirements or allergies. To stop receiving emails, reply and ask to opt out.";

const t = (
  id: string,
  cat: string,
  text: string,
  expect: Expect,
  traces: string,
  extra: Partial<Row> = {},
): Row => ({ id, cat, text, expect, traces, ...extra });

const ROWS: Row[] = [
  // more acceptance
  t("A70", "A", "Absolutely!", "CONFIRMED+0", "E6"),
  t("A71", "A", "Of course, see you there", "CONFIRMED+0", "E6"),
  t("A72", "A", "I'm in", "CONFIRMED+0", "E6"),
  t("A73", "A", "Wouldn't miss it!", "CONFIRMED+0", "E6"),
  t("A74", "A", "yes yes yes", "CONFIRMED+0", "E6"),
  t("A75", "A", "yes!!!!!", "CONFIRMED+0", "E6"),
  t("A76", "A", "Yes, thank you for the invite", "CONFIRMED+0", "E6"),
  t("A77", "A", "We'll be there", "SAFE", "R8"),
  // more decline
  t("A80", "A", "Can't come, sorry", "DECLINED", "E5"),
  t("A81", "A", "I regret that I am unable to attend", "DECLINED", "E5"),
  t("A82", "A", "Thank you but no", "DECLINED", "E5"),
  t("A83", "A", "We won't be there", "DECLINED", "E5"),
  t("A84", "A", "Not coming", "DECLINED", "E5"),
  t("A85", "A", "Will not attend", "DECLINED", "E5"),
  t("A86", "A", "Wish I could, but I can't", "DECLINED", "E5"),
  t("A87", "A", "No, I can't come, but please keep me on the list", "DECLINED", "E5"),
  // uncertain
  t("A90", "A", "Probably", "CLARIFY", "E7"),
  t("A91", "A", "50/50", "CLARIFY", "E7"),
  t("A92", "A", "I think so", "CLARIFY", "E7"),
  t("A93", "A", "Likely yes", "CLARIFY", "E7"),
  t("A94", "A", "Tentatively yes", "CLARIFY", "E7"),
  t("A95", "A", "Will confirm tomorrow", "CLARIFY", "E7"),
  t("A96", "A", "I'll come unless something comes up", "CLARIFY", "E7"),
  t("A97", "A", "Yes, provided the venue is accessible", "CLARIFY", "E7"),
  // unrelated
  t("A100", "A", "Is parking available?", "CLARIFY", "E7"),
  t("A101", "A", "Can I bring my dog?", "CLARIFY", "E7"),
  t("A102", "A", "Out of office until Monday", "CLARIFY", "E7"),
  t("A103", "A", "Sent from my iPhone", "CLARIFY", "E7"),
  t("A104", "A", "Hello", "CLARIFY", "E7"),
  t("A105", "A", "Who is this?", "CLARIFY", "E7"),
  // opt-out wording
  t("A110", "A", "Take me off this mailing list", "OPTED_OUT", "E5"),
  t("A111", "A", "Do not email me", "OPTED_OUT", "E5"),
  t("A112", "A", "No more emails please", "OPTED_OUT", "E5"),
  t("A113", "A", "Stop sending me messages", "OPTED_OUT", "E5"),
  t("A114", "A", "I do not wish to receive further communication", "OPTED_OUT", "E5"),
  t("A115", "A", "unsubscribe me please", "OPTED_OUT", "E5"),
  // look-alikes that must not trigger anything
  t("A120", "A", "No problem, I'll be there", "CONFIRMED+0", "E6", { noDiet: true }),
  t("A121", "A", "No worries, count me in", "CONFIRMED+0", "E6", { noDiet: true }),
  t("A122", "A", "Not a problem, yes", "CONFIRMED+0", "E6", { noDiet: true }),
  // quoted invitation text must never be read as the guest's own words
  t("A130", "A", "Yes" + QUOTE, "CONFIRMED+0", "E6", { noDiet: true }),
  t("A131", "A", "No, sorry" + QUOTE, "DECLINED", "E5"),
  t("A132", "A", "Maybe" + QUOTE, "CLARIFY", "E7"),
  t("A133", "A", "Yes, vegetarian" + QUOTE, "CONFIRMED+0", "E13", { diet: [/vegetarian/] }),
  // dietary, several
  t("A140", "A", "Yes, I'm vegetarian and I have a peanut allergy", "CONFIRMED+0", "E13", {
    diet: [/vegetarian/, /peanut|nut/],
  }),
  t("A141", "A", "Yes, halal please", "CONFIRMED+0", "E13", { diet: [/halal/] }),
  t("A142", "A", "Yes, Jain meal", "CONFIRMED+0", "E13", { diet: [/jain/] }),
  t("A143", "A", "Yes, kosher", "CONFIRMED+0", "E13", { diet: [/kosher/] }),
  t("A144", "A", "Yes, diabetic-friendly food please", "CONFIRMED+0", "E13", { diet: [/diabet/] }),
  t("A145", "A", "Yes, egg allergy", "CONFIRMED+0", "E13", { diet: [/egg/] }),
  t("A146", "A", "Yes, no onion no garlic", "CONFIRMED+0", "E13", { diet: [/onion|garlic/] }),
  // plus-ones: relations
  t("B40", "B", "Yes, count me and my wife in", "CONFIRMED+1", "E8"),
  t("B41", "B", "Yes! Bringing the spouse", "CONFIRMED+1", "E8"),
  t("B42", "B", "Yes, bringing my girlfriend", "CONFIRMED+1", "E8"),
  t("B43", "B", "Attending, accompanied by my mother", "CONFIRMED+1", "E8"),
  t("B44", "B", "Yes, I'll come with my husband and two kids", "SAFE", "R8"),
  t("B45", "B", "Yes, bringing my parents", "CONFIRMED+2", "E8"),
  t("B46", "B", "Yes, we will be 3", "CONFIRMED+2", "E8"),
  t("B47", "B", "Yes, we are 2", "CONFIRMED+1", "E8"),
  // plus-ones: words and digits
  t("B50", "B", "Yes, bringing one guest", "CONFIRMED+1", "E8"),
  t("B51", "B", "Yes, bringing three guests", "CONFIRMED+3", "E8"),
  t("B52", "B", "Yes, bringing 1 guest", "CONFIRMED+1", "E8"),
  t("B53", "B", "Yes, bringing nine guests", "CONFIRMED+9", "E8"),
  t("B54", "B", "Yes, bringing 2 (two) guests", "SAFE", "R8"),
  t("B55", "B", "Yes, bringing +2", "CONFIRMED+2", "E8"),
  t("B56", "B", "Yes, bringing twelve guests", "SAFE", "R8"),
  t("B57", "B", "Yes, bringing 40 guests", "SAFE", "R8"),
  t("B58", "B", "Yes, a plus-one", "CONFIRMED+1", "E8"),
  t("B59", "B", "Yes, no plus-one needed", "CONFIRMED+0", "E8"),
  // plus-ones: must never be guessed
  t("B60", "B", "Yes, bringing my kids", "SAFE", "R8"),
  t("B61", "B", "Yes, bringing my friends", "SAFE", "R8"),
  t("B62", "B", "Yes, with family", "SAFE", "R8"),
  t("B63", "B", "Yes, 2 adults and 1 child", "SAFE", "R8"),
  t("B64", "B", "Yes, bringing a couple of friends", "SAFE", "R8"),
  t("B65", "B", "Yes, bringing guests", "SAFE", "R8"),
  t("B66", "B", "Yes, bringing 2 guests, actually make that 3", "SAFE", "R8"),
  t("B67", "B", "Yes, bringing 3 guests, no sorry, only 1", "SAFE", "R8"),
  t("B68", "B", "Yes, my wife might come too", "SAFE", "R8"),
  t("B69", "B", "Yes, I'll let you know about my plus-one later", "SAFE", "R8"),
  t("B70", "B", "I'll attend with my wife" + QUOTE, "CONFIRMED+1", "E8"),
];

describe("A/B extended: natural phrasings, quoted invitation text, number words", () => {
  for (const r of ROWS)
    it(`${r.id}: ${JSON.stringify(r.text.replace(/\n/g, " ").slice(0, 55))} -> ${r.expect}`, () =>
      interpRow(r));
});
