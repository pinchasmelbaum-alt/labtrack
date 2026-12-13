const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isValidEmail(value: string): boolean {
  const email = value.trim();
  return email.length <= 254 && EMAIL_PATTERN.test(email);
}

/** Keeps digits only (Arabic-Indic digits included, as some phones type them), at most 6. */
export function normalizeCode(value: string): string {
  return value
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/\D/g, "")
    .slice(0, 6);
}

const MESSAGES: Record<string, string> = {
  invalid_email: "כתובת המייל לא נראית תקינה.",
  email_required: "צריך להזין כתובת מייל.",
  too_many_requests: "ביקשת יותר מדי קודים. אפשר לנסות שוב בעוד רבע שעה.",
  mail_failed:
    "לא הצלחנו לשלוח מייל לכתובת הזו. בגרסת ההדגמה אפשר לשלוח רק לכתובות שאושרו מראש, או להיכנס לחשבון ההדגמה.",
  invalid_code: "הקוד צריך להיות 6 ספרות.",
  code_expired: "הקוד כבר לא בתוקף. אפשר לבקש קוד חדש.",
  too_many_attempts: "היו יותר מדי ניסיונות. צריך לבקש קוד חדש.",
  consent_required: "צריך לסמן את שתי התיבות כדי להמשיך.",
  demo_account: "את חשבון ההדגמה אי אפשר למחוק.",
  network: "אין חיבור לשרת. כדאי לבדוק את החיבור לאינטרנט ולנסות שוב.",
};

export function errorMessage(code: string, attemptsLeft?: number): string {
  if (code === "wrong_code") {
    if (attemptsLeft === 1) return "הקוד שגוי. נשאר עוד ניסיון אחד.";
    if (attemptsLeft !== undefined) return `הקוד שגוי. נשארו עוד ${attemptsLeft} ניסיונות.`;
    return "הקוד שגוי.";
  }
  return MESSAGES[code] ?? "משהו השתבש. אפשר לנסות שוב.";
}
