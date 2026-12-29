import { useMutation } from "@tanstack/react-query";
import { Shell } from "@/components/Shell";
import { PasswordField } from "./Auth";
import { api, client, session, useSession, useUsage } from "@/lib/api";
import { Button, Failure, Loading } from "@/components/ui";
import { money, num } from "@/lib/utils";
export default function Settings() {
  const user = useSession().data,
    usage = useUsage(),
    u = usage.data;
  const change = useMutation({
    mutationFn: async (form: HTMLFormElement) => {
      await api("/api/auth/password", Object.fromEntries(new FormData(form)));
      client.setQueryData(["session"], await session());
      form.reset();
    },
  });
  return (
    <Shell>
      <div className="wrap page settings">
        <h1>Settings</h1>
        <div className="split">
          <section className="stack">
            <h2>Account</h2>
            <p>{user?.email}</p>
            <form
              className="stack"
              onSubmit={(e) => {
                e.preventDefault();
                change.mutate(e.currentTarget);
              }}
            >
              <PasswordField current name="current" label="Current password" />
              <PasswordField label="New password" />
              <Button type="submit" busy={change.isPending}>
                Change password
              </Button>
              {change.error && <Failure error={change.error} />}
              {change.isSuccess && (
                <p role="status">
                  Password updated. Other sessions have ended.
                </p>
              )}
            </form>
          </section>
          <section>
            <h2>Usage</h2>
            {usage.error ? (
              <Failure error={usage.error} retry={usage.refetch} />
            ) : !u ? (
              <Loading />
            ) : (
              <>
                {[
                  ["Today", u.daily, u.dailyRemaining],
                  ["This month", u.monthly, u.monthlyRemaining],
                ].map(([label, used, left]) => (
                  <div className="meter" key={label}>
                    <div className="row between">
                      <strong>{label}</strong>
                      <span className="mono">{money(Number(left))} left</span>
                    </div>
                    <progress
                      aria-label={String(label)}
                      max={Number(used) + Number(left) || 1}
                      value={Number(used)}
                    />
                    <small>
                      {money(Number(used))}{" "}
                      {u.unpriced ? "used or reserved" : "spent"}
                    </small>
                  </div>
                ))}
                <p className="mono">
                  {num(u.promptTokens)} input · {num(u.completionTokens)} output
                </p>
                <small>
                  {money(u.billed)} billed this month.
                  {u.unpriced > 0 &&
                    ` ${money(u.estimated)} in estimates and pending charges counts toward your limits.`}{" "}
                  Budgets reset at midnight UTC.
                </small>
              </>
            )}
          </section>
        </div>
      </div>
    </Shell>
  );
}
