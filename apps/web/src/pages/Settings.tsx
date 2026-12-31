import { Connections } from "./Connections";
import { Shell } from "@/components/Shell";
import { useSession } from "@/lib/session";
import { useUsage } from "@/lib/api";
import { Button, Failure, Loading } from "@/components/ui";
import { money, num } from "@/lib/utils";
export default function Settings() {
  const { data: user, profile } = useSession(),
    usage = useUsage(),
    u = usage.data;
  return (
    <Shell>
      <div className="wrap page settings">
        <h1>Settings</h1>
        <div className="split">
          <section className="stack">
            <h2>Account</h2>
            <p>{user?.email}</p>
            <Button variant="secondary" onClick={profile}>
              Manage account
            </Button>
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
        <Connections />
      </div>
    </Shell>
  );
}
