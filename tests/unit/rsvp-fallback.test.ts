import { describe, expect, it } from "vitest";
import { interpretFallback } from "@/lib/rsvp/fallback";
import { decide } from "@/lib/rsvp/interpretation";

const read = (m: string) => {
  const i = interpretFallback(m);
  return { i, d: decide(i) };
};

describe("deterministic fallback: attendance", () => {
  it.each([
    ["Yes, I will be there", "confirmed"],
    ["Count me in!", "confirmed"],
    ["Can't wait!", "confirmed"],
    ["Can't wait to be there, wouldn't miss it", "confirmed"],
    ["Thrilled to join you", "confirmed"],
    ["Happy to attend, thank you", "confirmed"],
    ["Sorry, I can't make it", "declined"],
    ["Unfortunately we will not be able to attend", "declined"],
    ["No", "declined"],
    ["no thanks", "declined"],
    ["Maybe, I will let you know", "maybe"],
    ["I might come, not sure yet", "maybe"],
    ["I can come only if my flight lands on time", "conditional"],
    ["Yes but actually no", "unclear"],
    ["Yes. No wait, I cannot make it.", "unclear"],
    ["What time does it start?", "unclear"],
    ["Call +91 98765 43210 to confirm", "unclear"],
  ])("%s -> %s", (message, expected) => {
    expect(read(message).d.attendance).toBe(expected);
  });

  it("reads an enthusiastic yes together with dietary needs and a party of two", () => {
    const { d } = read("Can't wait! I'm gluten free and my partner has a nut allergy, we are 2.");
    expect(d.attendance).toBe("confirmed");
    expect(d.plusOnesAccepted).toBe(1);
    expect(d.dietaryAccepted.map((x) => x.requirement).sort()).toEqual([
      "allergy: nut",
      "gluten-free",
    ]);
  });

  it("still treats a real refusal containing can't as a decline", () => {
    expect(read("I can't make it, sorry").d.attendance).toBe("declined");
    expect(read("Can't wait but I can't come").d.attendance).toBe("unclear");
  });

  it("does not treat an offer to help as a condition", () => {
    expect(read("Yes I'll be there, let me know if I can bring anything").d.attendance).toBe(
      "confirmed",
    );
  });

  it("does not treat 'no problem' or 'no allergies' as a decline", () => {
    expect(read("Yes, no problem at all").d.attendance).toBe("confirmed");
    expect(read("Yes I will come. No allergies.").d.attendance).toBe("confirmed");
  });
});

describe("deterministic fallback: plus-ones never invented", () => {
  it.each([
    ["Yes, +1", 1],
    ["Count me in plus two", 2],
    ["I'll attend with my wife", 1],
    ["Yes, party of 4", 3],
    ["Yes, just me", 0],
  ])("%s -> %s", (message, count) => {
    const { d } = read(message);
    expect(d.plusOnesAccepted).toBe(count);
    expect(d.plusOneAmbiguous).toBe(false);
  });

  it.each(["Yes, we will be there", "Yes, maybe bringing a friend", "I'll come with my family"])(
    "%s keeps the party at the guest alone and asks",
    (message) => {
      const { d } = read(message);
      expect(d.plusOnesAccepted).toBeNull();
      expect(d.plusOneAmbiguous).toBe(true);
      expect(d.needsClarification).toBe(true);
    },
  );

  it('does not read "one of us is vegetarian" as a party size', () => {
    const { d, i } = read("Yes, party of 3, one of us is vegetarian and I am allergic to peanuts");
    expect(d.plusOnesAccepted).toBe(2);
    expect(i.dietary.map((x) => x.requirement).sort()).toEqual(["allergy: peanuts", "vegetarian"]);
    expect(read("Yes, there will be 3 of us").d.plusOnesAccepted).toBe(2);
  });

  it("never reads a phone number as a plus-one count", () => {
    const { i } = read("Yes I will come, reach me on +91 98765 43210");
    expect(i.plusOnes.count).toBeNull();
    expect(i.plusOnes.ambiguous).toBe(false);
  });
});

describe("deterministic fallback: dietary", () => {
  it("quotes its evidence and never invents an allergy", () => {
    const { i } = read("Yes, I am allergic to peanuts and my wife is vegetarian");
    const names = i.dietary.map((d) => d.requirement);
    expect(names).toContain("allergy: peanuts");
    expect(names).toContain("vegetarian");
    for (const d of i.dietary)
      expect("Yes, I am allergic to peanuts and my wife is vegetarian").toContain(d.evidence);
  });

  it.each([
    "Yes, no allergies",
    "I am not vegetarian, yes I will come",
    "Yes, no dietary restrictions",
    "Yes. Not allergic to anything.",
  ])("%s -> no dietary items", (message) => {
    expect(read(message).i.dietary).toEqual([]);
  });
});

describe("deterministic fallback: opt-out", () => {
  it.each([
    "Please stop emailing me",
    "unsubscribe",
    "Remove me from your list",
    "Do not contact me again",
  ])("%s", (message) => {
    const { d } = read(message);
    expect(d.optOut).toBe(true);
    expect(d.optOutEvidence.length).toBeGreaterThan(0);
  });

  it("overrides a yes in the same message", () => {
    const { d } = read("Yes I'll come, but please stop emailing me");
    expect(d.optOut).toBe(true);
    expect(d.plusOnesAccepted).toBeNull();
  });
});

describe("plus-one phrasings without 'my' or 'our' (found while preparing the demonstration)", () => {
  it.each([
    ["Yes, bringing 2 guests.", 2],
    ["Yes I'll bring two friends", 2],
    ["coming, bringing three colleagues", 3],
    ["Yes, and I'll bring a friend.", 1],
  ])("%s -> %i additional people", (text, count) => {
    const d = decide(interpretFallback(text));
    expect(d.plusOnesAccepted).toBe(count);
    expect(d.plusOneAmbiguous).toBe(false);
  });
  it("conflicting counts in one message are not guessed", () => {
    const d = decide(interpretFallback("Yes, bringing 2 guests and my wife"));
    expect(d.plusOnesAccepted).toBeNull();
    expect(d.plusOneAmbiguous).toBe(true);
  });
});
