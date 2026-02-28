'use client';

import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabaseClient';

export default function Page() {
  const [user, setUser] = useState<any>(null);
  const [records, setRecords] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [msg, setMsg] = useState<string>('');

  const loadUserAndData = async () => {
    setLoading(true);

    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (user) {
      await supabase.from('students').upsert({
        id: user.id,
        email: user.email,
        full_name: user.email?.split('@')[0],
      });
    }
    setUser(user);

    if (user) {
      const { data, error } = await supabase
        .from('academic_records')
        .select('*');

      if (error) setMsg(error.message);
      setRecords(data || []);
    } else {
      setRecords([]);
    }

    setLoading(false);
  };

  useEffect(() => {
    loadUserAndData();

    const { data: sub } = supabase.auth.onAuthStateChange(() => {
      loadUserAndData();
    });

    return () => {
      sub.subscription.unsubscribe();
    };
  }, []);

  const signUp = async () => {
    setMsg('');
    const { error } = await supabase.auth.signUp({ email, password });
    if (error) return setMsg(error.message);
    setMsg('Account created ✅ (Check email if confirmation is ON)');
  };

  const login = async () => {
    setMsg('');
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) return setMsg(error.message);
    setMsg('Logged in ✅');
  };

  const logout = async () => {
    await supabase.auth.signOut();
    setMsg('Logged out ✅');
  };

  if (loading) return <p style={{ padding: 20 }}>Loading...</p>;

  // ====== LOGIN UI ======
  if (!user) {
    return (
      <div style={{ padding: 20 }}>
        <h1>Student Success System</h1>

        <input
          placeholder="Email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          style={{ display: 'block', marginBottom: 10, padding: 8, width: 280 }}
        />
        <input
          placeholder="Password"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          style={{ display: 'block', marginBottom: 10, padding: 8, width: 280 }}
        />

        <button onClick={signUp} style={{ marginRight: 10 }}>Sign Up</button>
        <button onClick={login}>Login</button>

        {msg && <p style={{ marginTop: 12 }}>{msg}</p>}
      </div>
    );
  }

  // ====== DASHBOARD UI ======
  return (
    <div style={{ padding: 20 }}>
      <h1>Student Dashboard</h1>
      <p><strong>Email:</strong> {user.email}</p>
      <button onClick={logout} style={{ marginBottom: 20 }}>Logout</button>

      <h2>Academic Records</h2>
      {records.length === 0 && <p>No records found</p>}

      <ul>
        {records.map((r) => (
          <li key={r.id}>
            Course: {r.course_id} | Grade: {r.grade} | Semester: {r.semester ?? '-'}
          </li>
        ))}
      </ul>

      {msg && <p style={{ marginTop: 12 }}>{msg}</p>}
    </div>
  );
}