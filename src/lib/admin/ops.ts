"use client";
/**
 * Admin operations, run in the browser as the signed-in admin. Row level
 * security allows these writes only for users whose role is admin, so a
 * student calling them gets nothing back.
 */
import { copyDialog } from "@/components/ui/dialog";
import { z } from "zod";
import { BASE_PATH, createClient } from "@/lib/supabase/client";
import { fbool, fint, fopt, fstr } from "@/lib/use-action";
import { parseInterviewPdf } from "@/lib/questions/pdf-parse";
import {
  detectCountryInconsistency,
  detectPolicyConflicts,
  detectSensitivity,
  detectUniversityMention,
  normaliseQuestion,
  similarity,
  DUPLICATE_THRESHOLD,
  SIMILAR_THRESHOLD,
} from "@/lib/questions/analysis";

const db = () => createClient();
const fail = (msg: string): never => { throw new Error(msg); };
const lines = (f: FormData, k: string) => fstr(f, k).split(/\r?\n|,/).map((s) => s.trim()).filter(Boolean);

// ---------------------------------------------------------------------------
// Universities & courses
// ---------------------------------------------------------------------------
export async function saveUniversity(form: FormData): Promise<string> {
  const id = fopt(form, "id");
  const parsed = z.object({
    name: z.string().min(2).max(160),
    country: z.string().min(2).max(40),
    city: z.string().max(80).nullable(),
    website: z.string().url().nullable(),
  }).safeParse({ name: fstr(form, "name"), country: fstr(form, "country") || "UK", city: fopt(form, "city"), website: fopt(form, "website") });
  if (!parsed.success) fail("Check the university name and website URL.");
  const row = { ...parsed.data!, is_active: id ? fbool(form, "is_active") : true, notes: fopt(form, "notes") };
  const res = id ? await db().from("universities").update(row).eq("id", id).select("id").single() : await db().from("universities").insert(row).select("id").single();
  if (res.error) fail(res.error.code === "23505" ? "A university with that name already exists." : "Could not save the university.");
  return res.data!.id;
}

/** How many interviews (student records) would go with a university or course. */
export async function countInterviews(filter: { universityId?: string; courseId?: string }): Promise<number> {
  let q = db().from("interview_invitations").select("id", { count: "exact", head: true });
  if (filter.universityId) q = q.eq("university_id", filter.universityId);
  if (filter.courseId) q = q.eq("course_id", filter.courseId);
  const { count } = await q;
  return count ?? 0;
}

/** Permanently deletes every interview for a university or course (files included). */
async function deleteInterviewsFor(filter: { universityId?: string; courseId?: string }) {
  let q = db().from("interview_invitations").select("id");
  if (filter.universityId) q = q.eq("university_id", filter.universityId);
  if (filter.courseId) q = q.eq("course_id", filter.courseId);
  const { data } = await q;
  for (const r of data ?? []) await deleteInvitation(r.id);
}

/** Removes the stored course documents (files) of the given courses; their rows cascade. */
async function deleteCourseFiles(courseIds: string[]) {
  if (!courseIds.length) return;
  const { data: docs } = await db().from("course_documents").select("storage_path").in("course_id", courseIds);
  if (docs?.length) await db().storage.from("student-documents").remove(docs.map((d) => d.storage_path));
}

/** Permanently deletes a university with its courses, details, documents and every interview for it. */
export async function deleteUniversity(id: string) {
  await deleteInterviewsFor({ universityId: id });
  const { data: courses } = await db().from("courses").select("id").eq("university_id", id);
  await deleteCourseFiles((courses ?? []).map((c) => c.id));
  const { error } = await db().from("universities").delete().eq("id", id);
  if (error) fail(`Could not delete the university: ${error.message}`);
}

