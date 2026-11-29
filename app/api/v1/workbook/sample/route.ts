import { NextResponse, type NextRequest } from "next/server";
import { fail, newRequestId } from "@/lib/errors/envelope";
import { buildDemoWorkbook, buildSampleWorkbook } from "@/lib/rsvp/workbook";
import { clientKey, rateLimit } from "@/lib/security/rate-limit";

// Generates a synthetic workbook in the official format (example.com addresses) so an evaluator can try the workflow
// without preparing a file. Fully synthetic and reproducible. Visible from the evaluator page, not a hidden route.

export async function GET(request: NextRequest) {
  const requestId = newRequestId();
  if (!rateLimit(`sample:${clientKey(request.headers)}`, 30, 60_000))
    return NextResponse.json(
      fail("RATE_LIMITED", "Too many requests. Please wait a moment.", requestId),
      { status: 429 },
    );
  const params = request.nextUrl.searchParams;
  if (params.get("scenario") === "assignment-demo") {
    const demo = await buildDemoWorkbook();
    return new NextResponse(new Uint8Array(demo), {
      status: 200,
      headers: {
        "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "content-disposition": 'attachment; filename="basil-brass-assignment-demo-20-guests.xlsx"',
        "cache-control": "no-store",
      },
    });
  }
  const guests = Math.min(500, Math.max(1, Math.floor(Number(params.get("guests") ?? "10")) || 10));
  const capParam = Number(params.get("capacity"));
  const capacity =
    Number.isInteger(capParam) && capParam > 0 && capParam <= 100000 ? capParam : undefined;
  const buffer = await buildSampleWorkbook({ guests, capacity });
  return new NextResponse(new Uint8Array(buffer), {
    status: 200,
    headers: {
      "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": `attachment; filename="basil-brass-sample-${guests}-guests.xlsx"`,
      "cache-control": "no-store",
    },
  });
}
