"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabaseClient";
import AppShell from "@/app/components/AppShell";
import styles from "@/app/components/appShell.module.css";

type AcademicRecord = {
  id: string;
  grade: number | string | null;
  semester: string | null;
  created_at: string;
  courses?: { id?: string; course_name: string; credit_hours: number | null } | null;
};

// ---------- helpers ----------
function toNum(v: unknown) {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
}

function clamp(n: number, min: number, max: number) {
  return Math.max(min, Math.min(max, n));
}

function normalizeSemester(raw: string) {
  return raw.trim().replace(/\s+/g, "");
}

// must be like 2-2026 (1..3)-(1900..2100)
function parseSemester(raw: string): { ok: true; value: string; semNo: number; year: number } | { ok: false } {
  const s = normalizeSemester(raw);
  const m = s.match(/^(\d{1,2})-(\d{4})$/);
  if (!m) return { ok: false };

  const semNo = Number(m[1]);
  const year = Number(m[2]);

  if (!Number.isFinite(semNo) || semNo < 1 || semNo > 3) return { ok: false };
  if (!Number.isFinite(year) || year < 1900 || year > 2100) return { ok: false };

  return { ok: true, value: `${semNo}-${year}`, semNo, year };
}

// ✅ SAME as Dashboard (GPA out of 5.0)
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

type CleanRow = {
  id: string;
  grade100: number;
  semester: string; // normalized N-YYYY
  semNo: number;
  year: number;
  created_at: string;
  courseName: string;
  creditHours: number;
};

function cleanRecords(records: AcademicRecord[]) {
  const ok: CleanRow[] = [];
  let badGrade = 0;
  let badSemester = 0;
  let missingHours = 0;

  for (const r of records) {
    const g = toNum(r.grade);
    if (g === null || g < 0 || g > 100) {
      badGrade++;
      continue;
    }

    const semRaw = r.semester?.trim() ?? "";
    const semParsed = semRaw ? parseSemester(semRaw) : { ok: false as const };
    if (!semParsed.ok) {
      badSemester++;
      continue;
    }

    const hrs = toNum(r.courses?.credit_hours);
    if (hrs === null || hrs <= 0 || hrs > 10) {
      // no guessing — we exclude for correct GPA
      missingHours++;
      continue;
    }

    ok.push({
      id: r.id,
      grade100: g,
      semester: semParsed.value,
      semNo: semParsed.semNo,
      year: semParsed.year,
      created_at: r.created_at,
      courseName: r.courses?.course_name ?? "Unknown",
      creditHours: hrs,
    });
  }

  return { ok, counts: { badGrade, badSemester, missingHours } };
}

function calcWeightedGpa5(cleaned: CleanRow[]) {
  let totalPoints = 0;
  let totalHours = 0;

  for (const r of cleaned) {
    totalHours += r.creditHours;
    totalPoints += gradeToGpa5(r.grade100) * r.creditHours;
  }

  if (totalHours === 0) return null;
  return +(totalPoints / totalHours).toFixed(2);
}

function safeAvg100(cleaned: CleanRow[]) {
  if (cleaned.length === 0) return null;
  const avg = cleaned.reduce((a, b) => a + b.grade100, 0) / cleaned.length;
  return +avg.toFixed(2);
}

