import { useEffect, useState } from "react";
import { btn } from "@/components/ui";

type State = "loading" | "unsupported" | "off" | "on" | "blocked";

const post = async (body: object) => {
  const j = await (await fetch("/api/alerts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).json();
  if (!j.ok) throw new Error(j.error);
};

/** The browser wants the key as bytes. */
const bytes = (key: string) => Uint8Array.from(atob(key.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

/** Turns eBay alerts on or off for the phone or computer you're using. */
export default function PhoneAlerts() {
  const [state, setState] = useState<State>("loading");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");

  useEffect(() => {
    (async () => {
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return setState("unsupported");
      if (Notification.permission === "denied") return setState("blocked");
      const sub = await (await navigator.serviceWorker.getRegistration("/"))?.pushManager.getSubscription();
      setState(sub ? "on" : "off");
    })().catch(() => setState("unsupported"));
  }, []);

  async function turnOn() {
    setBusy(true);
    setNote("");
    let sub: PushSubscription | undefined;
    try {
      const allowed = await Notification.requestPermission();
      if (allowed !== "granted") return setState(allowed === "denied" ? "blocked" : "off");
      await navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" });
      const reg = await navigator.serviceWorker.ready;
      const { key } = await (await fetch("/api/alerts")).json();
      if (!key) throw new Error("the site didn't answer");
      sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) });
      await post({ action: "on", phone: sub.toJSON() });
      setState("on");
      setNote("Sent a test. It should show up in a few seconds.");
    } catch (e) {
      await sub?.unsubscribe().catch(() => {});
      setNote(`Couldn't turn on alerts: ${(e as Error).message}. Try again.`);
    } finally {
      setBusy(false);
    }
  }

  async function turnOff() {
    setBusy(true);
    setNote("");
    try {
      const sub = await (await navigator.serviceWorker.getRegistration("/"))?.pushManager.getSubscription();
      // The browser stops them at once; the site forgets this device now, or on its next alert.
      await sub?.unsubscribe();
      setState("off");
      if (sub) await post({ action: "off", endpoint: sub.endpoint }).catch(() => {});
    } catch (e) {
      setNote(`Couldn't turn off alerts: ${(e as Error).message}. Try again.`);
    } finally {
      setBusy(false);
    }
  }

  if (state === "loading" || state === "unsupported") return null;
  return (
    <section aria-label="Alerts" className="mb-5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border pb-4 text-[14px]">
      <p className="min-w-0 flex-1 basis-56">
        {state === "on" ? "Alerts are on for this device." : state === "blocked" ? "Alerts are blocked. Allow notifications for this site in your browser settings, then reload." : "Get an alert when a watch on eBay or Reddit is listed far under what it sells for, or a Reddit seller cuts the price a lot."}
        {note && <span role="status" className="block text-muted">{note}</span>}
      </p>
      {state === "off" && <button onClick={turnOn} disabled={busy} className={btn.primary}>{busy ? "Turning on…" : "Turn on alerts"}</button>}
      {state === "on" && <button onClick={turnOff} disabled={busy} className={btn.quiet}>Turn off</button>}
    </section>
  );
}
