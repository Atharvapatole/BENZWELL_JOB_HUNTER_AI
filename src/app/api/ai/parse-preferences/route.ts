import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { callAiJson } from "@/lib/ai/router";

const ParsedPreferencesSchema = z.object({
  job_categories: z.array(z.string()).default([]),
  job_titles: z.array(z.string()).default([]),
  skills: z.array(z.string()).default([]),
});

function heuristicParsePreferences(prompt: string) {
  const lower = prompt.toLowerCase();
  const categories = new Set<string>();
  const titles = new Set<string>();
  const skills = new Set<string>();

  const map: Array<[string[], string, string[], string[]]> = [
    [["frontend", "react", "next", "ui", "web"], "Technology", ["Frontend Developer", "React Developer"], ["React", "Next.js", "TypeScript", "Tailwind CSS"]],
    [["backend", "node", "api", "server", "python", "java"], "Technology", ["Backend Developer", "Software Engineer"], ["Node.js", "PostgreSQL", "REST API", "Docker"]],
    [["software", "developer", "engineer", "full stack", "fullstack"], "Technology", ["Software Developer", "Full Stack Engineer"], ["TypeScript", "JavaScript", "Git"]],
    [["ai", "machine learning", "llm", "artificial intelligence"], "Artificial Intelligence", ["AI Engineer", "Machine Learning Engineer"], ["Python", "AI", "LLM", "PyTorch"]],
    [["data", "analyst", "analytics", "bi"], "Data & Analytics", ["Data Analyst"], ["SQL", "Python", "Excel", "Power BI"]],
    [["finance", "financial", "accountant", "banking"], "Finance", ["Financial Analyst", "Accountant"], ["Financial Modeling", "Excel", "Accounting"]],
    [["marketing", "seo", "growth", "digital"], "Marketing", ["Digital Marketing Manager"], ["SEO", "Content Marketing", "Google Analytics"]],
    [["sales", "business development", "bd"], "Sales", ["Business Development Executive"], ["CRM", "B2B Sales", "Negotiation"]],
    [["hr", "human resources", "recruit"], "Human Resources", ["Human Resources Specialist", "Technical Recruiter"], ["Talent Acquisition", "HRIS"]],
    [["design", "ux", "ui/ux", "product design"], "Design", ["Product Designer", "UI/UX Designer"], ["Figma", "Prototyping", "Design Systems"]],
  ];

  for (const [keywords, cat, ts, sk] of map) {
    if (keywords.some((kw) => lower.includes(kw))) {
      categories.add(cat);
      ts.forEach((t) => titles.add(t));
      sk.forEach((s) => skills.add(s));
    }
  }

  return {
    job_categories: Array.from(categories),
    job_titles: Array.from(titles),
    skills: Array.from(skills),
  };
}

export async function POST(request: Request) {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json();
  const prompt = String(body.prompt || "").trim();
  if (prompt.length < 4) {
    return NextResponse.json({ error: "Please describe the roles you are looking for." }, { status: 400 });
  }

  const aiRes = await callAiJson(
    {
      userId: user.id,
      operation: "parse_job_preferences",
      temperature: 0.2,
      cacheTtlMs: 10 * 60 * 1000,
      systemPrompt: `Convert the user's job search description into structured searchable keywords in JSON:
{
  "job_categories": string[],
  "job_titles": string[],
  "skills": string[]
}
Return concise, industry-standard titles, categories, and skills.`,
      userPrompt: prompt,
    },
    ParsedPreferencesSchema
  );

  if (aiRes.ok && aiRes.data) {
    return NextResponse.json({
      ...aiRes.data,
      usedAi: true,
      provider: aiRes.provider,
    });
  }

  return NextResponse.json({
    ...heuristicParsePreferences(prompt),
    usedAi: false,
    warning: aiRes.error,
  });
}
