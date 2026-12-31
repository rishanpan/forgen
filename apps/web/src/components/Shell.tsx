import { useState, type ReactNode } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router";
import {
  ArrowUpRight,
  ChevronDown,
  LogOut,
  Menu as Bars,
  Settings,
  Box,
  LayoutGrid,
} from "lucide-react";
import { useUsage, createProject, remember, type Start } from "@/lib/api";
import { useSession } from "@/lib/session";
import { message, money } from "@/lib/utils";
import { Action, Menu, Separator } from "./ui";
export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <Link className="brand" aria-label="Forgen home" to="/">
      <img
        alt=""
        width={compact ? 28 : 124}
        height={30}
        src={compact ? "/logo-mark.svg" : "/logo-wordmark.svg"}
      />
    </Link>
  );
}
export function UsagePill() {
  const usage = useUsage();
  return (
    <Link to="/settings" className="budget" title="Daily budget remaining">
      <i />
      {usage.data
        ? money(usage.data.dailyRemaining) + " left today"
        : usage.error
          ? "View usage"
          : "Checking usage"}
    </Link>
  );
}
export function Account() {
  const { data: user, signOut } = useSession(),
    navigate = useNavigate();
  const [error, set] = useState("");
  const logout = async () => {
    try {
      await signOut();
      navigate("/");
    } catch (e) {
      set(message(e));
    }
  };
  return (
    <Menu
      label={(user?.email?.slice(0, 1).toUpperCase() ?? "") + " · Account menu"}
      className="account row"
      trigger={
        <>
          <span>{user?.email?.slice(0, 1).toUpperCase()}</span>
          <ChevronDown />
        </>
      }
    >
      <small>{user?.email}</small>
      <Separator />
      <Action onSelect={() => navigate("/settings")}>
        <Settings />
        Settings
      </Action>
      <Action onSelect={logout}>
        <LogOut />
        Sign out
      </Action>
      {error && <span role="alert">{error}</span>}
    </Menu>
  );
}
export function Shell({
  children,
  marketing = false,
}: {
  children: ReactNode;
  marketing?: boolean;
}) {
  const location = useLocation(),
    user = useSession().data,
    navigate = useNavigate();
  return (
    <>
      <a className="skip" href="#content">
        Skip to content
      </a>
      <header className="site">
        <div className="wrap row">
          <Brand />
          <nav aria-label="Primary">
            {!marketing && (
              <NavLink to="/app" end>
                <LayoutGrid />
                Projects
              </NavLink>
            )}
            <NavLink to="/library">{!marketing && <Box />}Library</NavLink>
            {marketing && (
              <>
                <a href="#studio">Studio</a>
                <a href="#formats">Formats</a>
              </>
            )}
          </nav>
          <div className="row push">
            {user && !marketing ? (
              <>
                <UsagePill />
                <Account />
              </>
            ) : (
              <>
                {!user && (
                  <Link
                    className="signin"
                    to="/signin"
                    state={{ from: location.pathname }}
                  >
                    Sign in
                  </Link>
                )}
                <Link className="btn primary" to={user ? "/app" : "/signup"}>
                  {user ? "My projects" : "Open studio"}
                  <ArrowUpRight />
                </Link>
              </>
            )}
            <div className="navmobile">
              <Menu trigger={<Bars />} label="Navigation">
                <Action onSelect={() => navigate("/library")}>Library</Action>
                <Action
                  onSelect={() =>
                    navigate(user ? "/app" : "/signin", {
                      state: { from: location.pathname },
                    })
                  }
                >
                  {user ? "Projects" : "Sign in"}
                </Action>
                {user && (
                  <Action onSelect={() => navigate("/settings")}>
                    Settings
                  </Action>
                )}
              </Menu>
            </div>
          </div>
        </div>
      </header>
      <main id="content">{children}</main>
    </>
  );
}
export function useStart() {
  const navigate = useNavigate(),
    user = useSession();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState<unknown>();
  async function start(data: Start) {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      if (!user.data) {
        remember(data);
        navigate("/signup");
        return;
      }
      const id = await createProject(data);
      navigate("/app/p/" + id);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }
  return { start, busy, error, setError };
}
