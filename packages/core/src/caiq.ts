import type { Answer } from "./security.js";

/**
 * Our questionnaire controls mapped to CSA Cloud Controls Matrix v4 control IDs. A completed
 * CAIQ answers questions numbered under these IDs (IAM-14.1, IAM-14.2 ...). SSO has no CCM
 * control that asks about customer-facing single sign-on, so it stays for the vendor to answer.
 */
export const CCM_MAPPING: Record<string, readonly string[]> = {
  MFA: ["IAM-14"],
  ENCRYPTION_TRANSIT: ["CEK-03"],
  ENCRYPTION_REST: ["CEK-03"],
  ACCESS_REVIEWS: ["IAM-08"],
  VULN_MGMT: ["TVM-03", "TVM-07"],
  PENTEST: ["TVM-06"],
  LOGGING: ["LOG-03", "LOG-05"],
  IR_PLAN: ["SEF-03", "SEF-04"],
  SDLC: ["AIS-04", "AIS-05"],
  BACKGROUND_CHECKS: ["HRS-01"],
  DATA_DELETION: ["DSP-16"],
  SUBPROCESSOR_LIST: ["DSP-14"],
  BCP_DR: ["BCR-09", "BCR-10"],
  VENDOR_MGMT: ["STA-08", "STA-14"],
  PRIVILEGED_ACCESS: ["IAM-10"],
};

const MAX_COMMENT = 1000;
const QUESTION_ID = /^([A-Z]{3})-(\d{2})(?:\.\d+)?$/;

/** RFC 4180 CSV: quoted fields, doubled quotes, commas and newlines inside quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += ch;
  }
  if (field || row.length) rows.push([...row, field]);
  return rows.filter((r) => r.some((cell) => cell.trim()));
}

/** One answered question from a vendor's completed questionnaire (CAIQ or SIG Lite). */
export interface SourceAnswer {
  questionId: string;
  answer: Answer;
  note: string;
}

function normalizeAnswer(raw: string): Answer | null {
  const v = raw.trim().toLowerCase();
  if (v === "yes" || v === "y") return "YES";
  if (v === "no" || v === "n") return "NO";
  if (v === "na" || v === "n/a" || v === "not applicable") return "NA";
  return null;
}

interface Columns {
  id: RegExp;
  answer: RegExp;
  note: RegExp;
  questionId: RegExp;
}

/** Finds the question-ID, answer and notes columns by header text, wherever the header row sits. */
function readSheet(rows: string[][], columns: Columns): SourceAnswer[] {
  const headerIndex = rows.findIndex((r) => r.some((c) => columns.id.test(c)));
  if (headerIndex < 0) return [];
  const header = rows[headerIndex]!;
  const idCol = header.findIndex((c) => columns.id.test(c));
  const answerCol = header.findIndex((c) => columns.answer.test(c) && !/question|additional/i.test(c));
  const noteCol = header.findIndex((c) => columns.note.test(c));
  if (answerCol < 0) return [];
  return rows.slice(headerIndex + 1).flatMap((r) => {
    const questionId = (r[idCol] ?? "").trim().toUpperCase();
    const answer = normalizeAnswer(r[answerCol] ?? "");
    if (!columns.questionId.test(questionId) || !answer) return [];
    return [{ questionId, answer, note: noteCol >= 0 ? (r[noteCol] ?? "").trim() : "" }];
  });
}

export const readCaiq = (rows: string[][]) => readSheet(rows, { id: /question id/i, answer: /answer/i, note: /implementation description|notes|comment/i, questionId: QUESTION_ID });

/** SIG Lite numbers questions like A.1 or SL.12; responses sit in a Response column. */
const SIG_QUESTION_ID = /^[A-Z]{1,4}[.-]?\d+(?:\.\d+)*$/;
export const readSig = (rows: string[][]) =>
  readSheet(rows, { id: /ques(tion)?\.?\s*(num|no\b|#|id)|^serial|^ref/i, answer: /response|answer/i, note: /additional information|comment|notes/i, questionId: SIG_QUESTION_ID });

function combine(answers: Answer[]): Answer {
  if (answers.includes("NO")) return answers.every((a) => a === "NO") ? "NO" : "PARTIAL";
  if (answers.every((a) => a === "NA")) return "NA";
  return answers.every((a) => a === "YES" || a === "NA") ? "YES" : "PARTIAL";
}

export interface MappedAnswer {
  controlId: string;
  answer: Answer;
  comment: string;
}

/** One answer per mapped control: all Yes stays Yes, any No with a Yes becomes Partial. */
function mapAnswers(responses: SourceAnswer[], controlIds: readonly string[], sourceIds: (controlId: string) => readonly string[] | undefined, matches: (questionId: string, sourceId: string) => boolean, label: string): MappedAnswer[] {
  return controlIds.flatMap((controlId) => {
    const ids = sourceIds(controlId);
    if (!ids?.length) return [];
    const matched = responses.filter((r) => ids.some((id) => matches(r.questionId, id)));
    if (!matched.length) return [];
    const notes = matched.filter((r) => r.note).map((r) => `${r.questionId}: ${r.note}`);
    const comment = [`From ${label} ${matched.map((r) => r.questionId).join(", ")}`, ...notes].join("; ").slice(0, MAX_COMMENT);
    return [{ controlId, answer: combine(matched.map((r) => r.answer)), comment }];
  });
}

const CCM_ID_LENGTH = "IAM-14".length;
export const mapCaiq = (responses: SourceAnswer[], controlIds: readonly string[]) => mapAnswers(responses, controlIds, (id) => CCM_MAPPING[id], (q, ccm) => q.slice(0, CCM_ID_LENGTH) === ccm, "CAIQ");

/** SIG Lite question numbers per control. The question set is licensed, so each organization supplies its own mapping. */
export type SigMapping = Record<string, string[]>;

export const mapSig = (responses: SourceAnswer[], controlIds: readonly string[], mapping: SigMapping) => mapAnswers(responses, controlIds, (id) => mapping[id], (q, sig) => q === sig.toUpperCase(), "SIG Lite");

/** Reads a two-column mapping sheet (SIG question number, control ID). Rows naming an unknown control are returned, not kept. */
export function readSigMapping(rows: string[][], knownControls: readonly string[]): { mapping: SigMapping; unknown: string[] } {
  const mapping: SigMapping = {};
  const unknown: string[] = [];
  for (const [rawQuestion = "", rawControl = ""] of rows) {
    const question = rawQuestion.trim().toUpperCase();
    const control = rawControl.trim().toUpperCase();
    if (!SIG_QUESTION_ID.test(question)) continue;
    if (!knownControls.includes(control)) {
      unknown.push(control || "(blank)");
      continue;
    }
    mapping[control] = [...new Set([...(mapping[control] ?? []), question])];
  }
  return { mapping, unknown };
}
