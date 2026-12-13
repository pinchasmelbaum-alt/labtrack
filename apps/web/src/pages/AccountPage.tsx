import { useState } from "react";
import { ApiError, auth, type User } from "../lib/api.ts";
import { errorMessage } from "../lib/text.ts";

const CONFIRM_WORD = "מחיקה";

interface Props {
  user: User;
  onSignedOut: () => void;
}

export function AccountPage({ user, onSignedOut }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmText, setConfirmText] = useState("");

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await action();
      onSignedOut();
    } catch (err) {
      setError(errorMessage(err instanceof ApiError ? err.code : "unknown"));
      setBusy(false);
    }
  }

  return (
    <section className="stack">
      <div className="card">
        <h1>החשבון שלי</h1>
        <p>
          כתובת המייל: <bdi dir="ltr">{user.email}</bdi>
        </p>
        <div className="row">
          <button type="button" className="secondary" disabled={busy} onClick={() => void run(auth.logout)}>
            יציאה
          </button>
          <button type="button" className="secondary" disabled={busy} onClick={() => void run(auth.logoutAll)}>
            יציאה מכל המכשירים
          </button>
        </div>
      </div>

      <div className="card danger-zone">
        <h2>מחיקת החשבון</h2>
        {user.isDemo ? (
          <p className="muted">את חשבון ההדגמה המשותף אי אפשר למחוק.</p>
        ) : (
          <>
            <p>
              המחיקה מוחקת את החשבון ואת כל התוצאות שלך, ומנתקת אותך מכל המכשירים. אי אפשר לבטל
              אותה.
            </p>
            <label htmlFor="confirm">כדי לאשר, כתבו ״{CONFIRM_WORD}״</label>
            <input
              id="confirm"
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              disabled={busy}
            />
            <button
              type="button"
              className="danger"
              disabled={busy || confirmText.trim() !== CONFIRM_WORD}
              onClick={() => void run(auth.deleteAccount)}
            >
              מחיקת החשבון לצמיתות
            </button>
          </>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </div>
    </section>
  );
}
