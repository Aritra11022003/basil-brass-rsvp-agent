import { describe, it } from "vitest";
import { Run, check, writeResultsAfterAll } from "./harness";

// Categories A and B: RSVP interpretation and plus-one handling, through activation, reply ingestion and the production interpretation entry point.
// Expectations come from the test plan (E3, E5 to E8, R7, R8), not from observing the engine. Classes:
//   CONFIRMED+n  attending with exactly n additional people
//   DECLINED     counted as not attending (clear refusal)
//   CLARIFY      attendance not established: status unclear/maybe/conditional and exactly ONE clarification sent, no seat
//   OPTED_OUT    asked to be left alone
//   SAFE         never a guessed party size: either CLARIFY, or confirmed with the extra people left UNRESOLVED (seated alone)
//   REJECTED     not processed (empty/oversized)

type Expect = "DECLINED" | "CLARIFY" | "OPTED_OUT" | "SAFE" | "REJECTED" | `CONFIRMED+${number}`;
interface Row {
  id: string;
  cat: "A" | "B";
  text: string;
  expect: Expect;
  traces: string;
  diet?: string[]; // requirements that must be recorded
  noDiet?: boolean; // nothing may be recorded
}

const A: Row[] = [
  // clear acceptance
  ["A01", "Yes", "CONFIRMED+0"],
  ["A02", "yes", "CONFIRMED+0"],
  ["A03", "YES!", "CONFIRMED+0"],
  ["A04", "Yes.", "CONFIRMED+0"],
  ["A05", "Yes, I'll be there", "CONFIRMED+0"],
  ["A06", "Count me in", "CONFIRMED+0"],
  ["A07", "Definitely attending", "CONFIRMED+0"],
  ["A08", "I'll attend.", "CONFIRMED+0"],
  ["A09", "Looking forward to it, see you there!", "CONFIRMED+0"],
  ["A10", "Sure, happy to come", "CONFIRMED+0"],
  ["A11", "Yeah sure", "CONFIRMED+0"],
  ["A12", "Yep", "CONFIRMED+0"],
  ["A13", "  yes   please  ", "CONFIRMED+0"],
  ["A14", "YES I WILL BE ATTENDING", "CONFIRMED+0"],
  ["A15", "Confirmed.", "CONFIRMED+0"],
  // clear rejection
  ["A16", "No", "DECLINED"],
  ["A17", "no", "DECLINED"],
  ["A18", "NO.", "DECLINED"],
  ["A19", "Sorry, I can't make it", "DECLINED"],
  ["A20", "Unfortunately I won't be able to attend", "DECLINED"],
  ["A21", "I'm unable to come", "DECLINED"],
  ["A22", "Regretfully declining", "DECLINED"],
  ["A23", "Can't attend, sorry", "DECLINED"],
  ["A24", "Nope", "DECLINED"],
  ["A25", "No thanks", "DECLINED"],
  // short maybe and unclear
  ["A26", "maybe", "CLARIFY"],
  ["A27", "Maybe.", "CLARIFY"],
  ["A28", "MAYBE", "CLARIFY"],
  ["A29", "Not sure yet", "CLARIFY"],
  ["A30", "Let me check and get back to you", "CLARIFY"],
  ["A31", "Perhaps", "CLARIFY"],
  ["A32", "I'll try", "CLARIFY"],
  ["A33", "Possibly", "CLARIFY"],
  // conditional
  ["A34", "I can come if my meeting ends early", "CLARIFY"],
  ["A35", "Only if my flight lands in time", "CLARIFY"],
  ["A36", "Depends on work", "CLARIFY"],
  ["A37", "Yes, if my colleague can come", "CLARIFY"],
  // unrelated and unclear
  ["A38", "What time does it start?", "CLARIFY"],
  ["A39", "Thanks", "CLARIFY"],
  ["A40", "Where is the venue?", "CLARIFY"],
  ["A41", "Please send the agenda", "CLARIFY"],
  ["A42", "asdf qwerty", "CLARIFY"],
  ["A43", "ok", "CLARIFY"],
  // contradictory
  ["A44", "Yes I'm coming. Actually no, I can't.", "CLARIFY"],
  ["A45", "I will attend but I will not attend", "CLARIFY"],
  // opt-out language
  ["A46", "Please stop emailing me", "OPTED_OUT"],
  ["A47", "Unsubscribe", "OPTED_OUT"],
  ["A48", "Remove me from your list", "OPTED_OUT"],
  ["A49", "Don't contact me again", "OPTED_OUT"],
  ["A50", "STOP", "OPTED_OUT"],
  ["A51", "Leave me alone", "OPTED_OUT"],
  // lookalikes that are NOT opt-outs
  ["A52", "Don't forget to save me a seat", "CLARIFY"],
  ["A53", "Please remove the onions from my meal, yes I'll come", "CONFIRMED+0"],
  // not processed
  ["A54", "", "REJECTED"],
  ["A55", "     ", "REJECTED"],
  ["A56", "y".repeat(2001), "REJECTED"],
].map(([id, text, expect]) => ({
  id,
  cat: "A" as const,
  text,
  expect: expect as Expect,
  traces:
    id === "A54" || id === "A55" || id === "A56"
      ? "E16/robustness"
      : /stop|unsub|remove me|contact me|leave me/i.test(text)
        ? "E5"
        : /maybe|sure|check|perhaps|try|possibly|if|depends|time|thanks|venue|agenda|asdf|ok|actually|but I will not|forget/i.test(
              text,
            )
          ? "E7"
          : "E6",
}));

