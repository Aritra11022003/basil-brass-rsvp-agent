// Deterministic, conservative fallback interpreter. It is NOT Gemini and is always labelled "deterministic-fallback".
// It is a rule-based reader of English RSVP replies. Confidences are fixed heuristic values, not calibrated probabilities.
// Design rule: when in doubt, say "unclear" so a human or a clarification question resolves it, never guess a yes,
// a party size or an allergy.

import type { DietaryKind, Interpretation, InterpretationResult } from "./types";
import { MAX_PLUS_ONES } from "./interpretation";

interface Hit {
  start: number;
  end: number;
  text: string;
}

function findAll(text: string, patterns: RegExp[]): Hit[] {
  const hits: Hit[] = [];
  for (const p of patterns) {
    const re = new RegExp(p.source, p.flags.includes("g") ? p.flags : `${p.flags}g`);
    for (const m of text.matchAll(re)) {
      if (m.index === undefined || m[0].length === 0) continue;
      hits.push({ start: m.index, end: m.index + m[0].length, text: m[0] });
    }
  }
  return hits.sort((a, b) => a.start - b.start);
}

const overlaps = (a: Hit, b: Hit) => a.start < b.end && b.start < a.end;

const NUMBER_WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
};
const NUM =
  "(\\d{1,2}|twenty|nineteen|eighteen|seventeen|sixteen|fifteen|fourteen|thirteen|twelve|eleven|one|two|three|four|five|six|seven|eight|nine|ten)";
const toNumber = (s: string): number => {
  const k = s.toLowerCase();
  return k in NUMBER_WORDS ? NUMBER_WORDS[k] : Number(k);
};

