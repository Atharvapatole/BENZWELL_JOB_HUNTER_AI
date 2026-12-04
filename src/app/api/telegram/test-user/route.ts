import { NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { sendDailyReportToUser } from "@/lib/telegram/service";

export async function POST() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const result = await sendDailyReportToUser(user.id, "test");
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error || "Failed to send test report" },
      { status: 400 }
    );
  }
  return NextResponse.json({ success: true, reportContent: result.reportContent });
}
