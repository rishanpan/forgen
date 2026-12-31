import { useEffect, useRef, useState } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router";
import { Brand } from "@/components/Shell";
import { Failure, Loading } from "@/components/ui";
import { IdentityScreen } from "@/lib/identity";
import { useSession, type Mode } from "@/lib/session";
import { pending, createProject } from "@/lib/api";

function finishPath() {
  const path = sessionStorage.getItem("forgen.return") || "";
  return /^(?:\/app(?:\/p\/[\w-]+)?|\/settings|\/library|\/)(?:[?#].*)?$/.test(
    path,
  )
    ? path
    : "/app";
}
export default function Auth({ mode }: { mode: Mode }) {
  const session = useSession(),
    location = useLocation(),
    navigate = useNavigate();
  const [error, setError] = useState<unknown>(),
    running = useRef(false);
  useEffect(() => {
    if (location.state?.from)
      sessionStorage.setItem("forgen.return", location.state.from);
  }, [location.state]);
  useEffect(() => {
    if (
      session.isPending ||
      !session.data ||
      running.current ||
      error ||
      mode !== "complete"
    )
      return;
    running.current = true;
    async function resume() {
      const start = pending();
      const target = start
        ? "/app/p/" + (await createProject(start))
        : finishPath();
      sessionStorage.removeItem("forgen.start");
      sessionStorage.removeItem("forgen.return");
      navigate(target, { replace: true });
    }
    void resume().catch((e) => {
      running.current = false;
      setError(e);
    });
  }, [session.data, session.isPending, error, mode, navigate]);
  if (
    !session.isPending &&
    session.data &&
    (mode === "signin" || mode === "signup")
  )
    return <Navigate replace to="/auth/complete" />;
  if (
    session.configured &&
    !session.isPending &&
    !session.data &&
    mode === "complete"
  )
    return <Navigate replace to="/signin" />;
  return (
    <main className="auth">
      <Brand />
      <section>
        {!session.configured ? (
          <>
            <h1>Sign-in is unavailable</h1>
            <p role="alert">
              Set <code>VITE_CLERK_PUBLISHABLE_KEY</code> and rebuild or
              configure the site to enable sign-in.
            </p>
            <Link className="link" to="/library">
              Browse the library
            </Link>
          </>
        ) : error ? (
          <Failure error={error} retry={() => setError(undefined)} />
        ) : session.isPending || (session.data && mode !== "callback") ? (
          <Loading label="Opening workspace" />
        ) : (
          <IdentityScreen mode={mode} />
        )}
      </section>
    </main>
  );
}
