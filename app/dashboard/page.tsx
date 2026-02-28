"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabaseClient";
import AppShell from "@/app/components/AppShell";
import styles from "@/app/components/appShell.module.css";

type Course = {
  id: string;
  course_name: string;
  credit_hours: number | null;
};

type AcademicRecord = {
  id: string;
  course_id: string | null;
  grade: number | string; // sometimes comes as string from DB
  semester: string | null;
  created_at: string;
  courses?: { course_name: string; credit_hours: number | null } | null;
};

type Student = { id: string; full_name: string; email: string };

// ---------- Helpers ----------
function toNum(v: any): number | null {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function normalizeSemester(raw: string) {
  return raw.trim().replace(/\s+/g, "");
}

// must be like 2-2026 (1..3)-(1900..2100)
function validateSemester(raw: string) {
  const s = normalizeSemester(raw);
  const m = s.match(/^(\d{1,2})-(\d{4})$/);
  if (!m) return { ok: false, value: null as string | null, msg: "Semester must be in format N-YYYY (e.g. 2-2026)." };

  const semNo = Number(m[1]);
  const year = Number(m[2]);

  if (!Number.isFinite(semNo) || semNo < 1 || semNo > 3) {
    return { ok: false, value: null, msg: "Semester number must be 1, 2, or 3." };
  }
  if (!Number.isFinite(year) || year < 1900 || year > 2100) {
    return { ok: false, value: null, msg: "Year looks invalid. Use a 4-digit year (e.g. 2026)." };
  }

  return { ok: true, value: `${semNo}-${year}`, msg: "" };
}

// ✅ GPA out of 5.0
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
    const g = toNum(r.grade);
    if (g === null || g < 0 || g > 100) continue;

    const hrs = toNum(r.courses?.credit_hours ?? null);
    if (hrs === null || hrs <= 0) continue;

    totalHours += hrs;
    totalPoints += gradeToGpa5(g) * hrs;
  }

  if (totalHours === 0) return null;
  return +(totalPoints / totalHours).toFixed(2);
}

