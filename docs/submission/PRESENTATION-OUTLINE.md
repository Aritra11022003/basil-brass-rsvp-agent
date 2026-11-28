# Presentation outline

About 8 slides plus the live demonstration (`DEMO-SCRIPT.md`). Lead with what works, then be exact about what does not.

1. **Title and one-line claim.** A working RSVP and headcount evaluator: upload a workbook, simulate invitations, type any reply, get a final report.
2. **The brief.** Excel in, invitations and reminders, natural-language replies, deterministic capacity and waitlist, host headcount. No login, no real email in the public demo.
3. **What was built.** The evaluator at `/lab`, deterministic rules, allocation, report and CSV, interpretation with a labelled fallback, evaluation harness. Honest status strip: Gemini unverified live, email simulated, persistence in the browser; deployed on Vercel and live-tested.
4. **Architecture.** Browser (state, persistence) to Next.js server routes (workbook parse, interpret) with pure `lib/rsvp` rules. Diagram in `ARCHITECTURE.md`.
5. **Interpretation design.** Provider-independent interface; strict schema; evidence must be quoted; thresholds 0.85, 0.90, 0.85, 0.80 applied in code; never invent a count or an allergy; opt-out wins; one clarification.
6. **Allocation.** VIP first, indivisible parties, plus-ones consume seats, waitlist, never above capacity, reason per guest. Verified against an independent reference allocator in 360 random scenarios.
7. **Verification and its limits.** 372 unit, 241 evaluation, 42 browser tests; official 1-guest and 500-guest workbooks parse; 14 failures found by an independent corpus were fixed, which is why its pass rate is not an unbiased accuracy estimate. Not verified: live Gemini, database, deployment.
8. **Database foundation and security.** Reviewed SQL, restricted role, RLS, never run; not used by the evaluator. One honest sentence on the capability-token model.
9. **Next steps.** Supabase persistence, real email behind an allowlist, live Gemini test, scheduler, deployment.

Keep numbers exact. Never say "sent" or "stored on the server".
