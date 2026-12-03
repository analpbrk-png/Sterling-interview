"use client";
import { AppShell } from "@/components/app-shell";
import { DashboardView } from "@/components/admin/dashboard-view";
import type { ProgressRow } from "@/lib/admin/progress";

/** DEVELOPMENT ONLY: the admin dashboard with sample data, for design work without signing in. Saves nothing. */
const names = ["Aisha Rahman", "Rahul Menon", "Fatima Noor", "Arjun Nair", "Sneha Pillai", "Mohammed Iqbal", "Divya Krishnan", "Joel Thomas"];
const statuses: ProgressRow["status"][] = ["in_progress", "completed", "not_started", "completed", "interrupted", "in_progress", "expired", "completed"];
const rows: ProgressRow[] = names.map((n, i) => ({
  id: `00000000-0000-0000-0000-00000000000${i}`, student_name: n, student_ref: `STU-${2400 + i}`,
  created_at: new Date(Date.now() - i * 86_400_000).toISOString(), expires_at: new Date(Date.now() + 10 * 86_400_000).toISOString(), revoked_at: null,
  max_attempts: null, attempts_used: i % 3, last_opened_at: null, resume_context_status: "confirmed",
  university_id: "u", university_name: i % 2 ? "University of Hertfordshire" : "Coventry University", course_id: "c",
  course_name: i % 2 ? "MSc Business Analytics" : "MSc Data Science", session_id: statuses[i] === "not_started" ? null : `s${i}`,
  session_status: statuses[i], started_at: null, completed_at: null, last_activity_at: new Date().toISOString(),
  total_questions: 15, completed_questions: statuses[i] === "completed" ? 15 : statuses[i] === "in_progress" ? 4 + i : statuses[i] === "interrupted" ? 6 : 0,
  current_position: 5, current_state: "answering", status: statuses[i],
}));

export default function AdminPreview() {
  if (process.env.NODE_ENV === "production") return null;
  return (
    <AppShell user={{ id: "preview", email: "adviser@example.com", role: "admin" }}>
      <DashboardView rows={rows} mode={{ label: "Cloud AI — Active", tone: "ok" }} flash={null} busy={false} run={async () => {}} />
    </AppShell>
  );
}
