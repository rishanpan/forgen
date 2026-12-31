import {
  ClerkProvider,
  SignIn,
  SignUp,
  AuthenticateWithRedirectCallback,
  useAuth,
  useClerk,
  useUser,
} from "@clerk/clerk-react";
import type { ReactNode } from "react";
import { SessionProvider, type Mode } from "./session";
const done = "/auth/complete";
const appearance = {
  variables: {
    fontFamily: "Geist, system-ui, sans-serif",
    fontSize: "0.9375rem",
    borderRadius: "0.5rem",
    colorPrimary: "#E0874F",
    colorTextOnPrimaryBackground: "#0C0D0C",
    colorBackground: "#121311",
    colorInputBackground: "#181A17",
    colorInputText: "#F2F0E9",
    colorText: "#F2F0E9",
    colorTextSecondary: "#B9B8AE",
    colorDanger: "#FF9284",
    colorSuccess: "#8FB573",
    colorNeutral: "#F2F0E9",
  },
  elements: {
    cardBox: { boxShadow: "none", border: "1px solid #2A2D28" },
    footer: { background: "#121311" },
    formButtonPrimary: { boxShadow: "none", fontWeight: 600 },
    socialButtonsBlockButton: { color: "#F2F0E9", borderColor: "#3A3E37" },
    formFieldInput: { border: "1px solid #3A3E37" },
    footerActionLink: { color: "#EE9A64" },
  },
};
function Bridge({ children }: { children: ReactNode }) {
  const { isLoaded, user } = useUser(),
    auth = useAuth(),
    clerk = useClerk();
  return (
    <SessionProvider
      read={auth.getToken}
      value={{
        configured: true,
        isPending: !isLoaded || !auth.isLoaded,
        data:
          user && auth.isSignedIn
            ? {
                id: user.id,
                email: user.primaryEmailAddress?.emailAddress ?? "",
              }
            : null,
        signOut: async () => {
          await clerk.signOut({ redirectUrl: "/" });
        },
        profile: () => clerk.openUserProfile(),
      }}
    >
      {children}
    </SessionProvider>
  );
}
export function IdentityProvider({ children }: { children: ReactNode }) {
  const key = document.querySelector<HTMLMetaElement>(
    'meta[name="forgen-clerk"]',
  )?.content;
  if (!key) return children;
  return (
    <ClerkProvider
      publishableKey={key}
      appearance={appearance}
      signInUrl="/signin"
      signUpUrl="/signup"
      signInForceRedirectUrl={done}
      signUpForceRedirectUrl={done}
    >
      <Bridge>{children}</Bridge>
    </ClerkProvider>
  );
}
export function IdentityScreen({ mode }: { mode: Mode }) {
  if (mode === "callback")
    return (
      <AuthenticateWithRedirectCallback
        signInForceRedirectUrl={done}
        signUpForceRedirectUrl={done}
      />
    );
  return mode === "signup" ? (
    <SignUp
      routing="path"
      path="/signup"
      signInUrl="/signin"
      forceRedirectUrl={done}
    />
  ) : (
    <SignIn
      routing="path"
      path="/signin"
      signUpUrl="/signup"
      forceRedirectUrl={done}
    />
  );
}