export async function saveCourse(form: FormData, adminId: string): Promise<string> {
  const universityId = z.string().uuid().parse(form.get("university_id"));
  const id = fopt(form, "id");
  const name = fstr(form, "name");
  if (name.length < 2) fail("Enter a course name.");
  const url = fopt(form, "official_url");
  if (url && !/^https?:\/\//.test(url)) fail("Official link must start with http(s)://");
  const verified = fbool(form, "is_verified");
  const row: Record<string, unknown> = {
    university_id: universityId, name, level: fopt(form, "level"), official_url: url,
    is_verified: verified, verified_at: verified ? new Date().toISOString() : null, verified_by: verified ? adminId : null,
    is_active: id ? fbool(form, "is_active") : true,
  };
  if (form.has("description")) row.description = fopt(form, "description");
  if (form.has("modules")) row.modules = fstr(form, "modules").split(/\r?\n/).map((m) => m.trim()).filter(Boolean).slice(0, 40);
  const res = id ? await db().from("courses").update(row).eq("id", id).select("id").single() : await db().from("courses").insert(row).select("id").single();
  if (res.error) fail(res.error.code === "23505" ? "That course already exists at this university." : "Could not save the course.");
  return res.data!.id;
}

/** Permanently deletes a course with its details, documents and every interview for it. */
export async function deleteCourse(id: string) {
  await deleteInterviewsFor({ courseId: id });
  await deleteCourseFiles([id]);
  const { error } = await db().from("courses").delete().eq("id", id);
  if (error) fail(`Could not delete the course: ${error.message}`);
}

export async function addCourseDetail(form: FormData) {
  const content = fstr(form, "content");
  if (content.length < 2) fail("Enter the detail text.");
  const { error } = await db().from("university_course_details").insert({
    course_id: z.string().uuid().parse(form.get("course_id")),
    kind: z.enum(["campus", "facilities", "assessment", "teaching", "entry_requirements", "other"]).parse(form.get("kind")),
    content, source_url: fopt(form, "source_url"), is_verified: fbool(form, "is_verified"),
  });
  if (error) fail("Could not add the detail.");
}

export async function deleteCourseDetail(id: string) {
  const { error } = await db().from("university_course_details").delete().eq("id", id);
  if (error) fail("Could not remove the detail.");
}

// ---------------------------------------------------------------------------
// Templates
// ---------------------------------------------------------------------------
export async function saveTemplate(form: FormData): Promise<string> {
  const id = fopt(form, "id");
  const row = {
    name: fstr(form, "name"),
    country: fstr(form, "country") || "UK",
    university_id: fopt(form, "university_id"),
    is_default: fbool(form, "is_default"),
    identity_enabled: fbool(form, "identity_enabled"),
    name_id_step_enabled: fbool(form, "name_id_step_enabled"),
    pronunciation_enabled: fbool(form, "pronunciation_enabled"),
    pronunciation_words: lines(form, "pronunciation_words").slice(0, 6),
    declaration_enabled: fbool(form, "declaration_enabled"),
    declaration_text: fopt(form, "declaration_text"),
    prep_seconds: fint(form, "prep_seconds") ?? 20,
    answer_seconds: fint(form, "answer_seconds") ?? 60,
    submission_mode: z.enum(["manual", "automatic"]).parse(form.get("submission_mode")),
    allow_early_submit: fbool(form, "allow_early_submit"),
    question_count: fint(form, "question_count") ?? 12,
    ai_question_count: fint(form, "ai_question_count") ?? 0,
    include_sensitive: fbool(form, "include_sensitive"),
    tts_default: fbool(form, "tts_default"),
  };
  if (row.name.length < 2) fail("Enter a template name.");
  if (row.prep_seconds < 0 || row.prep_seconds > 600 || row.answer_seconds < 10 || row.answer_seconds > 900) fail("Preparation must be 0–600 s and answer 10–900 s.");
  if (row.ai_question_count > row.question_count) fail("AI questions cannot exceed the total question count.");
  if (row.university_id) row.is_default = false;
  const res = id ? await db().from("interview_templates").update(row).eq("id", id).select("id").single() : await db().from("interview_templates").insert(row).select("id").single();
  if (res.error) fail(res.error.code === "23505" ? "That university (or country default) already has a template." : `Could not save: ${res.error.message}`);
  return res.data!.id;
}

export async function deleteTemplate(id: string) {
  // Interviews that used it keep their own copy of the settings (template_id becomes empty).
  const { error } = await db().from("interview_templates").delete().eq("id", id);
  if (error) fail("Could not delete the template.");
}

// ---------------------------------------------------------------------------
// Questions
// ---------------------------------------------------------------------------
type BankLite = { id: string; question_text: string; similarity_group: string | null };

export function similarityInfo(text: string, bank: BankLite[], excludeId?: string) {
  let best: { id: string; group: string | null; score: number } | null = null;
  for (const q of bank) {
    if (q.id === excludeId) continue;
    const s = normaliseQuestion(q.question_text) === normaliseQuestion(text) ? 1 : similarity(q.question_text, text);
    if (!best || s > best.score) best = { id: q.id, group: q.similarity_group, score: s };
  }
  if (!best || best.score < SIMILAR_THRESHOLD) return { group: null, duplicateOf: null, note: null };
  return {
    group: best.group ?? `q-${best.id.slice(0, 8)}`,
    duplicateOf: best.score >= DUPLICATE_THRESHOLD ? best.id : null,
    note: `${best.score >= DUPLICATE_THRESHOLD ? "Duplicate" : "Similar"} to an existing question (score ${best.score.toFixed(2)}).`,
  };
}

async function loadBankLite(): Promise<BankLite[]> {
  const { data } = await db().from("question_bank").select("id, question_text, similarity_group");
  return data ?? [];
}

export async function saveQuestion(form: FormData, intent: "approve" | "reject" | "", adminId: string): Promise<string> {
  const id = fopt(form, "id");
  const text = fstr(form, "question_text");
  if (text.length < 5) fail("Enter the question text.");
  const status = intent === "approve" ? "approved" : intent === "reject" ? "rejected" : (fopt(form, "review_status") ?? "pending_review");
  const unis = form.getAll("applicable_university_ids").map(String).filter(Boolean);
  const mention = detectUniversityMention(text);
  const sens = detectSensitivity(text);
  const row: Record<string, unknown> = {
    question_text: text,
    category_id: fstr(form, "category_id"),
    question_type: z.enum(["question", "identity_instruction", "pronunciation", "declaration"]).parse(form.get("question_type") ?? "question"),
    country: fstr(form, "country") || "UK",
    applicable_university_ids: unis,
    mentions_university: mention,
    prep_seconds: fint(form, "prep_seconds"),
    answer_seconds: fint(form, "answer_seconds"),
    submission_mode: fopt(form, "submission_mode"),
    is_mandatory: fbool(form, "is_mandatory"),
    is_sensitive: fbool(form, "is_sensitive") || (!id && sens.sensitive),
    sensitivity_reason: fopt(form, "sensitivity_reason") ?? (sens.sensitive ? sens.reason : null),
    review_status: status,
    is_active: status === "approved" ? (intent === "approve" ? true : fbool(form, "is_active")) : false,
    review_notes: fopt(form, "review_notes"),
  };
  if (intent) { row.reviewed_by = adminId; row.reviewed_at = new Date().toISOString(); }
  if (row.is_active && mention && unis.length === 0) fail(`This question names ${mention}. Choose the universities it applies to before activating it.`);
  let res;
  if (id) {
    res = await db().from("question_bank").update(row).eq("id", id).select("id").single();
  } else {
    const sim = similarityInfo(text, await loadBankLite());
    res = await db().from("question_bank").insert({
      ...row, origin: "manual", created_by: adminId, similarity_group: sim.group, duplicate_of: sim.duplicateOf,
      review_notes: [row.review_notes, sim.note].filter(Boolean).join("\n") || null,
    }).select("id").single();
  }
  if (res.error) fail(`Could not save: ${res.error.message}`);
  return res.data!.id;
}

export async function bulkReview(ids: string[], intent: "approve" | "reject" | "deactivate", adminId: string): Promise<string> {
  if (!ids.length) fail("Select at least one question.");
  const now = new Date().toISOString();
  if (intent === "approve") {
    // Never auto-activate questions that name a university without applicability set.
    const { data } = await db().from("question_bank").select("id, mentions_university, applicable_university_ids").in("id", ids);
    const blocked = (data ?? []).filter((q) => q.mentions_university && !q.applicable_university_ids.length).map((q) => q.id);
    const ok = ids.filter((i) => !blocked.includes(i));
    if (ok.length) await db().from("question_bank").update({ review_status: "approved", is_active: true, reviewed_by: adminId, reviewed_at: now }).in("id", ok);
    if (blocked.length) await db().from("question_bank").update({ review_status: "approved", is_active: false, reviewed_by: adminId, reviewed_at: now }).in("id", blocked);
    return `${ok.length} approved and activated.${blocked.length ? ` ${blocked.length} name a specific university and stay inactive until you set applicability.` : ""}`;
  }
  if (intent === "reject") {
    await db().from("question_bank").update({ review_status: "rejected", is_active: false, reviewed_by: adminId, reviewed_at: now }).in("id", ids);
    return `${ids.length} rejected.`;
  }
  await db().from("question_bank").update({ is_active: false }).in("id", ids);
  return `${ids.length} deactivated.`;
}

/** Permanently deletes a question (also imported ones). Past interviews keep the wording they showed. */
export async function deleteQuestion(id: string, _origin?: string) {
  void _origin;
  const { error } = await db().from("question_bank").delete().eq("id", id);
  if (error) fail(`Could not delete the question: ${error.message}`);
}

/** Reads a PDF in the browser and stores every detected item as pending review. */
export async function importPdf(file: File, country: string, adminId: string): Promise<string> {
  if (!file.size) fail("Choose a PDF file.");
  if (file.size > 15 * 1024 * 1024) fail("PDF is larger than 15 MB.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!(bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46)) fail("That file is not a PDF.");
  let pages: string[] = [];
  try {
    const { extractText, getDocumentProxy } = await import("unpdf");
    const pdf = await getDocumentProxy(bytes);
    if (pdf.numPages > 200) fail("PDF has more than 200 pages.");
    pages = (await extractText(pdf, { mergePages: false })).text as string[];
  } catch (e) {
    if (e instanceof Error && e.message.includes("200 pages")) throw e;
    fail("Could not read text from this PDF. Scanned (image-only) PDFs are not supported.");
  }
  const { items, skipped } = parseInterviewPdf(pages);
  if (!items.length) fail("No questions were detected in this PDF.");

  const fileName = file.name.slice(0, 200);
  const { data: source, error: sErr } = await db().from("question_sources").insert({
    file_name: fileName, kind: "pdf", page_count: pages.length, imported_by: adminId,
    notes: `Pages without questions: ${skipped.map((s) => `p${s.page}: ${s.reason}`).join("; ")}`,
  }).select("id").single();
  if (sErr) fail("Could not record the import.");

  const bank = await loadBankLite();
  let inserted = 0;
  let existing = 0;
  for (const it of items) {
    const sens = it.type === "question" ? detectSensitivity(it.sourceText) : { sensitive: false, reason: null };
    const mention = detectUniversityMention(it.sourceText);
    const sim = similarityInfo(it.questionText, bank);
    const notes = [
      detectCountryInconsistency(it.sourceText, country),
      ...detectPolicyConflicts(it.sourceText),
      mention ? `Mentions ${mention}: set applicable universities before activating.` : null,
      sim.note,
      it.type !== "question" ? "Intro step: configure through interview templates." : null,
    ].filter(Boolean);
    const { data, error } = await db().from("question_bank").insert({
      question_text: it.questionText, source_text: it.sourceText, source_id: source!.id, source_file: fileName, source_page: it.page,
      origin: "imported", question_type: it.type, category_id: it.category, country, mentions_university: mention,
      prep_seconds: it.prepSeconds, answer_seconds: it.answerSeconds, submission_mode: it.submissionMode,
      is_sensitive: sens.sensitive, sensitivity_reason: sens.reason, is_active: false, review_status: "pending_review",
      review_notes: notes.join("\n") || null, similarity_group: sim.group, duplicate_of: sim.duplicateOf, created_by: adminId,
    }).select("id, question_text, similarity_group").single();
    if (!error && data) { inserted++; bank.push(data); }
    else if (error?.code === "23505") existing++;
  }
  return `Imported ${inserted} item(s) from ${fileName} for review${existing ? `; ${existing} page(s) were already imported` : ""}. ${skipped.length} page(s) had no question.`;
}

// ---------------------------------------------------------------------------
// Settings, students, retention
// ---------------------------------------------------------------------------
export async function saveSettings(form: FormData, adminId: string) {
  const values: Record<string, unknown> = {
    ai_enabled: fbool(form, "ai_enabled"),
    ai_max_questions_per_session: Math.min(20, Math.max(0, fint(form, "ai_max_questions_per_session") ?? 6)),
    tts_rate: Math.min(1.3, Math.max(0.7, Number(fstr(form, "tts_rate")) || 0.95)),
    document_retention_days: Math.min(3650, Math.max(30, fint(form, "document_retention_days") ?? 365)),
    audio_retention_days: Math.min(3650, Math.max(7, fint(form, "audio_retention_days") ?? 365)),
  };
  for (const [key, value] of Object.entries(values)) {
    const { error } = await db().from("admin_settings").upsert({ key, value, updated_by: adminId, updated_at: new Date().toISOString() });
    if (error) fail("Could not save settings.");
  }
}

/** Deletes invitation documents (CVs) older than the retention period. */
export async function runRetention(): Promise<string> {
  const { data: s } = await db().from("admin_settings").select("value").eq("key", "document_retention_days").maybeSingle();
  const days = Number(s?.value ?? 365);
  const cutoff = new Date(Date.now() - days * 86_400_000).toISOString();
  const { data: old } = await db().from("invitation_documents").select("id, storage_path").lt("created_at", cutoff).limit(1000);
  if (old?.length) {
    await db().storage.from("student-documents").remove(old.map((o) => o.storage_path));
    await db().from("invitation_documents").delete().in("id", old.map((o) => o.id));
  }
  const { data: a } = await db().from("admin_settings").select("value").eq("key", "audio_retention_days").maybeSingle();
  const audioDays = Number(a?.value ?? 365);
  const audioCutoff = new Date(Date.now() - audioDays * 86_400_000).toISOString();
  const { data: oldAudio } = await db().from("interview_answer_recordings").select("id, storage_path").lt("created_at", audioCutoff).limit(1000);
  if (oldAudio?.length) {
    await db().storage.from("interview-audio").remove(oldAudio.map((o) => o.storage_path));
    await db().from("interview_answer_recordings").delete().in("id", oldAudio.map((o) => o.id)); // transcripts and analysis cascade
  }
  return `Retention run complete: ${old?.length ?? 0} document(s) older than ${days} days and ${oldAudio?.length ?? 0} answer recording(s) older than ${audioDays} days deleted, with their transcripts and analysis.`;
}

// ---------------------------------------------------------------------------
// Interview invitations (link-based access for students)
// ---------------------------------------------------------------------------
/** Public link for a token. The token sits after "#", so it is never sent to GitHub Pages or other sites. */
export function invitationLink(token: string) {
  return `${window.location.origin}${BASE_PATH}/i/#${token}`;
}

export async function createInvitation(form: FormData, resume: File | null): Promise<{ id: string; token: string; resumeMessage: string | null }> {
  const p = {
    student_name: fstr(form, "student_name"),
    student_ref: fstr(form, "student_ref"),
    university_id: fstr(form, "university_id"),
    course_id: fstr(form, "course_id"),
    template_id: fopt(form, "template_id"),
    question_count: fopt(form, "question_count"),
    ai_question_count: fopt(form, "personal_question_count"),
    bank_question_count: fopt(form, "bank_question_count"),
    personal_question_count: fopt(form, "personal_question_count"),
    course_question_count: fopt(form, "course_question_count"),
    prep_seconds: fopt(form, "prep_seconds"),
    answer_seconds: fopt(form, "answer_seconds"),
    submission_mode: fopt(form, "submission_mode"),
    allow_early_submit: form.has("allow_early_submit_set") ? fbool(form, "allow_early_submit") : null,
    previous_qualification: fopt(form, "previous_qualification"),
    expires_in_days: fopt(form, "expires_in_days") ?? "14",
    max_attempts: fopt(form, "max_attempts") ?? "", // empty = unlimited
  };
  if (!p.student_name) fail("Enter the student's name.");
  if (!p.student_ref) fail("Enter the student ID.");
  if (!p.university_id || !p.course_id) fail("Choose the university and course.");
  const { data, error } = await db().rpc("admin_create_invitation", { p });
  if (error) fail(error.code === "23503" ? "That course does not belong to the chosen university." : `Could not create the interview: ${error.message}`);
  const row = (data as Array<{ id: string; token: string }>)[0];
  const resumeMessage = resume ? await attachResume(row.id, resume) : null;
  return { ...row, resumeMessage };
}

/** Admin attaches a CV: stored privately, read in the browser, context extracted for the student to review. */
export async function attachResume(invitationId: string, file: File): Promise<string> {
  const { validateUpload } = await import("@/lib/documents/validate");
  const { extractTextInBrowser } = await import("@/lib/documents/extract");
  const { redactPersonalData } = await import("@/lib/ai/context");
  const { basicResumeExtract } = await import("@/lib/ai/resume-basic");
  const { callFunction } = await import("@/lib/functions");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const check = validateUpload("resume", file.name, bytes);
  if (!check.ok) fail(check.error);
  const path = `invitations/${invitationId}/resume-${crypto.randomUUID()}.${check.ok ? check.ext : "pdf"}`;
  const { error: upErr } = await db().storage.from("student-documents").upload(path, bytes, { contentType: check.ok ? check.mime : undefined });
  if (upErr) fail("CV upload failed.");
  const { data: old } = await db().from("invitation_documents").select("id, storage_path").eq("invitation_id", invitationId).eq("kind", "resume");
  if (old?.length) {
    await db().from("invitation_documents").delete().in("id", old.map((o) => o.id));
    await db().storage.from("student-documents").remove(old.map((o) => o.storage_path));
  }
  await db().from("invitation_documents").insert({
    invitation_id: invitationId, kind: "resume", storage_path: path, file_name: check.ok ? check.safeName : file.name,
    mime_type: check.ok ? check.mime : "application/pdf", size_bytes: bytes.length, uploaded_by: "admin",
  });
  const text = redactPersonalData(await extractTextInBrowser(file));
  if (text.replace(/\s/g, "").length < 40) return "CV stored. No text could be read (scanned file?), so the student will be asked to type their background.";
  const ai = await callFunction<{ available: boolean; context?: unknown }>("extract-resume", { text: text.slice(0, 20_000) });
  const context = ai.data?.available && ai.data.context ? ai.data.context : basicResumeExtract(text);
  await db().from("interview_invitations").update({ resume_context: context, resume_context_status: "draft", resume_extraction_mode: ai.data?.context ? "ai" : "basic" }).eq("id", invitationId);
  return ai.data?.context ? "CV stored and read with AI. The student can review it before starting." : "CV stored and read (basic section detection). The student can review it before starting.";
}

export async function getInvitationLink(id: string): Promise<string> {
  const { data, error } = await db().rpc("admin_invitation_token", { p_id: id });
  if (error || !data) fail("Could not load the link. Regenerate it to get a new one.");
  return invitationLink(data as string);
}

export async function revokeInvitation(id: string) {
  const { error } = await db().from("interview_invitations").update({ revoked_at: new Date().toISOString() }).eq("id", id);
  if (error) fail("Could not revoke the link.");
}

export async function regenerateInvitation(id: string): Promise<string> {
  const { data, error } = await db().rpc("admin_regenerate_invitation", { p_id: id });
  if (error || !data) fail("Could not regenerate the link.");
  return invitationLink(data as string);
}

/** Gives the student one more attempt (and reactivates an expired link for 7 days). Unlimited links only get the expiry extended. */
export async function allowRetry(id: string) {
  const { data: inv } = await db().from("interview_invitations").select("max_attempts, attempts_used, expires_at").eq("id", id).single();
  if (!inv) fail("Invitation not found.");
  const patch: Record<string, unknown> = inv!.max_attempts == null ? {} : { max_attempts: Math.min(100, Math.max(inv!.max_attempts, inv!.attempts_used + 1)) };
  if (new Date(inv!.expires_at).getTime() < Date.now() + 86_400_000) patch.expires_at = new Date(Date.now() + 7 * 86_400_000).toISOString();
  if (!Object.keys(patch).length) return;
  const { error } = await db().from("interview_invitations").update(patch).eq("id", id);
  if (error) fail("Could not allow a retry.");
}

/** Removes the attempt limit so the student can practise as often as they like on the same link. */
export async function allowUnlimited(id: string) {
  const { data: inv } = await db().from("interview_invitations").select("expires_at").eq("id", id).single();
  if (!inv) fail("Invitation not found.");
  const patch: Record<string, unknown> = { max_attempts: null };
  if (new Date(inv!.expires_at).getTime() < Date.now() + 86_400_000) patch.expires_at = new Date(Date.now() + 30 * 86_400_000).toISOString();
  const { error } = await db().from("interview_invitations").update(patch).eq("id", id);
  if (error) fail("Could not change the attempt limit.");
}

/**
 * Permanently deletes a student's interview: CV files, every recording file, then
 * (in the database) the record, all attempts, transcripts, analysis, personalised
 * questions and the stored link token. The link stops working immediately.
 */
export async function deleteInvitation(id: string) {
  const { data: docs } = await db().from("invitation_documents").select("storage_path").eq("invitation_id", id);
  if (docs?.length) {
    const { error } = await db().storage.from("student-documents").remove(docs.map((d) => d.storage_path));
    if (error) fail("Could not delete the CV file.");
  }
  const { data: sessions } = await db().from("interview_sessions").select("id").eq("invitation_id", id);
  if (sessions?.length) await deleteSessionAudio(sessions.map((x) => x.id));
  const { error } = await db().rpc("admin_delete_invitation", { p_id: id });
  if (error) fail("Could not delete the interview.");
}

/** Permanently deletes one attempt (its recordings, transcripts and analysis) and gives the attempt back. */
export async function deleteAttempt(sessionId: string) {
  await deleteSessionAudio([sessionId]);
  const { error } = await db().rpc("admin_delete_session", { p_id: sessionId });
  if (error) fail("Could not delete the attempt.");
}

/** Permanently deletes a student's CV file. Their reviewed background text stays unless edited. */
export async function deleteResume(invitationId: string) {
  const { data: docs } = await db().from("invitation_documents").select("id, storage_path").eq("invitation_id", invitationId).eq("kind", "resume");
  if (!docs?.length) return;
  const { error: sErr } = await db().storage.from("student-documents").remove(docs.map((d) => d.storage_path));
  if (sErr) fail("Could not delete the CV file.");
  const { error } = await db().from("invitation_documents").delete().in("id", docs.map((d) => d.id));
  if (error) fail("Could not delete the CV.");
}

export async function copyToClipboard(text: string) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    await copyDialog(text);
  }
}

