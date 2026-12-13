import type { User } from "../lib/api.ts";

export function HomePage({ user }: { user: User }) {
  return (
    <section className="stack">
      <div className="card">
        <h1>התוצאות שלי</h1>
        <p className="muted">
          מחובר/ת בתור <bdi dir="ltr">{user.email}</bdi>
          {user.isDemo && " · חשבון הדגמה"}
        </p>
      </div>
      <div className="card empty">
        <h2>עוד אין כאן תוצאות</h2>
        <p>
          בקרוב תוכלו להעלות כאן קובץ PDF של תוצאות בדיקות מאפליקציית כללית, ולראות כל מדד בגרף
          לאורך זמן.
        </p>
      </div>
    </section>
  );
}
