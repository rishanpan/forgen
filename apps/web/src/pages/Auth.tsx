import { useState } from "react";
import { Link, useNavigate, useLocation } from "react-router";
import { useMutation } from "@tanstack/react-query";
import { ArrowRight, Eye, EyeOff } from "lucide-react";
import { api, client, session, pending, createProject } from "@/lib/api";
import { Button, Failure } from "@/components/ui";
import { Brand } from "@/components/Shell";
const titles = {
  signup: "Create your account",
  signin: "Welcome back",
  forgot: "Reset your password",
  reset: "Set a new password",
  verify: "Verify your email",
};
type Mode = keyof typeof titles;
export function PasswordField({
  name = "password",
  label = "Password",
  current = false,
}: {
  name?: string;
  label?: string;
  current?: boolean;
}) {
  const [visible, set] = useState(false);
  return (
    <div className="field">
      <label htmlFor={name}>{label}</label>
      <div className="password">
        <input
          id={name}
          type={visible ? "text" : "password"}
          name={name}
          autoComplete={current ? "current-password" : "new-password"}
          required
          minLength={12}
          maxLength={128}
        />
        <button
          type="button"
          className="icon"
          aria-label={(visible ? "Hide " : "Show ") + label.toLowerCase()}
          onClick={() => set(!visible)}
        >
          {visible ? <EyeOff /> : <Eye />}
        </button>
      </div>
      {!current && <small>Use at least 12 characters.</small>}
    </div>
  );
}
export default function Auth({ mode }: { mode: Mode }) {
  const navigate = useNavigate(),
    location = useLocation();
  const linkMode = mode === "verify" || mode === "reset";
  const [token] = useState(() =>
    new URLSearchParams(location.hash.slice(1)).get("token"),
  );
  const [notice, setNotice] = useState("");
  const [address, setAddress] = useState("");
  const [signed, setSigned] = useState(false);
  const submit = useMutation({
    mutationFn: async (data: Record<string, string>) => {
      if (linkMode && !token)
        throw Error("This link is incomplete. Request a new email.");
      if (signed || mode === "signin" || mode === "signup") {
        if (!signed) {
          const auth = await api<{ verificationRequired?: boolean }>(
            "/api/auth/" + (mode === "signup" ? "register" : "login"),
            data,
          );
          if (auth.verificationRequired) {
            setNotice(
              "Check your email to verify your account before signing in.",
            );
            return;
          }
          const user = await session();
          if (!user)
            throw Error(
              "Your browser blocked the session cookie. Allow cookies for this site and sign in.",
            );
          client.clear();
          client.setQueryData(["session"], user);
          setSigned(true);
        }
        const start = pending();
        if (start) {
          const id = await createProject(start);
          sessionStorage.removeItem("forgen.start");
          navigate("/app/p/" + id, { replace: true });
        } else
          navigate(
            location.state?.from?.startsWith("/app")
              ? location.state.from
              : "/app",
            { replace: true },
          );
        return;
      }
      await api("/api/auth/" + mode, linkMode ? { ...data, token } : data);
      if (linkMode) history.replaceState(null, "", location.pathname);
      setNotice(
        mode === "forgot"
          ? "If the address is registered, a reset link is on its way."
          : mode === "verify"
            ? "Your email is verified. You can sign in now."
            : "Your password has been changed. Sign in again.",
      );
    },
  });
  const resend = useMutation({
    mutationFn: () => api("/api/auth/resend", { email: address }),
    onSuccess: () => setNotice("Check your email for a new verification link."),
  });
  return (
    <main className="auth">
      <Brand />
      <section>
        <h1>{titles[mode]}</h1>
        {notice ? (
          <>
            <p role="status">{notice}</p>
            <Link to="/signin" className="btn primary">
              Sign in
              <ArrowRight />
            </Link>
          </>
        ) : (
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              submit.mutate(
                Object.fromEntries(new FormData(e.currentTarget)) as Record<
                  string,
                  string
                >,
              );
            }}
          >
            {!linkMode && !signed && (
              <label>
                Email address
                <input
                  autoComplete="email"
                  type="email"
                  name="email"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  maxLength={254}
                  required
                />
              </label>
            )}
            {mode !== "verify" && mode !== "forgot" && !signed && (
              <PasswordField current={mode === "signin"} />
            )}
            {mode === "signin" && (
              <Link to="/forgot" className="link">
                Forgot password?
              </Link>
            )}
            {submit.error && <Failure error={submit.error} />}
            {submit.error?.message.includes("Verify") && (
              <Button
                busy={resend.isPending}
                variant="secondary"
                onClick={() => resend.mutate()}
              >
                Resend verification
              </Button>
            )}
            {resend.error && <Failure error={resend.error} />}
            <Button type="submit" busy={submit.isPending}>
              {signed
                ? "Retry project creation"
                : {
                    signin: "Sign in",
                    signup: "Create account",
                    forgot: "Send reset link",
                    reset: "Save password",
                    verify: "Verify email",
                  }[mode]}
              <ArrowRight />
            </Button>
            {mode === "signup" ? (
              <p>
                Already registered?{" "}
                <Link to="/signin" className="link">
                  Sign in
                </Link>
              </p>
            ) : mode === "signin" ? (
              <p>
                New to Forgen?{" "}
                <Link to="/signup" className="link">
                  Create account
                </Link>
              </p>
            ) : (
              <Link to="/signin" className="link">
                Back to sign in
              </Link>
            )}
          </form>
        )}
      </section>
    </main>
  );
}
