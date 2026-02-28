"use client";

import Link from "next/link";
import styles from "./appShell.module.css";

type NavKey = "dashboard" | "analytics" | "recommendations";

export default function AppShell({
  title,
  email,
  active,
  onLogout,
  children,
}: {
  title: string;
  email: string;
  active: NavKey;
  onLogout: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className={styles.root}>
      <aside className={styles.sidebar}>
        <div className={styles.brand}>
          <div className={styles.brandTitle}>Student Success</div>
          <div className={styles.brandSub}>Career Recommender</div>
        </div>

        <nav className={styles.nav}>
          <Link
            href="/dashboard"
            className={`${styles.navItem} ${active === "dashboard" ? styles.navActive : ""}`}
          >
            Dashboard
          </Link>

          <Link
            href="/analytics"
            className={`${styles.navItem} ${active === "analytics" ? styles.navActive : ""}`}
          >
            Analytics
          </Link>

          <Link
            href="/recommendations"
            className={`${styles.navItem} ${active === "recommendations" ? styles.navActive : ""}`}
          >
            Recommendations
          </Link>
        </nav>

        <div className={styles.sidebarFooter}>
          <div className={styles.userBox}>
            <div className={styles.userLabel}>Signed in as</div>
            <div className={styles.userEmail}>{email}</div>
          </div>

          <button className={styles.logoutBtn} onClick={onLogout}>
            Logout
          </button>
        </div>
      </aside>

      <main className={styles.main}>
        <header className={styles.topbar}>
          <div className={styles.pageTitle}>{title}</div>
          <div className={styles.topbarHint}>GP2 UI • Clean Layout</div>
        </header>

        <div className={styles.content}>{children}</div>
      </main>
    </div>
  );
}