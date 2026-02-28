"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabaseClient";
import AppShell from "@/app/components/AppShell";
import styles from "@/app/components/appShell.module.css";

type AcademicRecord = {
  id: string;
  grade: number;
  semester: string | null;
  created_at: string;
  courses?: { course_name: string; credit_hours: number | null } | null;
};

type CareerPath = {
  id: string;
  career_name: string;
  description: string | null;
  min_gpa: number | null;
};

type DbRecommendation = {
  id: string;
  recommendation_score: number | null;
  career_paths:
    | {
        career_name: string;
        description: string | null;
        min_gpa: number | null;
      }
    | null;
};

//
// ✅ GPA SCALE = 5.0
//
function gradeToGpa5(grade: number) {
  if (grade >= 95) return 5.0;
  if (grade >= 90) return 4.75;
  if (grade >= 85) return 4.5;
  if (grade >= 80) return 4.0;
  if (grade >= 75) return 3.5;
  if (grade >= 70) return 3.0;
  if (grade >= 65) return 2.5;
  if (grade >= 60) return 2.0;
  return 0.0;
}

function calcWeightedGpa5(records: AcademicRecord[]) {
  let totalPoints = 0;
  let totalHours = 0;

  for (const r of records) {
    const hrs = r.courses?.credit_hours ?? 3;
    totalHours += hrs;
    totalPoints += gradeToGpa5(r.grade) * hrs;
  }

  if (totalHours === 0) return null;
  return +(totalPoints / totalHours).toFixed(2);
}

function avg(nums: Array<number | string | null | undefined>) {
    const clean = nums
      .map((x) => (typeof x === "number" ? x : typeof x === "string" ? Number(x) : NaN))
      .filter((n) => Number.isFinite(n) && n >= 0 && n <= 100) as number[];
  
    if (clean.length === 0) return null;
    return +(clean.reduce((a, b) => a + b, 0) / clean.length).toFixed(2);
  }

// simple mapping: weak courses -> which careers benefit
function courseToCareerHints(courseName: string) {
  const c = courseName.toLowerCase();
  const hints: string[] = [];

  if (c.includes("programming")) hints.push("Software Engineer", "Web Developer");
  if (c.includes("web")) hints.push("Web Developer", "Software Engineer");
  if (c.includes("database")) hints.push("Database Administrator", "Data Analyst");
  if (c.includes("data")) hints.push("Data Analyst", "AI / ML Engineer");
  if (c.includes("ai")) hints.push("AI / ML Engineer", "Data Analyst");
  if (c.includes("network")) hints.push("Network Engineer");
  if (c.includes("software engineering")) hints.push("Software Engineer", "Web Developer");
  if (c.includes("data structures")) hints.push("Software Engineer", "AI / ML Engineer");

  return hints;
}

