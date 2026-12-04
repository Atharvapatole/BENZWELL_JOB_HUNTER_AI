import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import type { StructuredResume } from "@/types/database";

export function renderResumeMarkdown(resume: StructuredResume): string {
  const lines: string[] = [];
  lines.push(`# ${resume.full_name || "Candidate Resume"}`);
  const contactParts = [resume.email, resume.phone, resume.location].filter(Boolean);
  if (contactParts.length) lines.push(contactParts.join(" | "));
  lines.push("");

  if (resume.summary) {
    lines.push("## Professional Summary");
    lines.push(resume.summary);
    lines.push("");
  }

  if (resume.skills.length) {
    lines.push("## Skills");
    lines.push(resume.skills.join(" • "));
    lines.push("");
  }

  if (resume.experience.length) {
    lines.push("## Work Experience");
    for (const exp of resume.experience) {
      lines.push(`### ${exp.role} — ${exp.company} (${exp.duration})`);
      for (const h of exp.highlights || []) {
        lines.push(`- ${h}`);
      }
      lines.push("");
    }
  }

  if (resume.projects.length) {
    lines.push("## Projects");
    for (const proj of resume.projects) {
      lines.push(`### ${proj.name}`);
      if (proj.description) lines.push(proj.description);
      if (proj.technologies?.length) lines.push(`Technologies: ${proj.technologies.join(", ")}`);
      lines.push("");
    }
  }

  if (resume.education.length) {
    lines.push("## Education");
    for (const edu of resume.education) {
      lines.push(`- **${edu.degree}** ${edu.field ? `in ${edu.field}` : ""} — ${edu.institution} ${edu.year ? `(${edu.year})` : ""}`);
    }
    lines.push("");
  }

  if (resume.certifications.length) {
    lines.push("## Certifications");
    for (const cert of resume.certifications) {
      lines.push(`- ${cert}`);
    }
    lines.push("");
  }

  if (resume.achievements.length) {
    lines.push("## Achievements");
    for (const ach of resume.achievements) {
      lines.push(`- ${ach}`);
    }
  }

  return lines.join("\n");
}

function wrapText(text: string, maxChars: number): string[] {
  const clean = text.replace(/[^\x20-\x7E]/g, " ");
  const words = clean.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = "";
  for (const w of words) {
    if ((current + " " + w).trim().length > maxChars) {
      if (current) lines.push(current);
      current = w;
    } else {
      current = (current + " " + w).trim();
    }
  }
  if (current) lines.push(current);
  return lines;
}

export async function generateResumePdfBuffer(resume: StructuredResume): Promise<Buffer> {
  const pdfDoc = await PDFDocument.create();
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);

  let page = pdfDoc.addPage([595.28, 841.89]); // A4
  const margin = 48;
  let y = 795;

  const ensureSpace = (needed = 24) => {
    if (y - needed < margin) {
      page = pdfDoc.addPage([595.28, 841.89]);
      y = 795;
    }
  };

  const drawLine = (text: string, size: number, bold = false, color = rgb(0.08, 0.12, 0.2)) => {
    const wrapped = wrapText(text, bold ? 82 : 90);
    for (const line of wrapped) {
      ensureSpace(size + 6);
      page.drawText(line, {
        x: margin,
        y,
        size,
        font: bold ? fontBold : fontRegular,
        color,
      });
      y -= size + 5;
    }
  };

  drawLine(resume.full_name || "Candidate Resume", 18, true, rgb(0.02, 0.25, 0.2));
  const contact = [resume.email, resume.phone, resume.location].filter(Boolean).join("  |  ");
  if (contact) drawLine(contact, 10, false, rgb(0.3, 0.35, 0.42));
  y -= 8;

  const section = (title: string) => {
    ensureSpace(32);
    y -= 6;
    drawLine(title.toUpperCase(), 11, true, rgb(0.02, 0.45, 0.32));
    y -= 2;
  };

  if (resume.summary) {
    section("Professional Summary");
    drawLine(resume.summary, 10);
  }

  if (resume.skills.length) {
    section("Skills");
    drawLine(resume.skills.join(" • "), 10);
  }

  if (resume.experience.length) {
    section("Work Experience");
    for (const exp of resume.experience) {
      drawLine(`${exp.role} — ${exp.company} (${exp.duration})`, 10.5, true);
      for (const h of exp.highlights || []) {
        drawLine(`- ${h}`, 9.5);
      }
      y -= 4;
    }
  }

  if (resume.projects.length) {
    section("Projects");
    for (const p of resume.projects) {
      drawLine(p.name, 10.5, true);
      if (p.description) drawLine(p.description, 9.5);
      if (p.technologies?.length) drawLine(`Tech: ${p.technologies.join(", ")}`, 9);
      y -= 3;
    }
  }

  if (resume.education.length) {
    section("Education");
    for (const edu of resume.education) {
      drawLine(
        `${edu.degree}${edu.field ? ` in ${edu.field}` : ""} — ${edu.institution}${edu.year ? ` (${edu.year})` : ""}`,
        10
      );
    }
  }

  if (resume.certifications.length) {
    section("Certifications");
    for (const c of resume.certifications) drawLine(`- ${c}`, 9.5);
  }

  if (resume.achievements.length) {
    section("Achievements");
    for (const a of resume.achievements) drawLine(`- ${a}`, 9.5);
  }

  const bytes = await pdfDoc.save();
  return Buffer.from(bytes);
}
