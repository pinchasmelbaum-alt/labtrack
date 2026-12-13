import { type FormEvent, useState } from "react";
import { auth, type User } from "../lib/api.ts";
import { Link } from "../lib/router.tsx";
import { errorMessage } from "../lib/text.ts";

interface Props {
  onDone: (user: User) => void;
  onSignOut: () => void;
}

export function ConsentPage({ onDone, onSignOut }: Props) {
  const [adult, setAdult] = useState(false);
  const [accept, setAccept] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!adult || !accept) {
      setError(errorMessage("consent_required"));
      return;
    }
    setBusy(true);
    setError("");
    try {
      const { user } = await auth.consent();
      onDone(user);
    } catch {
      setError(errorMessage("unknown"));
      setBusy(false);
    }
  };

  const signOut = async () => {
    await auth.logout().catch(() => {});
    onSignOut();
  };

  return (
    <section className="card narrow">
      <h1>לפני שמתחילים</h1>
      <ul className="points">
        <li>LabTrack מציג ומסביר את התוצאות שלך. הוא לא רופא, לא נותן אבחנה ולא ממליץ על טיפול.</li>
        <li>מעלים רק בדיקות שלך. קובץ ה-PDF עצמו לא נשמר אצלנו, רק הערכים שחולצו ממנו.</li>
        <li>אפשר למחוק את החשבון וכל הנתונים בכל רגע, מעמוד ״החשבון שלי״.</li>
      </ul>
      <form onSubmit={(e) => void submit(e)} noValidate>
        <label className="check">
          <input type="checkbox" checked={adult} onChange={(e) => setAdult(e.target.checked)} />
          <span>אני בן או בת 18 ומעלה</span>
        </label>
        <label className="check">
          <input type="checkbox" checked={accept} onChange={(e) => setAccept(e.target.checked)} />
          <span>
            קראתי ואני מסכים/ה ל<Link to="/terms">תנאי השימוש</Link> ול
            <Link to="/privacy">מדיניות הפרטיות</Link>
          </span>
        </label>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="primary" disabled={busy}>
          {busy ? "שומר…" : "המשך"}
        </button>
      </form>
      <button type="button" className="link" onClick={() => void signOut()}>
        יציאה
      </button>
    </section>
  );
}