export default function RecommendationsPage() {
  const router = useRouter();

  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState("");
  const [studentName, setStudentName] = useState<string>("");

  const [records, setRecords] = useState<AcademicRecord[]>([]);
  const [careers, setCareers] = useState<CareerPath[]>([]);
  const [dbRecs, setDbRecs] = useState<DbRecommendation[]>([]);
  const [msg, setMsg] = useState("");

  async function load() {
    setLoading(true);
    setMsg("");

    const { data: userRes } = await supabase.auth.getUser();
    const user = userRes.user;

    if (!user?.email) {
      router.replace("/");
      return;
    }
    setEmail(user.email);

    const { data: studentRow, error: studentErr } = await supabase
      .from("students")
      .select("id, full_name")
      .eq("email", user.email)
      .maybeSingle();

    if (studentErr || !studentRow?.id) {
      setMsg("ما لقينا الطالب في جدول students (تأكد إنه ينضاف تلقائي).");
      setLoading(false);
      return;
    }

    setStudentName(studentRow.full_name || "");

    const { data: recData, error: recErr } = await supabase
      .from("academic_records")
      .select("id, grade, semester, created_at, courses(course_name, credit_hours)")
      .eq("student_id", studentRow.id)
      .order("created_at", { ascending: false });

    if (recErr) {
      setMsg("خطأ في جلب academic_records");
      setLoading(false);
      return;
    }

    const { data: careerData, error: careerErr } = await supabase
      .from("career_paths")
      .select("id, career_name, description, min_gpa")
      .order("min_gpa", { ascending: false });

    if (careerErr) {
      setMsg("خطأ في جلب career_paths");
      setLoading(false);
      return;
    }

    //
    // ✅ جلب recommendations (DB table)
    // - محاولة 1: مع student_id
    // - محاولة 2: بدون فلتر
    //
    let dbData: DbRecommendation[] = [];

    const baseSelect = `
      id,
      recommendation_score,
      career_paths (
        career_name,
        description,
        min_gpa
      )
    `;

    // attempt 1
    const { data: d1, error: e1 } = await supabase
      .from("recommendations")
      .select(baseSelect)
      .eq("student_id", studentRow.id)
      .order("recommendation_score", { ascending: false });

    if (!e1 && d1) {
      dbData = d1 as unknown as DbRecommendation[];
    } else {
      // attempt 2 (fallback)
      const { data: d2, error: e2 } = await supabase
        .from("recommendations")
        .select(baseSelect)
        .order("recommendation_score", { ascending: false });

      if (!e2 && d2) dbData = d2 as unknown as DbRecommendation[];
    }

    setRecords((recData as any) ?? []);
    setCareers((careerData as any) ?? []);
    setDbRecs(dbData ?? []);
    setLoading(false);
  }

  async function onLogout() {
    await supabase.auth.signOut();
    router.replace("/");
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const gpa = useMemo(() => calcWeightedGpa5(records), [records]);
  const overallAvg = useMemo(() => avg(records.map((r) => r.grade)), [records]);

  const weakestCourses = useMemo(() => {
    const map = new Map<string, number[]>();
    for (const r of records) {
      const name = r.courses?.course_name ?? "Unknown";
      if (!map.has(name)) map.set(name, []);
      map.get(name)!.push(r.grade);
    }
    const rows = Array.from(map.entries()).map(([course, grades]) => ({
      course,
      avg: avg(grades) ?? 0,
      count: grades.length,
    }));
    rows.sort((a, b) => a.avg - b.avg);
    return rows.slice(0, 3);
  }, [records]);

  const recommendations = useMemo(() => {
    if (careers.length === 0) return [];

    const hintScore = new Map<string, number>();
    for (const w of weakestCourses) {
      const hints = courseToCareerHints(w.course);
      for (const h of hints) hintScore.set(h, (hintScore.get(h) ?? 0) + 1);
    }

    const scored = careers.map((c) => {
      const min = c.min_gpa ?? 0; // ⚠️ لازم يكون على نفس سلم الـ GPA (إذا جدولك min_gpa على 4 عدليه بالـ DB)
      const g = gpa ?? 0;

      let score = 0;
      if (gpa !== null) {
        score += g >= min ? 2 : 0;
        score += Math.max(0, 1 - Math.max(0, min - g));
      }
      score += (hintScore.get(c.career_name) ?? 0) * 1.5;
      score += Math.min(1, records.length / 10);

      const reasons: string[] = [];
      if (gpa !== null) reasons.push(`GPA: ${g.toFixed(2)} (Minimum for this path: ${min})`);
      if ((hintScore.get(c.career_name) ?? 0) > 0)
        reasons.push("Matches improvement areas from your weakest courses");
      if (reasons.length === 0) reasons.push("Based on available data");

      return { ...c, score, reasons };
    });

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, 3);
  }, [careers, gpa, records.length, weakestCourses]);

  const actionPlan = useMemo(() => {
    const plan: { title: string; items: string[] }[] = [];

    if (weakestCourses.length > 0) {
      plan.push({
        title: "Focus areas (based on lowest course averages)",
        items: weakestCourses.map((w) => `${w.course} — Avg: ${w.avg.toFixed(1)}`),
      });
    }

    plan.push({
      title: "Next 7 days",
      items: [
        "Add 3–5 academic records (with semester) so analytics becomes stronger",
        "Pick ONE weak course and solve 10 practice questions",
        "Write a 1-page study plan (what, when, how you measure progress)",
      ],
    });

    plan.push({
      title: "Next 30 days",
      items: [
        "Improve weakest course avg by +5 points",
        "Build a small project related to the top recommendation",
        "Track GPA trend by semester (Analytics page)",
      ],
    });

    return plan;
  }, [weakestCourses]);

  if (loading) return <div style={{ padding: 24 }}>Loading...</div>;

  return (
    <AppShell title="Recommendations" email={email} active="recommendations" onLogout={onLogout}>
      <div className={styles.cardGrid}>
        <div className={styles.card} style={{ gridColumn: "span 12" }}>
          <div className={styles.cardTitle}>Student Summary</div>
          <div className={styles.muted}>
            Email: <b>{email}</b>
          </div>
          {studentName ? (
            <div className={styles.muted}>
              Name: <b>{studentName}</b>
            </div>
          ) : null}

          <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 12, marginTop: 12 }}>
            <div className={styles.card}>
              <div className={styles.muted}>GPA</div>
              <div className={styles.kpi}>{gpa ?? "—"}</div>
              <div className={styles.muted}>Weighted / 5.0</div>
            </div>
            <div className={styles.card}>
              <div className={styles.muted}>Average grade</div>
              <div className={styles.kpi}>{overallAvg ?? "—"}</div>
            </div>
            <div className={styles.card}>
              <div className={styles.muted}>Records</div>
              <div className={styles.kpi}>{records.length}</div>
            </div>
          </div>

          {msg ? (
            <div style={{ marginTop: 10 }} className={styles.bad}>
              {msg}
            </div>
          ) : null}
        </div>

        {/* ✅ DB recommendations section */}
        <div className={styles.card} style={{ gridColumn: "span 12" }}>
          <div className={styles.cardTitle}>Recommendations (from DB table)</div>

          {dbRecs.length === 0 ? (
            <div className={styles.muted}>
              ما فيه بيانات في جدول <b>recommendations</b> (أو RLS يخفيها). عادي—بنستخدم التوصيات الذكية تحت.
            </div>
          ) : (
            <div style={{ display: "grid", gap: 12 }}>
              {dbRecs.slice(0, 6).map((r) => (
                <div key={r.id} className={styles.card} style={{ padding: 14 }}>
                  <div style={{ fontWeight: 900, fontSize: 16 }}>
                    {r.career_paths?.career_name ?? "—"}
                  </div>
                  <div className={styles.muted} style={{ marginTop: 6 }}>
                    {r.career_paths?.description ?? "—"}
                  </div>

                  <div style={{ display: "flex", gap: 16, marginTop: 10 }} className={styles.muted}>
                    <span>
                      <b>Min GPA:</b> {r.career_paths?.min_gpa ?? "—"}
                    </span>
                    <span>
                      <b>Score:</b> {r.recommendation_score?.toFixed(2) ?? "—"}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* ✅ Smart recommendations */}
        <div className={styles.card} style={{ gridColumn: "span 12" }}>
          <div className={styles.cardTitle}>Top 3 Career Recommendations</div>

          {recommendations.length === 0 ? (
            <div className={styles.muted}>ما فيه توصيات الآن. تأكد إن جدول career_paths مليان.</div>
          ) : (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 12 }}>
              {recommendations.map((r) => (
                <div key={r.id} className={styles.card}>
                  <div style={{ fontWeight: 900, fontSize: 18 }}>{r.career_name}</div>
                  <div className={styles.muted} style={{ marginTop: 6 }}>
                    {r.description || "—"}
                  </div>

                  <div style={{ marginTop: 10, fontWeight: 800 }}>Why this fits</div>
                  <ul style={{ marginTop: 6, paddingLeft: 18 }}>
                    {r.reasons.map((x: string, i: number) => (
                      <li key={i} className={styles.muted}>
                        {x}
                      </li>
                    ))}
                  </ul>

                  <div style={{ marginTop: 10 }} className={styles.muted}>
                    Minimum GPA: <b>{r.min_gpa ?? "—"}</b>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className={styles.card} style={{ gridColumn: "span 6" }}>
          <div className={styles.cardTitle}>Weakest Courses</div>
          {weakestCourses.length === 0 ? (
            <div className={styles.muted}>Add academic records first.</div>
          ) : (
            <ul style={{ paddingLeft: 18, marginTop: 8 }}>
              {weakestCourses.map((w, i) => (
                <li key={i} className={styles.muted}>
                  <b>{w.course}</b> — Avg: <b>{w.avg.toFixed(1)}</b> (records: {w.count})
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className={styles.card} style={{ gridColumn: "span 6" }}>
          <div className={styles.cardTitle}>Action Plan</div>
          {actionPlan.map((p, i) => (
            <div key={i} style={{ marginTop: i === 0 ? 0 : 12 }}>
              <div style={{ fontWeight: 900 }}>{p.title}</div>
              <ul style={{ paddingLeft: 18, marginTop: 6 }}>
                {p.items.map((it, idx) => (
                  <li key={idx} className={styles.muted}>
                    {it}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </div>
    </AppShell>
  );
}