import { MAX_RUN_GUESTS, MAX_RUN_REPLIES } from "./run-scenario";

// Self-description of POST /api/v1/engine/run, served by GET on the same URL. Documentation only: nothing here changes behaviour.
export function runContract(origin: string) {
  return {
    endpoint: "/api/v1/engine/run",
    method: "POST",
    content_type: "multipart/form-data",
    purpose:
      "One call: activate an event from a workbook, process guest replies in order, optionally close the event, and return the report. Email is simulated: nothing is sent to anyone. Nothing is stored on the server.",
    fields: {
      file: {
        type: "file (.xlsx)",
        required: true,
        note: "Sheets Guests and Event. At most 4 MB.",
      },
      replies: {
        type: "string (JSON array)",
        required: false,
        default: "[]",
        note: `Processed in order; at most ${MAX_RUN_REPLIES}.`,
        item_schema: {
          from: "string: the guest's email address as listed in the workbook (case-insensitive)",
          body: "string: the reply text, in the guest's own words",
        },
      },
      close: {
        type: 'string "true"',
        required: false,
        note: "Closes the event after the last reply and produces the final report. Any other value leaves it open.",
      },
      event_index: {
        type: "integer",
        required: false,
        default: 0,
        note: "Which Event row to run when the workbook lists several.",
      },
      include_state: {
        type: 'string "true"',
        required: false,
        note: "Adds the full final event state (large) as data.state.",
      },
    },
    limits: {
      max_replies: MAX_RUN_REPLIES,
      max_guests: MAX_RUN_GUESTS,
      max_workbook_bytes: 4 * 1024 * 1024,
      rate_limit: "20 runs per client per minute (429 RATE_LIMITED, retry-after header)",
    },
    success: {
      status: 200,
      shape: {
        success: true,
        data: {
          outcomes: "[{index, from, ok, code, message}] one per reply, in order",
          closed: "boolean",
          report: "object | null (null unless close=true)",
          final_email: "{to, subject, body} | null",
          guests_csv: "string | null",
          summary_csv: "string | null",
          summary:
            "null unless closed, else {event_id, event_name, venue_capacity, allocated_headcount, remaining_capacity, guest_lines:[{guest_id,status,party_size}], dietary_counts:[{requirement,count}], waitlisted:[{guest_id,party_size}], escalations:[{guest_id,subject}]}",
          emails:
            "[{index, kind, to, subject, guest_id, event_id, simulated:true, delivered:false}] every simulated outbound email, in order",
          email_mode: '"simulated"',
          issues: "workbook warnings (not errors)",
          state: "only with include_state=true",
        },
      },
    },
    errors: {
      shape: {
        success: false,
        error: {
          code: "string",
          message: "string",
          details: "object | null",
          request_id: "string",
        },
      },
      codes: {
        "400": "MISSING_FILE, INVALID_REPLIES, INVALID_EVENT_INDEX, BAD_UPLOAD",
        "413": "request larger than the body limit",
        "415": "UNSUPPORTED_MEDIA_TYPE (not multipart) or WRONG_FILE (not .xlsx)",
        "422":
          "WORKBOOK_INVALID (details.issues lists every problem; details.guests_contacted is 0) or TOO_MANY_GUESTS_FOR_RUN",
        "429": "RATE_LIMITED",
      },
    },
    example: `curl -s -X POST ${origin}/api/v1/engine/run -F "file=@guests.xlsx" -F close=true -F 'replies=[{"from":"asha@example.com","body":"Yes, bringing 2 guests. I have a nut allergy."}]'`,
  };
}