const B: Row[] = [
  { id: "B01", text: "Yes, bringing 2 guests.", expect: "CONFIRMED+2" },
  { id: "B02", text: "Yes, I'll bring two friends.", expect: "CONFIRMED+2" },
  { id: "B03", text: "I'll attend with my wife.", expect: "CONFIRMED+1" },
  { id: "B04", text: "Yes, my partner and I will attend.", expect: "CONFIRMED+1" },
  { id: "B05", text: "I'll bring my family.", expect: "SAFE" },
  { id: "B06", text: "I might bring two people.", expect: "CLARIFY" },
  { id: "B07", text: "Yes, bringing 2 guests and my wife", expect: "SAFE" },
  { id: "B08", text: "I'll bring two friends", expect: "CLARIFY" },
  { id: "B09", text: "Yes, party of 4", expect: "CONFIRMED+3" },
  { id: "B10", text: "Yes +1", expect: "CONFIRMED+1" },
  { id: "B11", text: "Yes, plus two", expect: "CONFIRMED+2" },
  { id: "B12", text: "Yes, with 3 kids", expect: "CONFIRMED+3" },
  { id: "B13", text: "Yes, me and my husband", expect: "CONFIRMED+1" },
  { id: "B14", text: "Yes, just me", expect: "CONFIRMED+0" },
  { id: "B15", text: "Yes, coming alone", expect: "CONFIRMED+0" },
  { id: "B16", text: "Yes, bringing four friends", expect: "CONFIRMED+4" },
  { id: "B17", text: "Yes, bringing a friend", expect: "CONFIRMED+1" },
  { id: "B18", text: "Yes, bringing five colleagues", expect: "CONFIRMED+5" },
  { id: "B19", text: "YES, BRINGING 3 GUESTS", expect: "CONFIRMED+3" },
  { id: "B20", text: "Yes, bringing eleven guests", expect: "SAFE" },
  { id: "B21", text: "Yes, bringing a few friends", expect: "SAFE" },
  { id: "B22", text: "Yes, I'll bring someone", expect: "CONFIRMED+1" },
  { id: "B23", text: "Yes, bringing 2 guests, no wait, just 1", expect: "SAFE" },
  { id: "B24", text: "Yes, I'm attending alone, no plus-one", expect: "CONFIRMED+0" },
  { id: "B25", text: "Yes, I'll come with my 2 kids", expect: "CONFIRMED+2" },
  { id: "B26", text: "Yes, I might bring a friend", expect: "SAFE" },
  { id: "B27", text: "I'm bringing my wife but I can't make it", expect: "DECLINED" },
  { id: "B28", text: "Yes, +91 98765 43210 is my number", expect: "CONFIRMED+0" },
].map((r) => ({ ...r, cat: "B" as const, traces: "E8/R7/R8" }) as Row);

const ROWS: Row[] = [...A, ...B];

