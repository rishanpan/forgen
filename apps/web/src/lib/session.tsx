import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  type ReactNode,
} from "react";
import { bindToken, client } from "./api";
export type Session = {
  data: { id: string; email: string } | null;
  isPending: boolean;
  configured: boolean;
  signOut: () => Promise<void>;
  profile: () => void;
};
function clearAccount() {
  client.clear();
  for (const key of Object.keys(sessionStorage))
    if (key.startsWith("forgen.")) sessionStorage.removeItem(key);
}
const context = createContext<Session | null>(null);
export function useSession() {
  return (
    useContext(context) ?? {
      configured: false,
      isPending: false,
      data: null,
      signOut: async () => {
        throw Error("Sign-in unavailable");
      },
      profile: () => {
        throw Error("Account unavailable");
      },
    }
  );
}
export function SessionProvider({
  value,
  read,
  children,
}: {
  value: Session;
  read: () => Promise<string | null>;
  children: ReactNode;
}) {
  const prior = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    const id = value.data?.id;
    if (!value.isPending) {
      if (prior.current && prior.current !== id) {
        clearAccount();
      }
      prior.current = id;
    }
    return bindToken(read);
  }, [value, read]);
  return (
    <context.Provider
      value={{
        ...value,
        signOut: async () => {
          clearAccount();
          await value.signOut();
        },
      }}
    >
      {children}
    </context.Provider>
  );
}
export type Mode = "signup" | "signin" | "callback" | "complete";
