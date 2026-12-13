import { type FormEvent, useEffect, useState } from "react";
import { ApiError, auth, type User } from "../lib/api.ts";
import { errorMessage, isValidEmail, normalizeCode } from "../lib/text.ts";

const RESEND_SECONDS = 30;

function describe(error: unknown): string {
  if (error instanceof ApiError) {
    const left = error.data.attemptsLeft;
    return errorMessage(error.code, typeof left === "number" ? left : undefined);
  }
  return errorMessage("unknown");
}

export function LoginPage({ onSignedIn }: { onSignedIn: (user: User) => void }) {
  const [step, setStep] = useState<"email" | "code">("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setTimeout(() => setCooldown((s) => s - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [cooldown]);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (err) {
      setError(describe(err));
    } finally {
      setBusy(false);
    }
  }

  const sendCode = (event?: FormEvent) => {
    event?.preventDefault();
    if (!isValidEmail(email)) {
      setError(errorMessage("invalid_email"));
      return;
    }
    void run(async () => {
      await auth.requestCode(email.trim());
      setStep("code");
      setCode("");
      setCooldown(RESEND_SECONDS);
    });
  };

  const verify = (event: FormEvent) => {
    event.preventDefault();
    if (code.length !== 6) {
      setError(errorMessage("invalid_code"));
      return;
    }
    void run(async () => {
      const { user } = await auth.verify(email.trim(), code);
      onSignedIn(user);
    });
  };

  const demo = () =>
    void run(async () => {
      const { user } = await auth.demo();
      onSignedIn(user);
    });

  return (
    <section className="card narrow">
      <h1>כניסה ל-LabTrack</h1>
      <p className="muted">
        מעקב אחרי תוצאות בדיקות הדם שלך לאורך זמן, בגרפים ברורים ובשפה פשוטה. בלי סיסמה: שולחים
        לך קוד חד-פעמי במייל.
      </p>

      {step === "email" ? (
        <form onSubmit={sendCode} noValidate>
          <label htmlFor="email">כתובת מייל</label>
          <input
            id="email"
            type="email"
            dir="ltr"
            autoComplete="email"
            inputMode="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            disabled={busy}
          />
          <button type="submit" className="primary" disabled={busy}>
            {busy ? "שולח…" : "שלחו לי קוד"}
          </button>
        </form>
      ) : (
        <form onSubmit={verify} noValidate>
          <p>
            שלחנו קוד בן 6 ספרות אל <bdi dir="ltr">{email.trim()}</bdi>. הקוד בתוקף 10 דקות.
          </p>
          <label htmlFor="code">הקוד מהמייל</label>
          <input
            id="code"
            className="code-input"
            dir="ltr"
            autoComplete="one-time-code"
            inputMode="numeric"
            value={code}
            onChange={(e) => setCode(normalizeCode(e.target.value))}
            disabled={busy}
          />
          <button type="submit" className="primary" disabled={busy}>
            {busy ? "בודק…" : "כניסה"}
          </button>
          <div className="row">
            <button type="button" className="link" onClick={() => sendCode()} disabled={busy || cooldown > 0}>
              {cooldown > 0 ? `שליחה מחדש בעוד ${cooldown}` : "שליחת קוד חדש"}
            </button>
            <button
              type="button"
              className="link"
              onClick={() => {
                setStep("email");
                setError("");
              }}
              disabled={busy}
            >
              החלפת כתובת
            </button>
          </div>
        </form>
      )}

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      <div className="divider">
        <span>או</span>
      </div>
      <button type="button" className="secondary" onClick={demo} disabled={busy}>
        כניסה לחשבון הדגמה
      </button>
      <p className="hint">חשבון משותף עם נתונים סינתטיים בלבד, בלי מייל. מתאים כדי להציץ במערכת.</p>
    </section>
  );
}