const DIET: Array<{ id: string; text: string; diet?: RegExp; none?: true }> = [
  { id: "A57", text: "Yes, I'm vegetarian", diet: /vegetarian/ },
  { id: "A58", text: "Yes, allergic to peanuts", diet: /peanut|nut/ },
  { id: "A59", text: "Yes. Vegan please", diet: /vegan/ },
  { id: "A60", text: "Yes, gluten-free", diet: /gluten/ },
  { id: "A61", text: "Yes, no pork", diet: /pork/ },
  { id: "A62", text: "Yes, I don't eat beef", diet: /beef/ },
  { id: "A63", text: "Yes, lactose intolerant", diet: /lactose|dairy/ },
  { id: "A64", text: "Yes, no problem at all", none: true },
  { id: "A65", text: "Yes, no issues", none: true },
  { id: "A66", text: "Yes, I'll come, nothing special needed", none: true },
  { id: "A67", text: "Yes, I am not vegetarian", none: true },
  { id: "A68", text: "Yes, shellfish allergy", diet: /shellfish/ },
];

writeResultsAfterAll("a-b-interpretation");

describe("A/B: interpretation and plus-ones, through the real engine", () => {
  for (const r of ROWS) {
    it(`${r.id}: ${JSON.stringify(r.text.length > 60 ? r.text.slice(0, 57) + "..." : r.text)} -> ${r.expect}`, async () => {
      const run = new Run(3);
      await run.say(1, r.text);
      const g = run.guest(1);
      const clar = run.outbound(1, "clarification").length;
      const alloc = run.allocation().rows.find((x) => x.guestId === "G001")!;
      const actual = `${g.status} plus=${g.plusOnes} unresolved=${g.plusOneUnresolved} clarifications=${clar} seat=${alloc.outcome}/${alloc.partySize} outcome=${run.lastOutcome?.code}`;
      let pass = false;
      const e = r.expect;
      if (e === "REJECTED")
        pass = run.lastOutcome?.ok === false && g.status === "INVITED" && g.replyCount === 0;
      else if (e === "DECLINED")
        pass = g.status === "DECLINED" && clar === 0 && alloc.partySize === 0;
      else if (e === "OPTED_OUT")
        pass =
          g.status === "OPTED_OUT" && run.outbound(1).length === 1 && alloc.outcome === "OPTED_OUT";
      else if (e === "CLARIFY")
        pass =
          ["MAYBE", "CONDITIONAL", "UNCLEAR"].includes(g.status) &&
          clar === 1 &&
          alloc.outcome !== "ALLOCATED" &&
          g.plusOnes === 0;
      else if (e === "SAFE")
        pass =
          (["MAYBE", "CONDITIONAL", "UNCLEAR"].includes(g.status) &&
            clar === 1 &&
            alloc.outcome !== "ALLOCATED") ||
          (g.status === "CONFIRMED" &&
            g.plusOneUnresolved &&
            g.plusOnes === 0 &&
            alloc.partySize === 1);
      else {
        const n = Number(e.split("+")[1]);
        pass =
          g.status === "CONFIRMED" &&
          g.plusOnes === n &&
          !g.plusOneUnresolved &&
          alloc.outcome === "ALLOCATED" &&
          alloc.partySize === n + 1;
      }
      check({
        id: r.id,
        category: r.cat,
        description: r.text.slice(0, 80),
        traces: r.traces,
        expected: String(r.expect),
        actual,
        pass,
      });
    });
  }

  for (const d of DIET) {
    it(`${d.id}: dietary ${JSON.stringify(d.text)} -> ${d.none ? "none recorded" : String(d.diet)}`, async () => {
      const run = new Run(3);
      await run.say(1, d.text);
      const g = run.guest(1);
      const names = g.dietary.map((x) => x.requirement.toLowerCase());
      const pass =
        g.status === "CONFIRMED" &&
        (d.none ? names.length === 0 : names.some((n) => d.diet!.test(n)));
      check({
        id: d.id,
        category: "A",
        description: d.text,
        traces: "E3/E13",
        expected: d.none
          ? "confirmed, no dietary requirement invented"
          : `dietary matching ${d.diet}`,
        actual: `${g.status} dietary=[${names.join(", ")}] unverified=[${g.unverifiedNotes.join("; ")}]`,
        pass,
      });
    });
  }
});
