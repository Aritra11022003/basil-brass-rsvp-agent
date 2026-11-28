# Deploying to Vercel (not performed)

Nothing has been deployed. This is the checklist for when you decide to publish. Publishing is outside what was authorised in this
repository so far, so every step below needs your explicit go-ahead.

1. Push the branch to a GitHub repository (not done) and import it in Vercel (Hobby plan is free).
2. Framework: Next.js (detected, see `vercel.json`). Build command `npm run build`, no output directory override.
3. Environment variables: **none are required**. The evaluator works with none set.
   - Optional `GEMINI_API_KEY` (and `GEMINI_MODEL`): enables the server-side Gemini adapter. Without it the deterministic fallback is
     used and is labelled as such in the interface. Never put a key in a `NEXT_PUBLIC_*` variable. The adapter has not been
     exercised against the live service.
   - Leave `POC_ROUTES_ENABLED`, `DATABASE_URL` and all Supabase variables unset: the proof-of-concept database route stays disabled and the
     evaluator does not use a database.
   - Leave `EMAIL_SEND_MODE` unset (simulated). No real email is sent by any code path.
4. Public entry point for examiners: `https://<your-domain>/` (the root redirects to `/lab`, the working evaluator). The older interface demo remains at `/dashboard`.
5. Limits to know: request bodies are limited to about 4.5 MB on Vercel (the workbook limit is 4 MB), the in-memory rate limiter is per
   serverless instance, and the evaluator stores its event in the visitor's browser only.
6. After deploying, run the evaluator journey once on the live URL (upload the 5-guest sample, send a reply, close, download the CSV).