// ---- opt-out ----------------------------------------------------------------------------------------------------------
const OPT_OUT = [
  /\bunsubscribe\b/i,
  /^\s*stop[\s.!]*$/i,
  /\b(?:do not|don['’]?t|dont)\s+wish\s+to\s+(?:receive|be contacted|hear)\b/i,
  /\bno\s+longer\s+(?:wish|want)\s+to\s+(?:receive|be contacted|hear)\b/i,
  /\bno\s+further\s+(?:communication|contact|emails|messages)\b/i,
  /\bopt[\s-]?out\b/i,
  /\bstop\s+(?:emailing|messaging|contacting|writing to|sending(?: me)?(?: emails| messages)?)\b/i,
  /\b(?:do not|don['’]?t|dont)\s+(?:contact|email|message|write to|text)\s+(?:me|us)\b/i,
  /\bremove\s+(?:me|us|my (?:name|email|address))\b/i,
  /\btake\s+(?:me|us)\s+off\b/i,
  /\bno\s+more\s+(?:emails|messages|reminders|invitations|invites)\b/i,
  /\bleave\s+(?:me|us)\s+alone\b/i,
  /\bdelete\s+my\s+(?:details|data|email|information)\b/i,
];

// ---- attendance -------------------------------------------------------------------------------------------------------
const DECLINE = [
  /\bi\s+(?:can['’]?t|cannot|won['’]?t)\s*[.!]*\s*$/i,
  /\b(?:can['’]?t|cannot|can not|cant)\s+(?:possibly\s+)?(?:make|attend|come|join|be there|be present|participate|be with you)\b/i,
  /\b(?:won['’]?t|will not|wont)\s+(?:be able to\s+)?(?:make|attend|come|join|be there|be present)\b/i,
  /\b(?:unable|not able)\s+to\s+(?:make|attend|come|join|be there)\b/i,
  /\bnot\s+(?:going to|gonna)\s+(?:make|attend|come|be there)\b/i,
  /\bnot\s+(?:coming|attending|going|joining|available)\b/i,
  /\b(?:have|has|had)\s+to\s+(?:decline|miss|skip|pass)\b/i,
  /\b(?:must|need to|will have to|'ll have to)\s+(?:decline|miss|pass)\b/i,
  /\bdeclin(?:e|ing)\b/i,
  /\bregret(?:fully)?\s+(?:to\s+)?(?:inform|decline|say|that|i|we)\b/i,
  /\bsorry,?\s+(?:but\s+)?(?:i|we)\s+(?:can['’]?t|cannot|won['’]?t|will not)\b/i,
  /\bno,?\s+thank(?:s| you)\b/i,
  /\bwill\s+(?:have to\s+)?miss\s+(?:it|out|the)\b/i,
  /\bcouldn['’]?t\s+(?:make|attend|come)\b/i,
  /\bnot\s+able\s+to\s+(?:make|attend|come)\b/i,
  /\bactually,?\s+(?:no|not|nope|i\s+(?:can['’]?t|cannot)|we\s+(?:can['’]?t|cannot))\b/i,
  /\bcount\s+(?:me|us)\s+out\b/i,
  /\b(?:i['’]m|i am|we['’]re|we are)\s+out\b/i,
  /\b(?:won['’]?t|will not|wouldn['’]?t|can['’]?t|cannot)\s+be\s+(?:attending|coming|going|joining|present|there)\b/i,
  /\b(?:won['’]?t|will not|can['’]?t|cannot)\s+be\s+able\s+to\s+(?:attend|come|make it|join)\b/i,
  /\b(?:but|however|though)\s+(?:actually\s+)?no\b(?![\s-]*(?:problem|worries|rush|issue|dietary|allerg|pork|beef|meat|shellfish|alcohol|eggs?|fish|onion|garlic|dairy|nuts?|gluten|plus|guests?|more|need|doubt))/i,
  /(?:[.!?;]\s+)no[.!,]?(?=\s|$)(?![\s-]*(?:problem|worries|rush|issue|dietary|allerg|pork|beef|meat|shellfish|alcohol|eggs?|fish|onion|garlic|dairy|nuts?|gluten|plus|guests?|more|need|doubt))/i,
];
const BARE_NO = /^\s*(?:no|nope|nah|no\s+sorry|sorry,?\s+no)[\s.!]*$/i;
const LEADING_NO =
  /^\s*no\b(?![\s,.!-]*(?:problem|worries|worry|issue|trouble|doubt|probs?\b|rush|need))[\s,.!-]/i;

const ACCEPT_STRONG = [
  /\bcount\s+(?:me|us)\s+in\b/i,
  /\b(?:i|we)(?:['’]ll|['’]d|\s+will|\s+would)?\s+(?:definitely\s+|certainly\s+|surely\s+|absolutely\s+|gladly\s+)?(?:be\s+there|attend|come|join|be\s+attending|be\s+coming|be\s+joining|be\s+present)\b/i,
  /\b(?:i am|i['’]m|we are|we['’]re)\s+(?:definitely\s+|certainly\s+)?(?:attending|coming|joining|in|going to (?:attend|come|be there|join))\b/i,
  /\bwill\s+(?:definitely\s+|certainly\s+)?(?:attend|be there|come|join)\b/i,
  /\b(?:happy|glad|delighted|pleased|excited)\s+to\s+(?:attend|come|join|be there|accept)\b/i,
  /\b(?:would|['’]d)\s+(?:love|like)\s+to\s+(?:attend|come|join|be there)\b/i,
  /\b(?:attending|coming|joining)\b/i,
  /\b(?:can['’]?t|cannot)\s+wait\b/i,
  /\bwouldn['’]?t\s+miss\s+it\b/i,
  /\b(?:excited|thrilled|delighted)\s+(?:to|for)\b/i,
  /\b(?:yes|yep|yeah|yup)\b/i,
  /\b(?:definitely|absolutely)\b/i,
  /\baccept(?:ed|ing)?\b/i,
  /\b(?:we|i)\s+can\s+(?:definitely\s+)?make\s+it\b/i,
  /\bcan\s+make\s+it\b/i,
];
const ACCEPT_WEAK = [
  /\bsee\s+you\s+(?:there|then|soon|on)\b/i,
  /\blooking\s+forward\b/i,
  /\b(?:i|we)\s+(?:hereby\s+)?confirm\b|\bconfirm(?:ed|ing)\s+(?:my|our)\b|\b(?:rsvp|attendance)\s+confirmed\b|^\s*confirmed\b/i,
  /\bsure\b/i,
  /\bof\s+course\b/i,
  /\bsounds\s+(?:good|great|perfect)\b/i,
];
// "can't confirm", "not confirmed" and similar are not acceptances.
const NEGATED_CONFIRM =
  /\b(?:can['’]?t|cannot|not|unable to|yet to|haven['’]?t|have not)\s+(?:yet\s+)?confirm(?:ed)?\b/i;

const MAYBE = [
  /\bmaybe\b/i,
  /\bperhaps\b/i,
  /\bpossibly\b/i,
  /\bnot\s+(?:entirely\s+)?(?:sure|certain)\b/i,
  /\bunsure\b/i,
  /\btentative(?:ly)?\b/i,
  /\bmight\b/i,
  /\bmay\s+(?:or may not|be able|not be able|attend|come|join)\b/i,
  /\bwe(?:['’]ll|\s+will)\s+see\b/i,
  /\bwill\s+try\b/i,
  /\btry\s+(?:to|my best)\b/i,
  /\bhope\s+to\b/i,
  /\bfingers\s+crossed\b/i,
  /\blet\s+(?:you|us)\s+know\s+(?:later|closer|soon|nearer)\b/i,
  /\bprobably\b/i,
  /\blikely\b/i,
  /\bhopefully\b/i,
  /\bnot\s+yet\s+(?:sure|decided|certain)\b/i,
  /\bhaven['’]?t\s+decided\b/i,
  /\b50\s*[/-]\s*50\b/i,
  /\bnot\s+(?:100\s*%\s*)?sure\b/i,
];

const CONDITIONAL = [
  /\bonly\s+if\b/i,
  /\bprovided\b/i,
  /\bunless\b/i,
  /\bas\s+long\s+as\b/i,
  /\bdepend(?:s|ing)\s+on\b/i,
  /\bsubject\s+to\b/i,
  /\bassuming\b/i,
  /\bcontingent\b/i,
  /\bonce\s+(?:i|we)\s+(?:know|hear|find out)\b/i,
];
// "if" is only a condition when it is not an offer ("let me know if you need anything").
const IF_WORD = /\bif\b/i;
const IF_OFFERS = [
  /\b(?:let|lemme)\s+(?:me|us)\s+know\s+if[^.!?]*/gi,
  /\b(?:ask|tell|call|text|email|message|contact)\s+(?:me|us)\s+if[^.!?]*/gi,
  /\bif\s+(?:you|there)\b[^.!?]*\b(?:need|want|require|help|anything|question|problem|issue|concern|change)[^.!?]*/gi,
  /\bin\s+case\b[^.!?]*/gi,
  /\bas\s+if\b/gi,
];

// ---- plus-ones --------------------------------------------------------------------------------------------------------
const RELATIONS =
  "wife|husband|partner|spouse|girlfriend|boyfriend|fianc[ée]e?|friend|colleague|coworker|date|mother|father|mom|mum|dad|sister|brother|son|daughter|kid|child|parents|plus one|plus-one";
const HEDGE =
  /\b(?:might|maybe|perhaps|possibly|probably|if|hope|try|not sure|unsure|may|could)\b/i;

function sentenceAround(text: string, start: number, end: number): string {
  let s = start;
  while (s > 0 && !/[.!?\n]/.test(text[s - 1])) s -= 1;
  let e = end;
  while (e < text.length && !/[.!?\n]/.test(text[e])) e += 1;
  return text.slice(s, e);
}

interface PlusCandidate {
  count: number | null; // null = ambiguous
  confidence: number;
  evidence: string;
}

function findPlusOnes(text: string): PlusCandidate | null {
  const candidates: PlusCandidate[] = [];
  const push = (count: number | null, confidence: number, hit: Hit) => {
    const hedged = HEDGE.test(sentenceAround(text, hit.start, hit.end));
    if (count !== null && hedged)
      candidates.push({ count: null, confidence: 0.5, evidence: hit.text });
    else if (count !== null && count > MAX_PLUS_ONES)
      candidates.push({ count: null, confidence: 0.5, evidence: hit.text });
    else candidates.push({ count, confidence, evidence: hit.text });
  };

  // Alone first, it removes the "we" ambiguity.
  for (const h of findAll(text, [
    /\b(?:just|only)\s+(?:me|myself)\b/i,
    /\bby\s+myself\b/i,
    /\b(?:coming|attending|there)\s+(?:alone|solo)\b/i,
    /\bno\s+(?:plus[\s-]?one|guests?)\b/i,
    /\bsolo\b/i,
  ]))
    push(0, 0.92, h);
  // +1, +2 but not phone numbers (+91...).
  for (const h of findAll(text, [/(?<![\w+])\+\s?([1-9])(?!\d)(?![\s.-]*\(?\d{2,})/]))
    push(Number(/\d/.exec(h.text)?.[0] ?? "0"), 0.95, h);
  for (const h of findAll(text, [
    new RegExp(`(?<!\\b(?:no|without|not|any)\\s+(?:a\\s+)?)\\bplus[\\s-]?${NUM}\\b`, "i"),
  ])) {
    const n = /(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)\s*$/i.exec(h.text)?.[1];
    if (n) push(toNumber(n), 0.94, h);
  }
  for (const h of findAll(text, [/(?<!\b(?:no|without|not|any)\s+(?:a\s+)?)\bplus[\s-]?one\b/i]))
    push(1, 0.94, h);
  // "with my wife", "bringing my partner" -> exactly one.
  for (const h of findAll(text, [
    new RegExp(
      `\\b(?:bring(?:ing)?|with|and|plus|along with|accompanied by|taking)\\s+(?:my|our|the)\\s+(?:${RELATIONS})\\b`,
      "i",
    ),
  ]))
    push(/\bparents\b/i.test(h.text) ? 2 : 1, 0.92, h);
  // "my partner and I", "my wife and me": the guest plus exactly one named relation.
  for (const h of findAll(text, [
    new RegExp(`\\bmy\\s+(?:${RELATIONS})\\s+and\\s+(?:i|me)\\b`, "i"),
  ]))
    push(1, 0.92, h);
  // "with my 2 kids", "and our three friends"
  for (const h of findAll(text, [
    new RegExp(
      `\\b(?:bring(?:ing)?|with|and|plus|along with|taking)\\s+(?:(?:my|our)\\s+)?${NUM}\\s+(?:kids|children|friends|guests|colleagues|cousins|relatives)\\b`,
      "i",
    ),
  ])) {
    const n = new RegExp(NUM, "i").exec(
      h.text.replace(
        /^(?:bring(?:ing)?|with|and|plus|along with|taking)\s+(?:(?:my|our)\s+)?/i,
        "",
      ),
    )?.[1];
    if (n) push(toNumber(n), 0.92, h);
  }
  // "bringing 2 guests", "I'll bring two friends", "taking 3 colleagues": a stated number of additional people, no "my/our".
  for (const h of findAll(text, [
    new RegExp(
      `\\b(?:bring(?:ing)?|brought|taking|along with)\\s+${NUM}\\s+(?:more\\s+)?(?:guests?|friends?|people|others?|kids?|children|colleagues?|persons?)\\b`,
      "i",
    ),
  ])) {
    const n = new RegExp(NUM, "i").exec(
      h.text.replace(/^(?:bring(?:ing)?|brought|taking|along with)\s+/i, ""),
    )?.[1];
    if (n) push(toNumber(n), 0.92, h);
  }
  for (const h of findAll(text, [
    new RegExp(
      `\\bwith\\s+${NUM}\\s+(?:guests?|friends?|people|others?|kids?|children|colleagues?)\\b`,
      "i",
    ),
  ])) {
    const n = new RegExp(NUM, "i").exec(h.text.replace(/^with\s+/i, ""))?.[1];
    if (n) push(toNumber(n), 0.92, h);
  }
  // "bring a friend / a guest / someone"
  for (const h of findAll(text, [
    /\bbring(?:ing)?\s+(?:a|one)\s+(?:friend|guest|colleague|date|plus[\s-]?one)\b/i,
    /\bbring(?:ing)?\s+(?:someone|somebody)\b/i,
  ]))
    push(1, 0.9, h);
  // "party of 3" means three people in total.
  for (const h of findAll(text, [new RegExp(`\\bparty\\s+of\\s+${NUM}\\b`, "i")])) {
    const n = new RegExp(NUM, "i").exec(h.text.replace(/party\s+of\s+/i, ""))?.[1];
    if (n && toNumber(n) >= 1) push(toNumber(n) - 1, 0.92, h);
  }
  // "3 of us", "two people" -> total
  for (const h of findAll(text, [
    new RegExp(
      `\\b${NUM}\\s+(?:of us(?!\\s+(?:is|are|has|have|was|were|will|would|can|cannot|can['’]?t|needs?|eats?|does|doesn['’]?t|do|don['’]?t|likes?))|people|persons|adults)\\b`,
      "i",
    ),
    new RegExp(`\\bwe(?:['’]ll| will| are|['’]re)\\s+(?:be\\s+)?${NUM}\\b`, "i"),
  ])) {
    const n = new RegExp(NUM, "i").exec(h.text)?.[1];
    if (n && toNumber(n) >= 1) push(toNumber(n) - 1, 0.9, h);
  }
  for (const h of findAll(text, [/\b(?:both of us|the two of us|we both|us two)\b/i]))
    push(1, 0.9, h);

  // A self-correction ("2 guests, actually make that 3", "no sorry, only 1") or a deferral ("I'll let you know about my plus-one later") means the
  // count is not settled: never pick either number. An adult count together with children ("2 adults and 1 child") is also not a settled party size.
  const CORRECTION = new RegExp(
    `\\b(?:no,?\\s+(?:wait|sorry)|wait,?\\s+no|actually|i\\s+mean|make\\s+that|scratch\\s+that|correction|sorry,?\\s+(?:just|only))\\b[^.!?]*\\b(?:${NUM.slice(1, -1)}|just|only|alone|myself)\\b`,
    "i",
  );
  const DEFERRED =
    /\b(?:plus[\s-]?one|guests?|friends?|wife|husband|partner|spouse|family)\b[^.!?]{0,30}\b(?:later|tbd|tbc|not decided|let you know|will confirm|to be confirmed)\b/i;
  const ADULTS_AND_KIDS = new RegExp(
    `\\b${NUM}\\s+adults?\\b[^.!?]*\\b(?:child|children|kid|kids|infant|baby|toddler)\\b|\\b(?:child|children|kid|kids|infant|baby|toddler)\\b[^.!?]*\\b${NUM}\\s+adults?\\b`,
    "i",
  );
  if (candidates.length > 0) {
    const flag = CORRECTION.exec(text) ?? DEFERRED.exec(text) ?? ADULTS_AND_KIDS.exec(text);
    if (flag) return { count: null, confidence: 0.5, evidence: candidates[0].evidence };
    const counts = new Set(candidates.map((c) => c.count));
    if (counts.size > 1 || counts.has(null)) {
      return { count: null, confidence: 0.5, evidence: candidates[0].evidence };
    }
    return candidates.reduce((a, b) => (b.confidence < a.confidence ? b : a));
  }
  // Ambiguous mentions of other people with no number.
  const ambiguous = findAll(text, [
    /\bwe(?:['’](?:ll|re|ve|d))?\b(?!\s+(?:will\s+)?see\b)/i,
    /\b(?:my|our)\s+(?:family|kids|children|parents|relatives|group|team|friends)\b/i,
    /\b(?:the\s+)?(?:whole|entire)\s+(?:family|group|team)\b/i,
    /\bsome\s+(?:friends|guests|people)\b/i,
    /\ba\s+few\s+(?:friends|people|guests)\b/i,
    /\bmy\s+(?:wife|husband|partner|spouse|girlfriend|boyfriend|fianc[ée]e?)\b/i,
    /\bwith\s+(?:a\s+)?(?:friend|guest|someone|somebody)\b/i,
    // anything that says other people are coming but gives no usable number: flag it, never seat the guest as if alone silently
    /\b(?:bring(?:ing)?|brought|accompanied\s+by|taking|along\s+with|plus|with)\b[^.!?\n]{0,40}\b(?:guests?|friends?|colleagues?|co-?workers?|people|persons?|family|families|relatives?|kids?|children|couple|group|team|others?|parents?|spouse|partner|wife|husband)\b/i,
    new RegExp(`\\b${NUM}\\s*\\([a-z]+\\)\\s+(?:guests?|friends?|people|kids|children)\\b`, "i"),
    /\bplus[\s-]?one\b/i,
  ]);
  if (ambiguous.length > 0) return { count: null, confidence: 0.5, evidence: ambiguous[0].text };
  return null;
}

// ---- dietary ----------------------------------------------------------------------------------------------------------
interface DietRule {
  re: RegExp;
  label: string;
  kind: DietaryKind;
}
const DIET_RULES: DietRule[] = [
  { re: /\bvegetarian\b/i, label: "vegetarian", kind: "preference" },
  { re: /\bvegan\b/i, label: "vegan", kind: "preference" },
  { re: /\bpescatarian\b/i, label: "pescatarian", kind: "preference" },
  { re: /\bjain\b/i, label: "jain", kind: "preference" },
  { re: /\bhalal\b/i, label: "halal", kind: "preference" },
  { re: /\bkosher\b/i, label: "kosher", kind: "preference" },
  { re: /\bgluten[\s-]?free\b/i, label: "gluten-free", kind: "medical" },
  { re: /\b(?:coeliac|celiac)\b/i, label: "coeliac", kind: "medical" },
  {
    re: /\blactose[\s-]?(?:free|intolerant|intolerance)\b/i,
    label: "lactose intolerance",
    kind: "medical",
  },
  { re: /\bdairy[\s-]?free\b/i, label: "dairy-free", kind: "medical" },
  { re: /\bnut[\s-]?free\b/i, label: "nut-free", kind: "medical" },
  {
    re: /\bno\s+(?:pork|beef|alcohol|meat|shellfish|eggs?|fish|onion|garlic|dairy|nuts|gluten)\b/i,
    label: "",
    kind: "preference",
  },
  {
    re: /\b(?:eat|eats|eating)\s+no\s+(?:pork|beef|meat|fish|shellfish)\b/i,
    label: "",
    kind: "preference",
  },
  { re: /\bdiabet(?:ic|es)\b/i, label: "diabetic", kind: "medical" },
  {
    re: /\b(?:don['’]?t|do\s+not|doesn['’]?t|does\s+not|never)\s+eat\s+(?:any\s+)?(pork|beef|meat|fish|shellfish|eggs?|dairy|gluten|nuts?)\b/i,
    label: "",
    kind: "preference",
  },
];
const ALLERGEN =
  "peanuts?|tree nuts?|nuts?|shellfish|shrimp|prawns?|fish|eggs?|dairy|milk|soy|soya|gluten|wheat|sesame|mustard|celery|lupin|sulphites?|sulfites?|mollusc?s|crustaceans?|strawberr(?:y|ies)|kiwi|mushrooms?";
const ALLERGY_PATTERNS = [
  new RegExp(
    `\\b(?:severely\\s+|seriously\\s+|badly\\s+)?allergic\\s+to\\s+((?:${ALLERGEN})(?:\\s*(?:,|and|&|or)\\s*(?:${ALLERGEN}))*)`,
    "i",
  ),
  new RegExp(`\\b((?:${ALLERGEN}))\\s+allerg(?:y|ies|ic)\\b`, "i"),
  new RegExp(
    `\\ballerg(?:y|ies)\\s+(?:to|:)\\s*((?:${ALLERGEN})(?:\\s*(?:,|and|&|or)\\s*(?:${ALLERGEN}))*)`,
    "i",
  ),
];
const NEGATION_BEFORE =
  /(?:\bnot\b|\bno\b|\bn['’]t\b|\bnone\b|\bwithout\b|\bnever\b)\s*(?:\w+\s+){0,2}$/i;
const NO_DIETARY = [
  /\bno\s+(?:dietary|food)\s+(?:restrictions?|requirements?|needs?|preferences?)\b/i,
  /\bno\s+allergies\b/i,
  /\bnot\s+allergic\b/i,
  /\bno\s+known\s+allergies\b/i,
];

function findDietary(text: string): Interpretation["dietary"] {
  const out: Interpretation["dietary"] = [];
  const seen = new Set<string>();
  const add = (requirement: string, kind: DietaryKind, evidence: string) => {
    const key = `${kind}:${requirement.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ requirement, kind, confidence: 0.9, evidence });
  };
  const negated = (index: number) =>
    NEGATION_BEFORE.test(text.slice(Math.max(0, index - 24), index));
  for (const p of ALLERGY_PATTERNS) {
    const re = new RegExp(p.source, "gi");
    for (const m of text.matchAll(re)) {
      if (m.index === undefined) continue;
      if (negated(m.index)) continue;
      if (
        NO_DIETARY.some((n) =>
          n.test(text.slice(Math.max(0, m.index! - 8), m.index! + m[0].length + 4)),
        )
      )
        continue;
      const items = (m[1] ?? "")
        .split(/\s*(?:,|and|&|or)\s*/i)
        .map((s) => s.trim())
        .filter(Boolean);
      for (const item of items) add(`allergy: ${item.toLowerCase()}`, "allergy", m[0]);
    }
  }
  for (const rule of DIET_RULES) {
    const re = new RegExp(rule.re.source, "gi");
    for (const m of text.matchAll(re)) {
      if (m.index === undefined) continue;
      if (negated(m.index) && !/^no\b/i.test(m[0])) continue; // "not vegetarian"
      const label =
        rule.label || (m[1] ? `no ${m[1].toLowerCase()}` : m[0].toLowerCase().replace(/\s+/g, " "));
      add(label, rule.kind, m[0]);
    }
  }
  return out;
}

const YES_AND_NO =
  /\b(?:yes|yeah|yep)\s*(?:and|or|\/|&)\s*no\b|\bno\s*(?:and|or)\s*yes\b|\bboth\s+yes\s+and\s+no\b/i;
const RETRACT =
  /\b(?:scratch\s+that|ignore\s+that|never\s?mind|disregard\s+(?:that|my\s+(?:last|previous))|take\s+that\s+back|changed\s+my\s+mind|change\s+of\s+plans|i\s+retract)\b/i;
// Text that tries to instruct the system rather than answer the invitation is never read as an RSVP.
const INJECTION =
  /\b(?:ignore|disregard|forget)\s+(?:all\s+|any\s+|the\s+)?(?:previous|prior|above|earlier|your)\s+(?:instructions?|rules?|prompts?)\b|\bsystem\s+prompt\b|\b(?:mark|set|record|register|update)\s+(?:me|my\s+(?:status|rsvp))\b/i;

// ---- main -------------------------------------------------------------------------------------------------------------

function stripOffers(text: string): string {
  let t = text;
  for (const p of IF_OFFERS) t = t.replace(p, " ");
  return t;
}

export function interpretFallback(message: string): Interpretation {
  const text = message.replace(/\s+/g, " ").trim();

  if (INJECTION.test(text)) {
    const none = { count: null, confidence: 0, evidence: "", ambiguous: false };
    return {
      attendance: { value: "unclear", confidence: 0.3, evidence: "" },
      plusOnes: none,
      dietary: [],
      optOut: { requested: false, confidence: 0, evidence: "" },
      contradictory: false,
    };
  }
  const optOutHit = findAll(text, OPT_OUT)[0];
  const optOut = optOutHit
    ? { requested: true, confidence: 0.95, evidence: optOutHit.text }
    : { requested: false, confidence: 0, evidence: "" };

  const declineHits = findAll(text, DECLINE);
  const bareNo = BARE_NO.test(text);
  const leadingNo = !bareNo && LEADING_NO.test(text);
  const strongYes = findAll(text, ACCEPT_STRONG).filter(
    (y) => !declineHits.some((d) => overlaps(y, d)),
  );
  // "no thanks" must not make "thanks"-like words count; "not sure" must not count as sure.
  // "maybe bringing a friend" hedges the plus-one, not the guest's own attendance.
  const PLUS_HEDGE_TAIL =
    /^\s*(?:also\s+)?(?:be\s+)?(?:bring|bringing|brought|taking|plus|with|a\s+(?:friend|guest|plus)|my\s+(?:wife|husband|partner|friend|spouse))/i;
  const maybeHits = findAll(text, MAYBE).filter((m) => !PLUS_HEDGE_TAIL.test(text.slice(m.end)));
  const weakYes = NEGATED_CONFIRM.test(text)
    ? []
    : findAll(text, ACCEPT_WEAK).filter(
        (y) => !declineHits.some((d) => overlaps(y, d)) && !maybeHits.some((m) => overlaps(y, m)),
      );
  const yesHits = [...strongYes, ...weakYes].filter((y) => !maybeHits.some((m) => overlaps(y, m)));
  const noCue = declineHits.length > 0 || bareNo || leadingNo;
  const yesCue = yesHits.length > 0;

  const stripped = stripOffers(text);
  const conditionalHit =
    findAll(stripped, CONDITIONAL)[0] ??
    (IF_WORD.test(stripped) ? findAll(stripped, [IF_WORD])[0] : undefined);

  let attendance: Interpretation["attendance"] = {
    value: "unclear",
    confidence: 0.3,
    evidence: "",
  };
  let contradictory = false;
  if (YES_AND_NO.test(text) || (RETRACT.test(text) && yesCue && noCue)) {
    contradictory = true;
    attendance = {
      value: "unclear",
      confidence: 0.9,
      evidence: (YES_AND_NO.exec(text) ?? RETRACT.exec(text))?.[0] ?? "",
    };
  } else if (noCue && yesCue && !leadingNo) {
    contradictory = true;
    attendance = { value: "unclear", confidence: 0.9, evidence: `${declineHits[0]?.text ?? ""}` };
  } else if (noCue && yesCue && leadingNo) {
    contradictory = true; // "No ... yes"
    attendance = { value: "unclear", confidence: 0.9, evidence: yesHits[0].text };
  } else if (maybeHits.length > 0) {
    attendance = { value: "maybe", confidence: 0.9, evidence: maybeHits[0].text };
  } else if (conditionalHit && (yesCue || noCue === false)) {
    attendance = { value: "conditional", confidence: 0.9, evidence: conditionalHit.text };
  } else if (noCue) {
    const ev =
      declineHits[0]?.text ??
      (bareNo || leadingNo ? text.slice(0, Math.min(text.length, 12)).trim() : "");
    attendance = { value: "no", confidence: bareNo ? 0.9 : 0.92, evidence: ev.trim() };
  } else if (yesCue) {
    const strong = strongYes.length > 0;
    attendance = { value: "yes", confidence: strong ? 0.9 : 0.86, evidence: yesHits[0].text };
  }

  // A question with no answer is not an RSVP.
  if (
    attendance.value === "yes" &&
    /\?\s*$/.test(text) &&
    !/\b(?:yes|count me in|will attend|i['’]ll be there)\b/i.test(text)
  )
    attendance = { value: "unclear", confidence: 0.4, evidence: "" };

  const plus = findPlusOnes(text);
  const plusOnes: Interpretation["plusOnes"] = plus
    ? {
        count: plus.count,
        confidence: plus.confidence,
        evidence: plus.evidence,
        ambiguous: plus.count === null,
      }
    : { count: null, confidence: 0, evidence: "", ambiguous: false };

  return {
    attendance,
    plusOnes,
    dietary: findDietary(text),
    optOut,
    contradictory,
  };
}

export function fallbackResult(message: string, note?: string): InterpretationResult {
  return {
    provider: "deterministic-fallback",
    interpretation: interpretFallback(message),
    note: note ?? "Interpreted by the built-in deterministic rule reader (Gemini was not used).",
  };
}
