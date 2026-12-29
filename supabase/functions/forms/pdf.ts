// Turns the paperwork into PDFs: the consent form (blank or signed), and the terms, privacy and policies pages as they are on the website.
import { PDFDocument, StandardFonts, rgb, type PDFFont } from "npm:pdf-lib@1.17.1";
import { isMinorForm, signedOn, type Signed } from "./mail.ts";

// "# " title, "## " heading, "- " bullet, anything else a paragraph. "Label:: value" is a filled-in line.
type Doc = { title: string; body: string; note?: string };
const INK = rgb(0.03, 0.09, 0.12), BLUE = rgb(0.04, 0.44, 0.64), GREY = rgb(0.32, 0.41, 0.45);
const W = 612, H = 792, X = 64, TOP = 716, END = 72;

export async function makePdf({ title, body, note }: Doc): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(title); pdf.setAuthor("Between The Lines Performance LLC"); pdf.setLanguage("en-US");
  const font = await pdf.embedFont(StandardFonts.Helvetica), bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  // The built-in fonts cover Western European letters. Anything else loses its accent, or shows as "?" (the saved record keeps the exact name).
  const has = new Set(font.getCharacterSet());
  const safe = (s: string) => [...s.normalize("NFC").replace(/[\u2060\u200b]/g, "").replace(/\s/g, " ")].map((c) => has.has(c.codePointAt(0)!) ? c : [...c.normalize("NFD")].filter((x) => has.has(x.codePointAt(0)!)).join("") || "?").join("");

  let page = pdf.addPage([W, H]), y = TOP;
  const room = (n: number) => { if (y - n < END) { page = pdf.addPage([W, H]); y = TOP; } };
  const wrap = (s: string, f: PDFFont, size: number, width: number) => {
    const lines: string[] = [];
    let line = "";
    for (const w of safe(s).split(" ").filter(Boolean)) {
      const next = line ? `${line} ${w}` : w;
      if (line && f.widthOfTextAtSize(next, size) > width) { lines.push(line); line = w; } else line = next;
    }
    if (line) lines.push(line);
    // No last line with one word on its own.
    const last = lines.at(-1), prev = lines.at(-2)?.split(" ");
    if (last && !last.includes(" ") && prev && prev.length > 2) { lines[lines.length - 1] = `${prev.pop()} ${last}`; lines[lines.length - 2] = prev.join(" "); }
    return lines;
  };
  const write = (s: string, { f = font, size = 10.5, lead = 15.5, color = INK, x = X, after = 8, keep = 0 } = {}) => {
    const lines = wrap(s, f, size, W - X - x);
    room(Math.min(lines.length, 2) * lead + keep);
    for (const l of lines) { room(lead); page.drawText(l, { x, y: y - size, size, font: f, color }); y -= lead; }
    y -= after;
  };

  write("Between The Lines Performance LLC", { f: bold, size: 10, color: BLUE, after: 14 });
  write(title, { f: bold, size: 22, lead: 28, after: 6 });
  if (note) write(note, { color: GREY, after: 14 });
  for (const line of body.split("\n").filter((l) => l.trim())) {
    if (line.startsWith("## ")) { y -= 8; write(line.slice(3), { f: bold, size: 13, lead: 18, after: 4, keep: 36 }); }
    else if (line.startsWith("- ")) { room(31); page.drawCircle({ x: X + 4, y: y - 7, size: 1.6, color: BLUE }); write(line.slice(2), { x: X + 16, after: 4 }); }
    else if (line.includes(":: ")) { const [k, v] = line.split(":: "); room(34); write(k, { size: 9, lead: 12, color: GREY, after: 1 }); write(v, { f: bold, size: 11, after: 8 }); }
    else write(line);
  }
  const pages = pdf.getPages();
  pages.forEach((q, n) => { const s = `Page ${n + 1} of ${pages.length}`; q.drawText(s, { x: W - X - font.widthOfTextAtSize(s, 9), y: 40, size: 9, font, color: GREY }); });
  return await pdf.save();
}

export const blankForm = (d: { title: string; body: string; version: number }) => makePdf({ title: d.title, note: `Version ${d.version}. This copy is for you to read and keep. Use the button in the email to sign.`, body: d.body });

export function signedForm(s: Signed) {
  const minor = isMinorForm(s), role = s.signer_relationship === "guardian" ? "legal guardian" : "parent";
  const born = new Date(`${s.date_of_birth}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "long", day: "numeric", year: "numeric" });
  const at = new Date(s.signed_at).toLocaleString("en-US", { timeZone: "America/New_York", dateStyle: "long", timeStyle: "short" });
  const facts = [
    ["Athlete", s.athlete_name], ["Date of birth", born], ["Athlete's email", s.athlete_email],
    ...(minor ? [[role === "parent" ? "Parent" : "Legal guardian", s.signer_name], [`Email of the ${role}`, s.signer_email]] : []),
    ["Emergency contact", `${s.emergency_name}, ${s.emergency_phone}`],
  ], signs = [
    ["Athlete's signature", s.athlete_signature], ...(minor ? [[`Signature of the ${role}`, s.signer_name]] : []),
    ["Signed online", `${at} Eastern`], ["Form", `Version ${s.document_version}, record ${s.id}`],
  ];
  const list = (rows: string[][]) => rows.map(([k, v]) => `${k}:: ${v}`).join("\n");
  return makePdf({ title: s.title, note: `Signed copy, ${signedOn(s)}`, body: `## Details\n${list(facts)}\n## Signatures\n${list(signs)}\n## What was signed\n${s.body}` });
}

// The words of one of the website's legal pages, so the attachment always matches the page.
const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', nbsp: " ", ndash: "–", mdash: "—", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“" };
const plain = (html: string) => html.replace(/<\/strong>(?=[A-Z])/g, ": ").replace(/<br[^>]*>/g, " ").replace(/<[^>]+>/g, "").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&(\w+);/g, (m, n) => NAMED[n] ?? m).replace(/\s+/g, " ").trim();
export function pageDoc(html: string): Doc {
  const main = html.match(/<main[\s\S]*<\/main>/)?.[0] ?? "", title = plain(main.match(/<h1[^>]*>([\s\S]*?)<\/h1>/)?.[1] ?? "");
  const text = main.slice(main.indexOf('class="legal-main"')), mark: Record<string, string> = { h2: "## ", h3: "## ", li: "- ", p: "" };
  const body = [...text.matchAll(/<(h2|h3|li|p)\b[^>]*>([\s\S]*?)<\/\1>/g)].map(([, tag, inner]) => mark[tag] + plain(inner)).join("\n");
  if (!title || body.length < 500) throw new Error("legal page not readable");
  return { title, note: plain(main.match(/class="legal-date"[^>]*>([\s\S]*?)<\/p>/)?.[1] ?? ""), body };
}