// ---------------------------------------------------------------------------
// Personalisation (free cloud AI through the `ai` Edge Function; results saved here)
// ---------------------------------------------------------------------------
export async function downloadPrivateFile(path: string, name: string, mime: string): Promise<File> {
  const { data, error } = await db().storage.from("student-documents").download(path);
  if (error || !data) fail("Could not read the file from private storage.");
  return new File([data!], name, { type: mime });
}

export async function saveInvitationProfile(id: string, profile: unknown, previousQualification: string | null, mode: "ai" | "basic" | null) {
  const { error } = await db().from("interview_invitations").update({
    resume_context: profile, resume_context_status: "confirmed", previous_qualification: previousQualification,
    ...(mode ? { resume_extraction_mode: mode } : {}),
  }).eq("id", id);
  if (error) fail("Could not save the background.");
}

export interface PlannedQuestion { question: string; category: string; basedOn: string; kind: "personal" | "course" }

/**
 * Stores this interview's AI questions. They are tied to this invitation only
 * (never used for other students) and marked approved because the admin reviewed them.
 */
export async function saveInvitationQuestions(invitationId: string, universityId: string, courseId: string, country: string, questions: PlannedQuestion[], model: string, adminId: string) {
  const { error: delErr } = await db().from("question_bank").delete().eq("invitation_id", invitationId);
  if (delErr) fail("Could not replace the previous questions.");
  if (questions.length) {
    const { error } = await db().from("question_bank").insert(questions.map((q) => ({
      question_text: q.question.trim(), origin: "ai_generated", category_id: q.category, country,
      applicable_university_ids: [universityId], generated_for_course: courseId, invitation_id: invitationId,
      ai_kind: q.kind, ai_model: model, review_status: "approved", is_active: false,
      reviewed_by: adminId, reviewed_at: new Date().toISOString(), created_by: adminId,
      review_notes: q.basedOn ? `Based on: ${q.basedOn}` : null,
    })));
    if (error) fail(`Could not save the questions: ${error.message}`);
  }
  await db().from("interview_invitations").update({ personalised_at: questions.length ? new Date().toISOString() : null, personalised_model: questions.length ? model : null }).eq("id", invitationId);
}

