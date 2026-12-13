import { type ReactNode, useCallback, useEffect, useState } from "react";
import { auth, type User } from "./lib/api.ts";
import { Link, navigate, usePath } from "./lib/router.tsx";
import { AccountPage } from "./pages/AccountPage.tsx";
import { ConsentPage } from "./pages/ConsentPage.tsx";
import { HomePage } from "./pages/HomePage.tsx";
import { LoginPage } from "./pages/LoginPage.tsx";
import { PrivacyPage, TermsPage } from "./pages/LegalPages.tsx";

type Session = { status: "loading" } | { status: "anonymous" } | { status: "signed-in"; user: User };

const PUBLIC_PAGES = new Set(["/privacy", "/terms"]);

export function App() {
  const path = usePath();
  const [session, setSession] = useState<Session>({ status: "loading" });

  useEffect(() => {
    auth
      .me()
      .then(({ user }) => setSession({ status: "signed-in", user }))
      // Not signed in, or the server is unreachable: either way the login page is the start.
      .catch(() => setSession({ status: "anonymous" }));
  }, []);

  const signedIn = useCallback((user: User) => {
    setSession({ status: "signed-in", user });
    navigate(user.consentRequired ? "/consent" : "/", true);
  }, []);

  const signedOut = useCallback(() => {
    setSession({ status: "anonymous" });
    navigate("/login", true);
  }, []);

  // Where the current path may lead, given who is signed in.
  const redirect = (() => {
    if (session.status === "loading" || PUBLIC_PAGES.has(path)) return null;
    if (session.status === "anonymous") return path === "/login" ? null : "/login";
    if (session.user.consentRequired) return path === "/consent" ? null : "/consent";
    if (path === "/login" || path === "/consent") return "/";
    if (path !== "/" && path !== "/account") return "/";
    return null;
  })();

  useEffect(() => {
    if (redirect) navigate(redirect, true);
  }, [redirect]);

  let page: ReactNode = null;
  if (path === "/privacy") page = <PrivacyPage />;
  else if (path === "/terms") page = <TermsPage />;
  else if (session.status === "loading" || redirect) page = <p className="muted center">טוען…</p>;
  else if (session.status === "anonymous") page = <LoginPage onSignedIn={signedIn} />;
  else if (path === "/consent") page = <ConsentPage onDone={signedIn} onSignOut={signedOut} />;
  else if (path === "/account") {
    page = <AccountPage user={session.user} onSignedOut={signedOut} />;
  } else page = <HomePage user={session.user} />;

  const user = session.status === "signed-in" ? session.user : null;
  return (
    <div className="shell">
      <header className="topbar">
        <Link to="/" className="brand">
          <span className="brand-mark" aria-hidden="true" />
          LabTrack
        </Link>
        {user && !user.consentRequired && (
          <nav className="topnav" aria-label="ניווט ראשי">
            <Link to="/">התוצאות שלי</Link>
            <Link to="/account">החשבון שלי</Link>
          </nav>
        )}
      </header>
      <main className="content">{page}</main>
      <footer className="footer">
        <p>LabTrack מציג את התוצאות שלך בלבד, ואינו נותן אבחנה או ייעוץ רפואי.</p>
        <p>
          <Link to="/privacy">מדיניות פרטיות</Link>
          <span aria-hidden="true"> · </span>
          <Link to="/terms">תנאי שימוש</Link>
        </p>
      </footer>
    </div>
  );
}
