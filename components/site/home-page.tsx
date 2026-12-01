import Image from "next/image";
import Link from "next/link";
import "./site.css";

// The Basil & Brass company homepage. Self-contained: it uses its own styles (site.css, scoped to .bb-site) and shares nothing with the RSVP console.
// Photographs are served from /public/home (see public/home/SOURCES.md); the Content Security Policy allows images from this site only.

const capabilities = [
  "Guest workbook import, checked before anything is invited",
  "Invitations and reminders, currently simulated",
  "Free-text replies read in the guest’s own words",
  "Plus-ones and dietary requirements recorded",
  "One clarifying question when a reply is unclear",
  "VIPs seated first, then guests in the order they replied",
  "Capacity respected, with a clear waitlist notice",
  "A final headcount for the host, and a separate flag for any silent VIP",
];

const steps = [
  [
    "Import the guest list",
    "Upload the guest workbook. Problems are listed before anything is sent.",
  ],
  [
    "Manage invitations and responses",
    "Every guest is invited, and replies are read as they arrive.",
  ],
  [
    "Track attendance and capacity",
    "Plus-ones, VIPs and the waitlist are kept against the venue’s seats.",
  ],
  ["Review the final headcount", "The host receives one headcount with a dietary summary."],
] as const;

export function HomePage() {
  return (
    <div className="bb-site">
      <header className="bb-nav">
        <div className="bb-wrap bb-nav-inner">
          <Link href="/" className="bb-wordmark" aria-label="Basil & Brass, home">
            BASIL &amp; BRASS
          </Link>
          <nav aria-label="Main">
            <ul className="bb-nav-links">
              <li>
                <a href="#about">About</a>
              </li>
              <li>
                <a href="#what-we-do">What We Do</a>
              </li>
              <li>
                <a href="#rsvp-agent">RSVP Agent</a>
              </li>
            </ul>
          </nav>
          <Link href="/lab" className="bb-nav-cta">
            Open RSVP Dashboard
          </Link>
        </div>
      </header>

      <main>
        <section className="bb-hero" aria-labelledby="hero-title">
          <div className="bb-wrap bb-hero-grid">
            <div>
              <h1 id="hero-title">Thoughtful events. Seamlessly managed.</h1>
              <p className="bb-hero-lead">
                From intimate client dinners to corporate offsites, Basil &amp; Brass brings people,
                planning and every important detail together.
              </p>
              <div className="bb-actions">
                <a href="#what-we-do" className="bb-btn bb-btn-primary">
                  Explore What We Do
                </a>
                <Link href="/lab" className="bb-btn bb-btn-quiet">
                  Open RSVP Dashboard
                </Link>
              </div>
            </div>
            <Image
              src="/home/hero-table.jpg"
              alt="A long wooden dinner table laid with candles, white hydrangeas and glassware"
              width={1600}
              height={1067}
              priority
              sizes="(min-width: 960px) 55vw, 100vw"
              className="bb-photo bb-hero-photo"
            />
          </div>
        </section>

        <section id="about" className="bb-section bb-about" aria-labelledby="about-title">
          <div className="bb-wrap bb-about-grid">
            <div>
              <p className="bb-eyebrow">About Basil &amp; Brass</p>
              <h2 id="about-title">Good events are built around people.</h2>
              <div className="bb-prose">
                <p>
                  Basil &amp; Brass is an events agency in Pune. We plan client dinners, corporate
                  gatherings and offsites, and we start from the room: who is coming, who they are
                  bringing, and what each of them needs.
                </p>
                <p>
                  The planning is careful and the details are checked, so that the evening itself
                  feels easy for the people who walk in.
                </p>
              </div>
              <p className="bb-statement">Every detail matters. Every guest counts.</p>
            </div>
            <Image
              src="/home/long-table.jpg"
              alt="A long banquet table set with wine glasses, folded napkins and a spray of flowers"
              width={1600}
              height={1067}
              sizes="(min-width: 960px) 40vw, 100vw"
              className="bb-photo bb-about-photo"
            />
          </div>
        </section>

        <section id="what-we-do" className="bb-section" aria-labelledby="do-title">
          <div className="bb-wrap">
            <div className="bb-do-head">
              <p className="bb-eyebrow">What we do</p>
              <h2 id="do-title">Gatherings, planned from the guest list outward.</h2>
            </div>
            <div className="bb-do-list">
              <article className="bb-do-item">
                <div className="bb-do-copy">
                  <span className="bb-do-num">01</span>
                  <h3>Client Dinners</h3>
                  <p>Thoughtful gatherings designed to bring clients and teams together.</p>
                </div>
                <Image
                  src="/home/client-dinner.jpg"
                  alt="Guests talking and sharing food along a long communal table"
                  width={1600}
                  height={1067}
                  sizes="(min-width: 860px) 45vw, 100vw"
                  className="bb-photo bb-do-photo"
                />
              </article>
              <article className="bb-do-item bb-flip">
                <div className="bb-do-copy">
                  <span className="bb-do-num">02</span>
                  <h3>Corporate Offsites</h3>
                  <p>Well-organised experiences that give teams the space to connect.</p>
                </div>
                <Image
                  src="/home/offsite.jpg"
                  alt="A team gathered around standing tables in a bright room, talking and taking notes"
                  width={1600}
                  height={981}
                  sizes="(min-width: 860px) 45vw, 100vw"
                  className="bb-photo bb-do-photo"
                />
              </article>
              <article className="bb-do-item bb-ops">
                <div className="bb-do-copy">
                  <span className="bb-do-num">03</span>
                  <h3>Event Operations</h3>
                  <p>
                    Guest coordination, RSVP tracking, headcounts and the details that help events
                    run smoothly.
                  </p>
                </div>
                <ul className="bb-ops-list">
                  <li>Guest coordination</li>
                  <li>RSVP tracking</li>
                  <li>Headcounts and dietary summaries</li>
                  <li>Seating limits and waitlists</li>
                </ul>
              </article>
            </div>
          </div>
        </section>

        <section
          id="rsvp-agent"
          className="bb-section bb-agent bb-on-forest"
          aria-labelledby="agent-title"
        >
          <div className="bb-wrap bb-agent-grid">
            <div>
              <p className="bb-eyebrow">The RSVP Agent</p>
              <h2 id="agent-title">An operational tool for guest coordination.</h2>
              <div className="bb-prose">
                <p>
                  The RSVP Agent is the system behind our headcounts. It takes a guest list, follows
                  up with every guest, reads their replies and keeps the numbers honest against the
                  venue’s capacity.
                </p>
                <p className="bb-agent-note">
                  Invitations and reminders are currently simulated: the agent prepares each message
                  and shows it, and nothing is delivered to anyone.
                </p>
              </div>
              <div className="bb-actions">
                <Link href="/lab" className="bb-btn bb-btn-light">
                  Explore the RSVP Dashboard
                </Link>
              </div>
            </div>
            <ul className="bb-caps" aria-label="What the RSVP Agent does">
              {capabilities.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
          </div>
        </section>

        <section className="bb-section bb-how" aria-labelledby="how-title">
          <div className="bb-wrap">
            <p className="bb-eyebrow">How it works</p>
            <h2 id="how-title">Four steps from guest list to headcount.</h2>
            <ol className="bb-steps">
              {steps.map(([title, text]) => (
                <li key={title}>
                  <h3>{title}</h3>
                  <p>{text}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className="bb-section bb-closing" aria-labelledby="closing-title">
          <div className="bb-wrap">
            <h2 id="closing-title">Make room for better gatherings.</h2>
            <p>Explore the tools that help keep every guest and every detail accounted for.</p>
            <div className="bb-actions">
              <Link href="/lab" className="bb-btn bb-btn-primary">
                Open RSVP Dashboard
              </Link>
            </div>
          </div>
        </section>
      </main>

      <footer className="bb-footer">
        <div className="bb-wrap bb-footer-grid">
          <div>
            <span className="bb-wordmark">BASIL &amp; BRASS</span>
            <p className="bb-footer-places">Pune, India</p>
            <p className="bb-footer-statement">Every detail matters. Every guest counts.</p>
          </div>
          <nav aria-label="Footer">
            <ul>
              <li>
                <a href="#about">About</a>
              </li>
              <li>
                <a href="#what-we-do">What We Do</a>
              </li>
              <li>
                <a href="#rsvp-agent">RSVP Agent</a>
              </li>
              <li>
                <Link href="/lab">RSVP Dashboard</Link>
              </li>
            </ul>
          </nav>
        </div>
      </footer>
    </div>
  );
}
