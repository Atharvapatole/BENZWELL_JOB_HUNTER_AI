import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import type { InterviewSessionRecord } from "@/types/database";

function wrapPdfLines(text: string, maxChars: number): string[] {
  // Standard PDF WinAnsi fonts only support Latin printable chars cleanly
  const safe = text.replace(/[^\x20-\x7E]/g, " ");
  const words = safe.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    if ((line + " " + w).trim().length > maxChars) {
      if (line) lines.push(line);
      line = w;
    } else {
      line = (line + " " + w).trim();
    }
  }
  if (line) lines.push(line);
  return lines;
}

export async function generateInterviewReportPdfBuffer(
  session: InterviewSessionRecord
): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const fontRegular = await doc.embedFont(StandardFonts.Helvetica);
  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);

  const pageWidth = 612;
  const pageHeight = 792;
  const margin = 48;
  let page = doc.addPage([pageWidth, pageHeight]);
  let y = pageHeight - margin;

  const ensureSpace = (needed = 24) => {
    if (y - needed < margin) {
      page = doc.addPage([pageWidth, pageHeight]);
      y = pageHeight - margin;
    }
  };

  const drawTextLine = (
    text: string,
    opts?: { bold?: boolean; size?: number; color?: [number, number, number]; indent?: number }
  ) => {
    const size = opts?.size ?? 10;
    const indent = opts?.indent ?? 0;
    const color = opts?.color ?? [0.12, 0.16, 0.23];
    const wrapped = wrapPdfLines(text, Math.floor((pageWidth - margin * 2 - indent) / (size * 0.52)));
    for (const line of wrapped.length ? wrapped : [""]) {
      ensureSpace(size + 6);
      page.drawText(line, {
        x: margin + indent,
        y,
        size,
        font: opts?.bold ? fontBold : fontRegular,
        color: rgb(color[0], color[1], color[2]),
      });
      y -= size + 5;
    }
  };

  const summary = (session.report_summary || {}) as Record<string, unknown>;

  drawTextLine("BENZWELL AI - INTERVIEW PERFORMANCE REPORT", {
    bold: true,
    size: 16,
    color: [0.06, 0.45, 0.34],
  });
  y -= 4;
  drawTextLine(`${session.job_title} | ${session.company_name}`, { bold: true, size: 12 });
  drawTextLine(
    `Coach: ${(session.coach_gender || "female").toUpperCase()} | Language: ${session.language || "en"} | Type: ${session.setup_interview_type || session.interview_type} | Level: ${session.experience_level || "Intermediate"} | Difficulty: ${session.setup_difficulty || session.difficulty}`,
    { size: 9, color: [0.35, 0.41, 0.5] }
  );
  drawTextLine(
    `Date: ${(session.completed_at || session.created_at).slice(0, 10)} | Duration Target: ${session.duration_minutes} min`,
    { size: 9, color: [0.35, 0.41, 0.5] }
  );
  y -= 8;

  drawTextLine("SCORE SUMMARY", { bold: true, size: 12, color: [0.06, 0.45, 0.34] });
  drawTextLine(
    `Overall Practice Score: ${session.overall_score ?? 0}/100`,
    { bold: true, size: 11 }
  );
  drawTextLine(
    `Communication: ${session.communication_score ?? 0}/100  |  Technical Knowledge: ${session.technical_score ?? 0}/100  |  Behavioral Structure: ${session.behavioral_score ?? 0}/100`
  );
  drawTextLine(
    `Confidence & Clarity: ${Number(summary.confidence_clarity_score ?? 0)}/100  |  Relevance: ${Number(summary.relevance_score ?? 0)}/100  |  Problem Solving: ${Number(summary.problem_solving_score ?? 0)}/100`
  );
  y -= 8;

  if (summary.overall_summary) {
    drawTextLine("INTERVIEW SUMMARY", { bold: true, size: 11, color: [0.06, 0.45, 0.34] });
    drawTextLine(String(summary.overall_summary));
    y -= 6;
  }

  const listSections: Array<[string, unknown]> = [
    ["KEY STRENGTHS", summary.strengths],
    ["AREAS FOR IMPROVEMENT (WEAKNESSES)", summary.weaknesses],
    ["PERSONALIZED PRACTICE PLAN", summary.practice_plan],
  ];

  for (const [heading, items] of listSections) {
    if (Array.isArray(items) && items.length > 0) {
      drawTextLine(heading, { bold: true, size: 11, color: [0.06, 0.45, 0.34] });
      for (const item of items) {
        drawTextLine(`- ${String(item)}`, { indent: 8 });
      }
      y -= 6;
    }
  }

  const wellAnswered = summary.questions_well_answered;
  if (Array.isArray(wellAnswered) && wellAnswered.length > 0) {
    drawTextLine("QUESTIONS ANSWERED WELL", { bold: true, size: 11, color: [0.06, 0.45, 0.34] });
    for (const q of wellAnswered) {
      const obj = q as { question?: string; score?: number };
      drawTextLine(`- [${obj.score ?? 0}/100] ${obj.question || ""}`, { indent: 8 });
    }
    y -= 6;
  }

  const needImp = summary.questions_needing_improvement;
  if (Array.isArray(needImp) && needImp.length > 0) {
    drawTextLine("QUESTIONS NEEDING IMPROVEMENT", { bold: true, size: 11, color: [0.65, 0.3, 0.1] });
    for (const q of needImp) {
      const obj = q as { question?: string; score?: number; missingPoints?: string[] };
      drawTextLine(`- [${obj.score ?? 0}/100] ${obj.question || ""}`, { indent: 8 });
      if (obj.missingPoints?.length) {
        drawTextLine(`Missing: ${obj.missingPoints.join("; ")}`, {
          indent: 16,
          size: 9,
          color: [0.4, 0.45, 0.52],
        });
      }
    }
    y -= 6;
  }

  const betterAnswers = summary.suggested_better_answers;
  if (Array.isArray(betterAnswers) && betterAnswers.length > 0) {
    drawTextLine("SUGGESTED STRONGER ANSWERS", { bold: true, size: 11, color: [0.06, 0.45, 0.34] });
    for (const item of betterAnswers.slice(0, 6)) {
      const obj = item as { question?: string; suggestedAnswer?: string };
      drawTextLine(`Q: ${obj.question || ""}`, { bold: true, indent: 6, size: 9 });
      drawTextLine(`Coach Outline: ${obj.suggestedAnswer || ""}`, { indent: 10, size: 9 });
    }
    y -= 6;
  }

  drawTextLine(
    "Practice assessment only: scores measure structured practice performance and do not predict real hiring decisions.",
    { size: 8, color: [0.45, 0.5, 0.58] }
  );

  const bytes = await doc.save();
  return Buffer.from(bytes);
}