/** Default split of a question total into PDF-bank / personalised / course questions (15 → 9/4/2). */
export function defaultMix(total: number) {
  const personal = Math.round((total * 4) / 15);
  const course = Math.round((total * 2) / 15);
  return { bank: Math.max(0, total - personal - course), personal, course };
}

/** Deletes answer recordings (files, transcripts, analysis) for the given sessions. */
export async function deleteSessionAudio(sessionIds: string[]): Promise<number> {
  const { data: recs } = await db().from("interview_answer_recordings").select("id, storage_path").in("session_id", sessionIds);
  if (!recs?.length) return 0;
  const { error: sErr } = await db().storage.from("interview-audio").remove(recs.map((r) => r.storage_path));
  if (sErr) fail("Could not delete the audio files.");
  const { error } = await db().from("interview_answer_recordings").delete().in("id", recs.map((r) => r.id));
  if (error) fail("Could not delete the recordings.");
  return recs.length;
}

/** Leading bytes of each accepted recording container (same rules as the invite function). */
function recordingSignatureOk(mime: string, b: Uint8Array) {
  const ascii = (o: number, n: number) => String.fromCharCode(...b.slice(o, o + n));
  if (b.length < 12) return false;
  switch (mime) {
    case "audio/webm": case "video/webm": return b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3;
    case "audio/ogg": return ascii(0, 4) === "OggS";
    case "audio/mp4": case "video/mp4": return ascii(4, 4) === "ftyp";
    case "audio/wav": return ascii(0, 4) === "RIFF" && ascii(8, 4) === "WAVE";
    case "audio/mpeg": return ascii(0, 3) === "ID3" || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0);
    case "audio/aac": return b[0] === 0xff && (b[1] & 0xf6) === 0xf0;
    default: return false;
  }
}

