import { useState, type ReactNode } from "react";
import { SessionProvider, type Mode } from "@/lib/session";
import { Button } from "@/components/ui";

const account = "forgen.e2e.account";
export function IdentityProvider({ children }: { children: ReactNode }) {
  const [id, set] = useState(() => sessionStorage.getItem(account));
  return (
    <SessionProvider
      read={async () => {
        if (!id) return null;
        const res = await fetch("/__forgen_test_token", {
          method: "POST",
          body: id,
          credentials: "omit",
        });
        if (!res.ok) throw Error();
        return res.text();
      }}
      value={{
        isPending: false,
        configured: true,
        data: id ? { id, email: id } : null,
        signOut: async () => {
          sessionStorage.removeItem(account);
          set(null);
        },
        profile: () => window.alert(id),
      }}
    >
      {children}
    </SessionProvider>
  );
}
export function IdentityScreen({ mode }: { mode: Mode }) {
  const title = mode === "signup" ? "Create account" : "Sign in";
  return (
    <>
      <h1>{title}</h1>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          sessionStorage.setItem(
            account,
            String(new FormData(event.currentTarget).get("email")),
          );
          location.replace("/auth/complete");
        }}
      >
        <label>
          Email address
          <input name="email" type="email" required autoComplete="email" />
        </label>
        <Button type="submit">{title}</Button>
      </form>
    </>
  );
}
