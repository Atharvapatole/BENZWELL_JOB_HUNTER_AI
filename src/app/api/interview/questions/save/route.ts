import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const saveQuestionSchema = z.object({
  questionId: z.string().uuid(),
  saved: z.boolean(),
  sampleAnswer: z.string().trim().min(5).max(8000).optional(),
});

export async function POST(request: Request) {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json().catch(() => ({}));
  const parsed = saveQuestionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid save request" }, { status: 400 });
  }

  const updates: Record<string, unknown> = {
    saved_for_practice: parsed.data.saved,
  };
  if (parsed.data.sampleAnswer) {
    updates.sample_answer = parsed.data.sampleAnswer;
  }

  const { data, error } = await supabase
    .from("interview_questions")
    .update(updates)
    .eq("id", parsed.data.questionId)
    .eq("user_id", user.id)
    .select("*")
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ success: true, question: data });
}
