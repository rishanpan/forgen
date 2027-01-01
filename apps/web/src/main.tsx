import { Component, lazy, Suspense, useEffect, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  BrowserRouter,
  Routes,
  Route,
  Navigate,
  Link,
  useLocation,
  Outlet,
} from "react-router";
import { Provider } from "@radix-ui/react-tooltip";
import { client } from "./lib/api";
import { IdentityProvider } from "@/lib/identity";
import { useSession } from "./lib/session";
import { Failure, Loading, Skeleton } from "./components/ui";
import { Shell } from "./components/Shell";
import Landing from "./pages/Landing";
import "./theme.css";
const Projects = lazy(() => import("./pages/Projects"));
const Auth = lazy(() => import("./pages/Auth"));
const Library = lazy(() => import("./pages/Library"));
const Settings = lazy(() => import("./pages/Settings"));
const Studio = lazy(() => import("./studio/Studio"));
class Boundary extends Component<{ children: ReactNode }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? (
      <main className="wrap page">
        <Failure
          error={Error(
            "Could not load this view. Reload the page to try again.",
          )}
          retry={() => location.reload()}
        />
      </main>
    ) : (
      this.props.children
    );
  }
}
function Private() {
  const q = useSession(),
    location = useLocation();
  if (q.isPending)
    return (
      <main className="wrap page">
        <Skeleton />
      </main>
    );
  return q.data ? (
    <Outlet />
  ) : (
    <Navigate
      to="/signin"
      replace
      state={{ from: location.pathname + location.search + location.hash }}
    />
  );
}
function App() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
    document.title =
      (
        {
          "/": "Forgen — Describe it. Shape it.",
          "/signup": "Create account · Forgen",
          "/signin": "Sign in · Forgen",
          "/app": "Projects · Forgen",
          "/library": "Library · Forgen",
          "/settings": "Settings · Forgen",
        } as Record<string, string>
      )[pathname] ?? "Forgen Studio";
  }, [pathname]);
  return (
    <Boundary key={pathname}>
      <Suspense fallback={<Loading />}>
        <Routes>
          <Route path="/" element={<Landing />} />
          <Route path="/library" element={<Library />} />
          <Route path="/sign-in" element={<Navigate replace to="/signin" />} />
          {(["signup", "signin"] as const).map((mode) => (
            <Route
              key={mode}
              path={"/" + mode + "/*"}
              element={<Auth mode={mode} />}
            />
          ))}
          {["forgot", "reset", "verify"].map((path) => (
            <Route
              key={path}
              path={"/" + path}
              element={<Navigate replace to="/signin" />}
            />
          ))}
          <Route path="/sso-callback" element={<Auth mode="callback" />} />
          <Route path="/auth/complete" element={<Auth mode="complete" />} />
          <Route element={<Private />}>
            <Route path="/app" element={<Projects />} />
            <Route path="/app/p/:id" element={<Studio />} />
            <Route path="/settings" element={<Settings />} />
          </Route>
          <Route
            path="*"
            element={
              <Shell>
                <section className="wrap page">
                  <h1>Page not found</h1>
                  <Link className="link" to="/">
                    Return to Forgen
                  </Link>
                </section>
              </Shell>
            }
          />
        </Routes>
      </Suspense>
    </Boundary>
  );
}
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}>
    <Provider delayDuration={350}>
      <BrowserRouter>
        <IdentityProvider>
          <App />
        </IdentityProvider>
      </BrowserRouter>
    </Provider>
  </QueryClientProvider>,
);