/**
 * A recording stays "pending" when the file reached storage but the student's page closed
 * before the final confirmation. Checks such files in storage and marks valid ones uploaded.
 * Returns how many were recovered. Files that are not in storage stay pending: they can only
 * come from the student's device, which sends them the next time the link is opened there.
 */
export async function reconcilePendingRecordings(recs: Array<{ id: string; storage_path: string; mime_type: string; upload_status: string; created_at: string }>): Promise<number> {
  const s = db();
  let fixed = 0;
  for (const r of recs) {
    if (r.upload_status === "uploaded" || Date.now() - new Date(r.created_at).getTime() < 60_000) continue;
    const folder = r.storage_path.split("/").slice(0, -1).join("/");
    const name = r.storage_path.split("/").pop()!;
    const { data: list } = await s.storage.from("interview-audio").list(folder, { search: name, limit: 5 });
    const obj = list?.find((o) => o.name === name);
    const size = Number((obj?.metadata as { size?: number } | undefined)?.size ?? 0);
    if (!obj || size <= 0) continue;
    const { data: signed } = await s.storage.from("interview-audio").createSignedUrl(r.storage_path, 60);
    if (!signed) continue;
    const head = await fetch(signed.signedUrl, { headers: { Range: "bytes=0-31" } }).then((x) => (x.ok ? x.arrayBuffer() : null)).catch(() => null);
    if (!head || !recordingSignatureOk(r.mime_type, new Uint8Array(head))) continue;
    const { error } = await s.from("interview_answer_recordings").update({ upload_status: "uploaded", uploaded_at: new Date().toISOString(), file_size: size }).eq("id", r.id);
    if (!error) fixed++;
  }
  return fixed;
}
