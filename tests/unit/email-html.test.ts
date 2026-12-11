import { describe, expect, it } from "vitest";
import { escapeHtml, renderEmailHtml } from "@/lib/email/html";
import type { EmailRequest } from "@/lib/email/types";

const base: EmailRequest = {
  to: "g@guests.basilbrass-fixture.dev",
  from: "Basil & Brass <desk@gmail.com>",
  subject: "[EV-9] You are invited: Garden Dinner",
  body: "Dear Asha, you are invited.\n\nPlease reply within 240 minutes.",
  idempotencyKey: "k",
  kind: "invitation",
};

describe("renderEmailHtml", () => {
  it("brands an invitation: header, title, reference, reply buttons, dietary box, signature", () => {
    const h = renderEmailHtml(base);
    expect(h).toContain("BASIL &amp; BRASS");
    expect(h).toContain("Garden Dinner");
    expect(h).toContain("EV-9");
    expect(h).toContain("Will you be joining us?");
    expect(h).toContain("Vegetarian");
    expect(h).toContain("With warm regards");
    expect(h).toContain("mailto:desk@gmail.com?subject=Re%3A%20%5BEV-9%5D");
  });
  it("shows no answer buttons on an acknowledgement", () => {
    const h = renderEmailHtml({ ...base, kind: "acknowledgement", subject: "Re: [EV-9] thanks" });
    expect(h).not.toContain("Will you be joining us?");
    expect(h).toContain("Your reply is noted");
  });
  it("replies go to Reply-To when present", () => {
    expect(renderEmailHtml({ ...base, replyTo: "host@x.dev" })).toContain("mailto:host@x.dev?");
  });
  it("escapes everything that came from data", () => {
    const h = renderEmailHtml({
      ...base,
      subject: '[EV-9] <script>alert(1)</script> "x"',
      body: "<img src=x onerror=alert(1)> & more",
    });
    expect(h).not.toContain("<script>");
    expect(h).not.toContain("<img");
    expect(h).toContain("&lt;img");
    expect(escapeHtml(`<a href="x">&'`)).toBe("&lt;a href=&quot;x&quot;&gt;&amp;&#39;");
  });
});