// ---------- page ----------
export default function AnalyticsPage() {
  const router = useRouter();

  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState("");
  const [records, setRecords] = useState<AcademicRecord[]>([]);
  const [msg, setMsg] = useState("");

  const [semesterFilter, setSemesterFilter] = useState<string>("ALL");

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
      .select("id")
      .eq("email", user.email)
      .maybeSingle();

    if (studentErr || !studentRow?.id) {
      setMsg("Student not found in students table.");
      setLoading(false);
      return;
    }

    const { data: recData, error: recErr } = await supabase
      .from("academic_records")
      .select("id, grade, semester, created_at, courses(id, course_name, credit_hours)")
      .eq("student_id", studentRow.id)
      .order("created_at", { ascending: true });

    if (recErr) {
      setMsg("Error loading academic_records.");
      setLoading(false);
      return;
    }

    setRecords((recData as any) ?? []);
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

  // ✅ Clean + enforce semester format + require credit hours
  const cleanedPack = useMemo(() => cleanRecords(records), [records]);
  const cleaned = cleanedPack.ok;
  const excludedCounts = cleanedPack.counts;

  // ✅ Build semester list from VALID normalized semesters only
  const semesters = useMemo(() => {
    const map = new Map<string, { year: number; semNo: number }>();
    for (const r of cleaned) map.set(r.semester, { year: r.year, semNo: r.semNo });

    const arr = Array.from(map.entries())
      .map(([semester, meta]) => ({ semester, ...meta }))
      .sort((a, b) => (a.year - b.year) || (a.semNo - b.semNo))
      .map((x) => x.semester);

    return arr;
  }, [cleaned]);

  const filtered = useMemo(() => {
    if (semesterFilter === "ALL") return cleaned;
    return cleaned.filter((r) => r.semester === semesterFilter);
  }, [cleaned, semesterFilter]);

  const currentGpa = useMemo(() => calcWeightedGpa5(filtered), [filtered]);
  const overallAvg = useMemo(() => safeAvg100(filtered), [filtered]);

  const riskLevel = useMemo(() => {
    if (currentGpa === null) return "No data";
    if (currentGpa >= 4.0) return "Low";
    if (currentGpa >= 2.5) return "Medium";
    return "High";
  }, [currentGpa]);

  // Average by course (from filtered clean)
  const courseAverages = useMemo(() => {
    const map = new Map<string, number[]>();
    for (const r of filtered) {
      if (!map.has(r.courseName)) map.set(r.courseName, []);
      map.get(r.courseName)!.push(r.grade100);
    }

    const rows = Array.from(map.entries()).map(([course, grades]) => {
      const avg = grades.reduce((a, b) => a + b, 0) / grades.length;
      return { course, avg: +avg.toFixed(2), count: grades.length };
    });

    rows.sort((a, b) => b.avg - a.avg);
    return rows;
  }, [filtered]);

  // Bar chart for Top 8
  const barChart = useMemo(() => {
    const W = 900;
    const H = 260;
    const padL = 40;
    const padB = 50;
    const padT = 20;
    const padR = 16;

    const items = courseAverages.slice(0, 8);
    if (items.length === 0) return { W, H, bars: [] as any[], labels: [] as any[] };

    const maxY = 100;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    const barW = plotW / items.length;
    const bars = items.map((it, i) => {
      const x = padL + i * barW + barW * 0.15;
      const w = barW * 0.7;
      const h = (it.avg / maxY) * plotH;
      const y = padT + (plotH - h);
      return { x, y, w, h, value: it.avg, label: it.course };
    });

    const labels = items.map((it, i) => {
      const x = padL + i * barW + barW * 0.5;
      return { x, label: it.course };
    });

    return { W, H, bars, labels };
  }, [courseAverages]);

  // ✅ GPA by semester (VALID only) on 5.0
  const gpaBySemester = useMemo(() => {
    const map = new Map<string, CleanRow[]>();
    for (const r of cleaned) {
      if (!map.has(r.semester)) map.set(r.semester, []);
      map.get(r.semester)!.push(r);
    }

    const rows = Array.from(map.entries())
      .map(([semester, rows]) => {
        const p = parseSemester(semester);
        const meta = p.ok ? { year: p.year, semNo: p.semNo } : { year: 9999, semNo: 99 };
        return { semester, gpa: calcWeightedGpa5(rows) ?? 0, ...meta };
      })
      .sort((a, b) => (a.year - b.year) || (a.semNo - b.semNo));

    return rows.map(({ year, semNo, ...rest }) => rest);
  }, [cleaned]);

  // Latest (from cleaned only)
  const latest = useMemo(() => {
    return cleaned
      .slice()
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
      .slice(0, 6);
  }, [cleaned]);

  if (loading) return <div style={{ padding: 24 }}>Loading...</div>;

  return (
    <AppShell title="Analytics" email={email} active="analytics" onLogout={onLogout}>
      <div className={styles.cardGrid}>
        <div className={styles.card} style={{ gridColumn: "span 4" }}>
          <div className={styles.cardTitle}>Filter</div>

          <div className={styles.muted} style={{ marginBottom: 8 }}>
            Semester
          </div>

          <select
            className={styles.select}
            value={semesterFilter}
            onChange={(e) => setSemesterFilter(e.target.value)}
            style={{ width: "100%" }}
          >
            <option value="ALL">All</option>
            {semesters.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>

          <div className={styles.muted} style={{ marginTop: 10 }}>
            Showing: <b>{semesterFilter === "ALL" ? "All Semesters" : semesterFilter}</b>
          </div>

          {/* ✅ show excluded info */}
          {(excludedCounts.badGrade + excludedCounts.badSemester + excludedCounts.missingHours) > 0 ? (
            <div className={styles.muted} style={{ marginTop: 10 }}>
              Excluded records:
              <div style={{ marginTop: 6 }}>
                • Invalid grade: <b>{excludedCounts.badGrade}</b>
                <br />
                • Invalid semester: <b>{excludedCounts.badSemester}</b>
                <br />
                • Missing credit hours: <b>{excludedCounts.missingHours}</b>
              </div>
            </div>
          ) : null}

          {msg ? <div style={{ marginTop: 10 }} className={styles.bad}>{msg}</div> : null}
        </div>

        <div className={styles.card} style={{ gridColumn: "span 4" }}>
          <div className={styles.cardTitle}>Current GPA</div>
          <div className={styles.kpi}>{currentGpa ?? "—"}</div>
          <div className={styles.muted}>
            {currentGpa !== null ? "Weighted / 5.0" : "Add records to calculate"}
          </div>
        </div>

        <div className={styles.card} style={{ gridColumn: "span 4" }}>
          <div className={styles.cardTitle}>Performance</div>
          <div style={{ fontSize: 28, fontWeight: 900 }}>{overallAvg ?? "—"}</div>
          <div className={styles.muted}>Average grade (0-100)</div>
          <div className={styles.muted} style={{ marginTop: 8 }}>
            Records: <b>{filtered.length}</b>
          </div>
        </div>

        <div className={styles.card} style={{ gridColumn: "span 6" }}>
          <div className={styles.cardTitle}>Risk Level</div>
          <div style={{ fontSize: 42, fontWeight: 900 }}>{riskLevel}</div>
          <div className={styles.muted}>Based on GPA (5.0 scale)</div>
        </div>

        <div className={styles.card} style={{ gridColumn: "span 6" }}>
          <div className={styles.cardTitle}>Total Records</div>
          <div style={{ fontSize: 42, fontWeight: 900 }}>{cleaned.length}</div>
          <div className={styles.muted}>Valid records used in calculations</div>
        </div>

        <div className={styles.card} style={{ gridColumn: "span 12" }}>
          <div className={styles.cardTitle}>GPA by Semester</div>

          {gpaBySemester.length === 0 ? (
            <div className={styles.muted}>No valid semester data yet (use N-YYYY like 2-2026).</div>
          ) : (
            <div style={{ display: "grid", gap: 10 }}>
              {gpaBySemester.map((r) => {
                const pct = clamp((r.gpa / 5) * 100, 0, 100);
                return (
                  <div key={r.semester}>
                    <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
                      <b>{r.semester}</b>
                      <span>{r.gpa.toFixed(2)}</span>
                    </div>
                    <div style={{ height: 10, background: "#eee", borderRadius: 999, overflow: "hidden" }}>
                      <div style={{ height: 10, width: `${pct}%`, background: "#111" }} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className={styles.card} style={{ gridColumn: "span 12" }}>
          <div className={styles.cardTitle}>Course Averages (Top 8)</div>

          {courseAverages.length === 0 ? (
            <div className={styles.muted}>No data yet.</div>
          ) : (
            <svg width={barChart.W} height={barChart.H} style={{ maxWidth: "100%" }}>
              <line x1={40} y1={barChart.H - 50} x2={barChart.W - 16} y2={barChart.H - 50} stroke="black" />
              <line x1={40} y1={20} x2={40} y2={barChart.H - 50} stroke="black" />

              {[0, 20, 40, 60, 80, 100].map((v) => {
                const y = 20 + ((barChart.H - 70) * (100 - v)) / 100;
                return (
                  <g key={v}>
                    <line x1={36} y1={y} x2={44} y2={y} stroke="black" />
                    <text x={10} y={y + 4} fontSize="12">
                      {v}
                    </text>
                  </g>
                );
              })}

              {barChart.bars.map((b: any, i: number) => (
                <g key={i}>
                  <rect x={b.x} y={b.y} width={b.w} height={b.h} fill="black" opacity={0.85} rx={6} />
                  <text x={b.x + b.w / 2 - 12} y={b.y - 6} fontSize="12">
                    {b.value.toFixed(0)}
                  </text>
                </g>
              ))}

              {barChart.labels.map((l: any, i: number) => (
                <text key={i} x={l.x - 28} y={barChart.H - 18} fontSize="12">
                  {l.label.length > 10 ? l.label.slice(0, 10) + "…" : l.label}
                </text>
              ))}
            </svg>
          )}

          <div className={styles.muted} style={{ marginTop: 10 }}>
            Showing Top 8 only (can be changed).
          </div>
        </div>

        <div className={styles.card} style={{ gridColumn: "span 12" }}>
          <div className={styles.cardTitle}>Latest Records</div>

          {latest.length === 0 ? (
            <div className={styles.muted}>No records found.</div>
          ) : (
            <div style={{ display: "grid", gap: 10 }}>
              {latest.map((r) => (
                <div key={r.id} className={styles.card} style={{ padding: 14 }}>
                  <div style={{ fontWeight: 900 }}>
                    {r.courseName} — Grade: <b>{r.grade100}</b> — Hours: <b>{r.creditHours}</b>
                  </div>
                  <div className={styles.muted} style={{ marginTop: 6 }}>
                    Semester: {r.semester} • Created: {new Date(r.created_at).toLocaleString()}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </AppShell>
  );
}