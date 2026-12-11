# Go live: the professor uploads a file and real mail goes out

Goal: anyone opens the public site, uploads a workbook with real addresses, and the guests receive real invitations; their replies are read from the Gmail mailbox, applied, and answered, with no operator in the loop. This page is the shortest path. Code for every step exists and is tested; what remains are four things only the account owner can do.

## How it works once live

1. **Create event** screen: after the file is checked, the button reads "Activate event and send REAL invitations" and the banner reads "Live email · real invitations are sent". It posts the same file to `POST /api/v1/live/upload`, which creates a durable event in Supabase and emails each guest through Gmail.
2. **Replies**: a beat reads unread replies from the mailbox, applies them, queues acknowledgements and clarifications, and sends them. The beat runs from three places so none is a single point of failure: the open console (every minute while a page is open), a GitHub Actions schedule (every 5 minutes), and the secret-protected `tick` for any other scheduler.
3. **Reminders and closing**: the same beat sends due reminders (at most two), escalates silent VIPs and sends the host's final headcount when the RSVP window ends.
4. **Watching it**: the Live Events screen (`/lab/live`, needs the view secret) shows events, deliveries and the scheduler heartbeat.

## Safeguards that stay on in open mode

Placeholder or reserved addresses (`example.com` and similar) are refused before anything is sent; at most 300 guests per upload (`LIVE_OPEN_MAX_GUESTS`, up to 2000); five uploads per visitor and 40 overall per hour; the same upload twice is refused (`EVENT_EXISTS`); declined and opted-out guests are never emailed again; each message carries the event id in its subject; the caterer is never an address. The evaluator API (`/api/v1/engine/run`) is unaffected and stays simulated.

## The four things you do

1. **Supabase project.** Create a free project at supabase.com. Then put these in `.env.local` (the lines are already there, empty):
   - `SUPABASE_URL` (Project Settings > API > Project URL)
   - `SUPABASE_SERVICE_ROLE_KEY` (Project Settings > API > `service_role` key; keep it secret)
   - `BB_ALLOWED_PROJECT_REF` (the 20 characters before `.supabase.co`)
   - `BB_OWNER_DATABASE_URL` (Project Settings > Database > Connection string > **Session pooler**, port 5432, with your database password filled in)
2. **Tell Claude the file is filled.** It will apply the migration (dry run, then the gated `--execute`), verify it, and generate the Vercel block.
3. **Paste the block into Vercel.** Claude writes `.env.vercel.generated` (git-ignored, values never shown in chat). Open Vercel > Project > Settings > Environment Variables, choose Production, paste the file's contents, save. Delete the file afterwards.
4. **Approve the release.** Pushing the release branch is what updates the live site, so it needs your explicit yes. Claude then redeploys, checks the live health report says `live_uploads: true`, and sends nothing until you say.

## Commands (for reference)

```bash
node --env-file=.env.local scripts/db/apply-live.mjs                      # dry run: prints the confirmation token
node --env-file=.env.local scripts/db/apply-live.mjs --execute --confirm=<token>
node --env-file=.env.local scripts/release/make-vercel-env.mjs             # writes .env.vercel.generated
```

## Turning it off

In Vercel set `LIVE_OPEN_UPLOADS` to `false` (or remove it) and redeploy: the public upload and heartbeat answer 404 and the site is a pure simulation again. Revoke the Gmail App Password to stop all mail immediately.

## Limits to remember

Gmail sends about 500 messages a day from a consumer account. SMTP has no duplicate protection at the server, so a crash between "accepted" and "recorded" can duplicate one message. Bounces are not suppressed automatically (no webhook with Gmail): check the mailbox. GitHub schedules can run late.
