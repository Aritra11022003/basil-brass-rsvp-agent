"use client";

import { useState } from "react";

const DIETS = [
  "Vegetarian",
  "Vegan",
  "Jain",
  "Eggetarian",
  "Gluten-free",
  "Dairy-free",
  "Nut allergy",
  "Halal",
];
const NAVY = "#14264a";
const GOLD = "#b08a3c";

export function RsvpForm({ token, initial }: { token: string; initial: "yes" | "no" }) {
  const [answer, setAnswer] = useState<"yes" | "no">(initial);
  const [extra, setExtra] = useState(0);
  const [diets, setDiets] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "done" | "error">("idle");
  const [message, setMessage] = useState("");

  async function submit() {
    setState("sending");
    try {
      const res = await fetch("/api/v1/rsvp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token, answer, extraGuests: extra, diets, note }),
      });
      const j = await res.json().catch(() => null);
      if (j?.success) setState("done");
      else {
        setMessage(j?.error?.message ?? "Something went wrong. Please reply to the email instead.");
        setState("error");
      }
    } catch {
      setMessage("We could not reach the server. Please try again, or reply to the email.");
      setState("error");
    }
  }

  const chip = (on: boolean) => ({
    padding: "8px 16px",
    borderRadius: 999,
    border: `1.5px solid ${on ? NAVY : "#c9d5ef"}`,
    background: on ? NAVY : "#fff",
    color: on ? "#fff" : NAVY,
    font: "600 15px system-ui, sans-serif",
    cursor: "pointer",
  });

  return (
    <main
      style={{
        minHeight: "100vh",
        background: "#eef0fa",
        padding: "28px 14px",
        font: "16px/1.6 system-ui, sans-serif",
        color: "#1a2233",
      }}
    >
      <div style={{ maxWidth: 560, margin: "0 auto" }}>
        <p
          style={{
            font: "700 15px Georgia, serif",
            letterSpacing: ".28em",
            color: NAVY,
            margin: "0 6px 14px",
          }}
        >
          BASIL &amp; BRASS
        </p>
        <div
          style={{
            background: "#fff",
            borderRadius: 22,
            borderTop: `6px solid ${GOLD}`,
            padding: "30px 26px",
          }}
        >
          {state === "done" ? (
            <>
              <h1 style={{ font: "400 30px Georgia, serif", color: NAVY, margin: "0 0 12px" }}>
                Thank you
              </h1>
              <p>
                {answer === "yes"
                  ? "Your reply is recorded. A confirmation is on its way to your inbox. You can reopen the email link any time to change your answer."
                  : "Your reply is recorded. We are sorry you cannot make it. You can reopen the email link if your plans change."}
              </p>
            </>
          ) : (
            <>
              <h1 style={{ font: "400 30px Georgia, serif", color: NAVY, margin: "0 0 18px" }}>
                Will you be joining us?
              </h1>
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 20 }}>
                <button
                  type="button"
                  aria-pressed={answer === "yes"}
                  onClick={() => setAnswer("yes")}
                  style={chip(answer === "yes")}
                >
                  Yes, I’ll be there
                </button>
                <button
                  type="button"
                  aria-pressed={answer === "no"}
                  onClick={() => setAnswer("no")}
                  style={chip(answer === "no")}
                >
                  Sorry, I can’t make it
                </button>
              </div>
              {answer === "yes" && (
                <>
                  <label htmlFor="extra" style={{ fontWeight: 700 }}>
                    Is anyone coming with you?
                  </label>
                  <p style={{ margin: "2px 0 8px", color: "#5b6577", fontSize: 14 }}>
                    Count only the extra guests. We already have you down.
                  </p>
                  <select
                    id="extra"
                    value={extra}
                    onChange={(e) => setExtra(Number(e.target.value))}
                    style={{
                      padding: 10,
                      borderRadius: 10,
                      border: "1.5px solid #c9d5ef",
                      font: "16px system-ui",
                      marginBottom: 20,
                    }}
                  >
                    {[0, 1, 2, 3, 4, 5].map((n) => (
                      <option key={n} value={n}>
                        {n === 0 ? "Just me" : `${n} extra guest${n === 1 ? "" : "s"}`}
                      </option>
                    ))}
                  </select>
                  <p style={{ fontWeight: 700, margin: "0 0 8px" }}>
                    Any dietary requirements for anyone in your party?
                  </p>
                  <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 20 }}>
                    {DIETS.map((d) => {
                      const on = diets.includes(d);
                      return (
                        <button
                          key={d}
                          type="button"
                          aria-pressed={on}
                          onClick={() =>
                            setDiets(on ? diets.filter((x) => x !== d) : [...diets, d])
                          }
                          style={chip(on)}
                        >
                          {d}
                        </button>
                      );
                    })}
                  </div>
                </>
              )}
              <label htmlFor="note" style={{ fontWeight: 700 }}>
                Anything else? <span style={{ fontWeight: 400, color: "#5b6577" }}>(optional)</span>
              </label>
              <textarea
                id="note"
                value={note}
                maxLength={400}
                onChange={(e) => setNote(e.target.value)}
                rows={3}
                style={{
                  width: "100%",
                  boxSizing: "border-box",
                  marginTop: 6,
                  padding: 10,
                  borderRadius: 10,
                  border: "1.5px solid #c9d5ef",
                  font: "16px system-ui",
                }}
              />
              {state === "error" && (
                <p role="alert" style={{ color: "#b3261e", marginTop: 12 }}>
                  {message}
                </p>
              )}
              <button
                type="button"
                onClick={submit}
                disabled={state === "sending"}
                style={{
                  marginTop: 20,
                  padding: "14px 28px",
                  borderRadius: 999,
                  border: 0,
                  background: NAVY,
                  color: "#fff",
                  font: "700 16px system-ui",
                  cursor: "pointer",
                  opacity: state === "sending" ? 0.6 : 1,
                }}
              >
                {state === "sending" ? "Sending…" : "Send my reply"}
              </button>
            </>
          )}
        </div>
        <p style={{ textAlign: "center", color: "#5b6577", fontSize: 13, marginTop: 16 }}>
          Basil &amp; Brass Events · Pune
        </p>
      </div>
    </main>
  );
}