// ---------- Component ----------
export default function DashboardPage() {
  const router = useRouter();

  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState("");

  const [student, setStudent] = useState<Student | null>(null);
  const [courses, setCourses] = useState<Course[]>([]);
  const [records, setRecords] = useState<AcademicRecord[]>([]);

  // Add form
  const [courseId, setCourseId] = useState("");
  const [newCourseName, setNewCourseName] = useState("");
  const [newCourseCredits, setNewCourseCredits] = useState(""); // REQUIRED if creating course
  const [grade, setGrade] = useState("");
  const [semester, setSemester] = useState("");

  // Edit form
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editCourseId, setEditCourseId] = useState("");
  const [editCreditHours, setEditCreditHours] = useState(""); // edits courses.credit_hours
  const [editGrade, setEditGrade] = useState("");
  const [editSemester, setEditSemester] = useState("");

  const [msg, setMsg] = useState("");

  const gpa = useMemo(() => calcWeightedGpa5(records), [records]);

  const selectedCourse = useMemo(() => courses.find((c) => c.id === courseId) ?? null, [courses, courseId]);
  const selectedCourseHours = useMemo(() => (selectedCourse ? selectedCourse.credit_hours : null), [selectedCourse]);

  async function loadAll() {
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
      .select("id, full_name, email")
      .eq("email", user.email)
      .maybeSingle();

    if (studentErr) {
      setMsg("Error: couldn't load student from students table.");
      setLoading(false);
      return;
    }

    setStudent(studentRow ?? null);

    const { data: coursesData, error: coursesErr } = await supabase
      .from("courses")
      .select("id, course_name, credit_hours")
      .order("course_name", { ascending: true });

    if (coursesErr) {
      setMsg("Error: couldn't load courses.");
      setLoading(false);
      return;
    }
    setCourses(coursesData ?? []);

    if (studentRow?.id) {
      const { data: recData, error: recErr } = await supabase
        .from("academic_records")
        .select("id, course_id, grade, semester, created_at, courses(course_name, credit_hours)")
        .eq("student_id", studentRow.id)
        .order("created_at", { ascending: false });

      if (recErr) {
        setMsg("Error: couldn't load academic_records.");
        setLoading(false);
        return;
      }

      setRecords((recData as any) ?? []);
    } else {
      setRecords([]);
    }

    setLoading(false);
  }

  useEffect(() => {
    loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function onLogout() {
    await supabase.auth.signOut();
    router.replace("/");
  }

  async function ensureCourseIdByName(name: string, creditHours: number) {
    const clean = name.trim();
    if (!clean) return null;

    // 1) try find existing
    const { data: existing, error: findErr } = await supabase
      .from("courses")
      .select("id")
      .eq("course_name", clean)
      .maybeSingle();

    if (!findErr && existing?.id) {
      // if exists but missing hours -> set them
      await supabase.from("courses").update({ credit_hours: creditHours }).eq("id", existing.id);
      return existing.id;
    }

    // 2) create new
    const { data: inserted, error: insertErr } = await supabase
      .from("courses")
      .insert({
        course_name: clean,
        credit_hours: creditHours,
      })
      .select("id")
      .single();

    if (insertErr) {
      setMsg("Error: couldn't create new course (check rules/unique constraints).");
      return null;
    }
    return inserted?.id ?? null;
  }

  async function addRecord() {
    setMsg("");

    if (!student?.id) return setMsg("No Student ID found.");

    // grade required
    const g = toNum(grade);
    if (g === null || g < 0 || g > 100) return setMsg("Grade must be a number between 0 and 100.");

    // semester required + strict format
    const semCheck = validateSemester(semester);
    if (!semCheck.ok) return setMsg(semCheck.msg);
    const sem = semCheck.value; // normalized

    // choose existing or create new
    let finalCourseId = courseId || "";

    // If creating a new course => credit hours REQUIRED
    if (newCourseName.trim()) {
      const ch = toNum(newCourseCredits);
      if (ch === null || ch <= 0 || ch > 10) return setMsg("Credit hours are required for a new course (e.g. 3).");

      const createdId = await ensureCourseIdByName(newCourseName, ch);
      if (!createdId) return; // msg already set
      finalCourseId = createdId;
    }

    if (!finalCourseId) return setMsg("Select a course OR type a new course name.");

    // if using existing course, it must have credit hours
    const usedCourse = courses.find((c) => c.id === finalCourseId);
    if (!newCourseName.trim()) {
      if (!usedCourse) return setMsg("Selected course not found. Refresh page.");
      if (usedCourse.credit_hours === null || usedCourse.credit_hours <= 0) {
        return setMsg("This course has no credit hours. Set credit hours (edit the course) then try again.");
      }
    }

    const { error } = await supabase.from("academic_records").insert({
      student_id: student.id,
      course_id: finalCourseId,
      grade: g,
      semester: sem,
    });

    if (error) {
      setMsg("Error: couldn't add record.");
      return;
    }

    // reset
    setCourseId("");
    setNewCourseName("");
    setNewCourseCredits("");
    setGrade("");
    setSemester("");

    await loadAll();
  }

  function startEdit(r: AcademicRecord) {
    setEditingId(r.id);
    setEditCourseId(r.course_id ?? "");
    setEditGrade(String(r.grade ?? ""));
    setEditSemester(r.semester ?? "");
    setEditCreditHours(String(r.courses?.credit_hours ?? "")); // can be empty
    setMsg("");
  }

  function cancelEdit() {
    setEditingId(null);
    setEditCourseId("");
    setEditGrade("");
    setEditSemester("");
    setEditCreditHours("");
  }

  async function saveEdit(id: string) {
    setMsg("");

    if (!student?.id) return setMsg("No Student ID.");

    const g = toNum(editGrade);
    if (g === null || g < 0 || g > 100) return setMsg("Grade must be a number between 0 and 100.");

    const semCheck = validateSemester(editSemester);
    if (!semCheck.ok) return setMsg(semCheck.msg);
    const sem = semCheck.value;

    if (!editCourseId) return setMsg("Please select a course.");

    // credit hours required (since it affects GPA)
    const ch = toNum(editCreditHours);
    if (ch === null || ch <= 0 || ch > 10) return setMsg("Credit hours must be a valid number (e.g. 3).");

    // 1) update academic record
    const { error: recErr } = await supabase
      .from("academic_records")
      .update({
        course_id: editCourseId,
        grade: g,
        semester: sem,
      })
      .eq("id", id)
      .eq("student_id", student.id);

    if (recErr) {
      setMsg("Error: couldn't update record.");
      return;
    }

    // 2) update course credit hours (global for that course)
    const { error: courseErr } = await supabase.from("courses").update({ credit_hours: ch }).eq("id", editCourseId);

    if (courseErr) {
      setMsg("Record updated, but couldn't update course credit hours.");
      // still continue
    }

    cancelEdit();
    await loadAll();
  }

  async function deleteRecord(id: string) {
    setMsg("");

    if (!student?.id) return setMsg("No Student ID.");

    const ok = window.confirm("Delete this record?");
    if (!ok) return;

    const { error } = await supabase.from("academic_records").delete().eq("id", id).eq("student_id", student.id);

    if (error) {
      setMsg("Error: couldn't delete record.");
      return;
    }

    await loadAll();
  }

  if (loading) return <div style={{ padding: 24 }}>Loading...</div>;

  const btnSmall: React.CSSProperties = { padding: "6px 10px", borderRadius: 10, fontSize: 13 };
  const btnDelete: React.CSSProperties = {
    ...btnSmall,
    background: "rgba(220, 38, 38, 0.10)",
    border: "1px solid rgba(220, 38, 38, 0.35)",
    color: "rgb(185, 28, 28)",
  };

  return (
    <AppShell title="Dashboard" email={email} active="dashboard" onLogout={onLogout}>
      <div className={styles.cardGrid}>
        <div className={styles.card} style={{ gridColumn: "span 4" }}>
          <div className={styles.cardTitle}>Student</div>
          <div style={{ fontWeight: 800 }}>{student?.full_name ?? "Not Found"}</div>
          <div className={styles.muted}>{email}</div>
        </div>

        <div className={styles.card} style={{ gridColumn: "span 4" }}>
          <div className={styles.cardTitle}>Current GPA</div>
          <div className={styles.kpi}>{gpa ?? "—"}</div>
          <div className={styles.muted}>{gpa !== null ? "/ 5.0 weighted" : "Add records to calculate"}</div>
        </div>

        <div className={styles.card} style={{ gridColumn: "span 4" }}>
          <div className={styles.cardTitle}>Status</div>
          <div className={styles.good}>Connected ✅</div>
          <div className={styles.muted}>Supabase + RLS + Tables</div>
        </div>

        <div className={styles.card} style={{ gridColumn: "span 12" }}>
          <div className={styles.cardTitle}>Add Academic Record</div>

          <div className={styles.inputRow} style={{ alignItems: "stretch", flexWrap: "wrap" }}>
            <select className={styles.select} value={courseId} onChange={(e) => setCourseId(e.target.value)}>
              <option value="">-- Select course --</option>
              {courses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.course_name}
                </option>
              ))}
            </select>

            <input
              className={styles.input}
              placeholder="OR type new course name"
              value={newCourseName}
              onChange={(e) => setNewCourseName(e.target.value)}
              style={{ minWidth: 220 }}
            />

            <input
              className={styles.input}
              placeholder="Credit hours (REQUIRED for new course)"
              value={newCourseCredits}
              onChange={(e) => setNewCourseCredits(e.target.value)}
              style={{ width: 240 }}
            />

            <input
              className={styles.input}
              placeholder="Grade (0-100)"
              value={grade}
              onChange={(e) => setGrade(e.target.value)}
              style={{ width: 160 }}
            />

            <input
              className={styles.input}
              placeholder="Semester (REQUIRED) e.g. 2-2026"
              value={semester}
              onChange={(e) => setSemester(e.target.value)}
              style={{ minWidth: 260 }}
            />

            <button className={styles.button} onClick={addRecord}>
              Add
            </button>
          </div>

          {/* small helper line */}
          <div className={styles.muted} style={{ marginTop: 8 }}>
            Selected course hours: <b>{selectedCourseHours ?? "—"}</b> (must exist for GPA)
          </div>

          {msg ? (
            <div style={{ marginTop: 10 }} className={styles.bad}>
              {msg}
            </div>
          ) : null}
        </div>

        <div className={styles.card} style={{ gridColumn: "span 12" }}>
          <div className={styles.cardTitle}>Academic Records</div>

          {records.length === 0 ? (
            <div className={styles.muted}>No records found</div>
          ) : (
            <div style={{ display: "grid", gap: 10 }}>
              {records.map((r) => {
                const isEditing = editingId === r.id;
                const gradeNum = toNum(r.grade);
                const hours = r.courses?.credit_hours ?? null;

                return (
                  <div key={r.id} style={{ border: "1px solid #eee", borderRadius: 14, padding: 12 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
                      <div style={{ minWidth: 260 }}>
                        <div style={{ fontWeight: 900 }}>{r.courses?.course_name ?? "—"}</div>
                        <div className={styles.muted}>
                          Semester: <b>{r.semester ?? "—"}</b> • Credit hours: <b>{hours ?? "—"}</b>
                        </div>
                      </div>

                      <div style={{ textAlign: "right", minWidth: 160 }}>
                        <div style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                          <span className={styles.muted} style={{ fontSize: 13 }}>
                            Grade
                          </span>
                          <span style={{ fontWeight: 900, fontSize: 18 }}>{gradeNum ?? "—"}</span>
                        </div>
                        <div className={styles.muted} style={{ marginTop: 4 }}>
                          Created: {new Date(r.created_at).toLocaleString()}
                        </div>
                      </div>
                    </div>

                    {!isEditing ? (
                      <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
                        <button className={styles.button} onClick={() => startEdit(r)} style={btnSmall}>
                          Edit
                        </button>
                        <button onClick={() => deleteRecord(r.id)} style={btnDelete}>
                          Delete
                        </button>
                      </div>
                    ) : (
                      <div style={{ marginTop: 12, display: "grid", gap: 10 }}>
                        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                          <select
                            className={styles.select}
                            value={editCourseId}
                            onChange={(e) => {
                              const nextId = e.target.value;
                              setEditCourseId(nextId);
                              const c = courses.find((x) => x.id === nextId);
                              setEditCreditHours(String(c?.credit_hours ?? ""));
                            }}
                            style={{ minWidth: 260 }}
                          >
                            <option value="">-- Select course --</option>
                            {courses.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.course_name}
                              </option>
                            ))}
                          </select>

                          <input
                            className={styles.input}
                            value={editCreditHours}
                            onChange={(e) => setEditCreditHours(e.target.value)}
                            placeholder="Credit hours (required)"
                            style={{ width: 200 }}
                          />

                          <input
                            className={styles.input}
                            value={editGrade}
                            onChange={(e) => setEditGrade(e.target.value)}
                            placeholder="Grade (0-100)"
                            style={{ width: 160 }}
                          />

                          <input
                            className={styles.input}
                            value={editSemester}
                            onChange={(e) => setEditSemester(e.target.value)}
                            placeholder="Semester (required) e.g. 2-2026"
                            style={{ width: 260 }}
                          />
                        </div>

                        <div style={{ display: "flex", gap: 8 }}>
                          <button className={styles.button} onClick={() => saveEdit(r.id)} style={btnSmall}>
                            Save
                          </button>
                          <button className={styles.button} onClick={cancelEdit} style={btnSmall}>
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </AppShell>
  );
}