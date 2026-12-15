"use client";

/**
 * D38: bật/tắt báo về điện thoại (Web Push). Đăng ký service worker `/sw.js`, xin quyền thông báo,
 * gửi khóa đăng ký lên server rồi gửi một tin thử. iPhone cần mở Sổ Tiền từ biểu tượng ở màn hình
 * chính (iOS 16.4+) thì mới có Web Push.
 */
import { useEffect, useState, useTransition } from "react";
import { BellOff, BellRing, Loader2, Smartphone } from "lucide-react";
import { toast } from "sonner";
import type { Result } from "@/contracts";
import type { PushStatusVM, SubscribePushInput, UnsubscribePushInput } from "@/contracts/push";
import { Button } from "@/components/ui/button";

export interface PushActions {
  subscribePush: (i: SubscribePushInput) => Promise<Result<{ saved: true }>>;
  unsubscribePush: (i: UnsubscribePushInput) => Promise<Result<{ removed: true }>>;
  sendTestPush: (i: { endpoint?: string }) => Promise<Result<{ sent: number; failed: number }>>;
}

type Support = "checking" | "ok" | "ios-home-screen" | "unsupported" | "denied";

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const pad = "=".repeat((4 - (base64url.length % 4)) % 4);
  const raw = atob((base64url + pad).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function deviceName(): string {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return "iPhone";
  if (/iPad/.test(ua)) return "iPad";
  if (/Android/.test(ua)) return "Android";
  if (/Macintosh/.test(ua)) return "Mac";
  if (/Windows/.test(ua)) return "Windows";
  return "Trình duyệt";
}

function detectSupport(): Support {
  const ios = /iPhone|iPad/.test(navigator.userAgent);
  const hasPush =
    "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  if (!hasPush) return ios ? "ios-home-screen" : "unsupported";
  if (Notification.permission === "denied") return "denied";
  return "ok";
}

export function PushCard({ status, actions }: { status: PushStatusVM; actions: PushActions }) {
  const [support, setSupport] = useState<Support>("checking");
  const [endpoint, setEndpoint] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    let cancelled = false;
    const s = detectSupport();
    void (async () => {
      let ep: string | null = null;
      if (s === "ok") {
        try {
          const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
          const sub = await reg.pushManager.getSubscription();
          ep = sub?.endpoint ?? null;
        } catch {
          ep = null;
        }
      }
      if (!cancelled) {
        setSupport(s);
        setEndpoint(ep);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const onServer =
    endpoint !== null && status.devices.some((d) => endpoint.endsWith(d.endpointTail));
  const enabled = onServer;

  const enable = () =>
    startTransition(async () => {
      try {
        const permission = await Notification.requestPermission();
        if (permission !== "granted") {
          setSupport(permission === "denied" ? "denied" : "ok");
          toast.error("Bạn chưa cho phép thông báo.");
          return;
        }
        const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
        await navigator.serviceWorker.ready;
        const existing = await reg.pushManager.getSubscription();
        const sub =
          existing ??
          (await reg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: keyBytes(status.publicKey),
          }));
        const json = sub.toJSON();
        const r = await actions.subscribePush({
          endpoint: sub.endpoint,
          keys: { p256dh: json.keys?.p256dh ?? "", auth: json.keys?.auth ?? "" },
          device: deviceName(),
        });
        if (!r.ok) {
          toast.error(r.error.message);
          return;
        }
        setEndpoint(sub.endpoint);
        const t = await actions.sendTestPush({ endpoint: sub.endpoint });
        if (t.ok) toast.success("Đã bật. Một tin thử vừa được gửi tới máy này.");
        else toast.error(t.error.message);
      } catch (error) {
        toast.error(
          error instanceof Error && error.message
            ? `Không bật được: ${error.message}`
            : "Không bật được báo về điện thoại.",
        );
      }
    });

  const disable = () =>
    startTransition(async () => {
      try {
        const reg = await navigator.serviceWorker.getRegistration("/");
        const sub = await reg?.pushManager.getSubscription();
        const ep = sub?.endpoint ?? endpoint;
        await sub?.unsubscribe();
        if (ep) await actions.unsubscribePush({ endpoint: ep });
        setEndpoint(null);
        toast.success("Đã tắt báo về máy này.");
      } catch {
        toast.error("Không tắt được. Thử lại sau.");
      }
    });

  const test = () =>
    startTransition(async () => {
      const r = await actions.sendTestPush(endpoint ? { endpoint } : {});
      if (r.ok) toast.success("Đã gửi tin thử.");
      else toast.error(r.error.message);
    });

  return (
    <section
      aria-label="Báo về điện thoại"
      data-testid="push-card"
      className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4 sm:flex-row sm:items-center"
    >
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-accent text-primary">
          {enabled ? (
            <BellRing aria-hidden="true" className="size-5" />
          ) : (
            <Smartphone aria-hidden="true" className="size-5" />
          )}
        </span>
        <div className="min-w-0">
          <p className="font-semibold">
            Báo về điện thoại {enabled ? <span className="text-positive">· đang bật</span> : null}
          </p>
          <p className="text-sm text-muted-foreground">
            {support === "ios-home-screen"
              ? "Trên iPhone: bấm Chia sẻ → “Thêm vào MH chính”, mở Sổ Tiền từ biểu tượng đó rồi bật ở đây."
              : support === "unsupported"
                ? "Trình duyệt này không hỗ trợ thông báo đẩy."
                : support === "denied"
                  ? "Thông báo đang bị chặn. Mở cài đặt trình duyệt/điện thoại, cho phép thông báo của Sổ Tiền rồi bật lại."
                  : "Mỗi tối 21:00: tóm tắt nhận xét, khoản phải chi, サブスク sắp gia hạn, tỷ giá, thử thách."}
          </p>
          {status.devices.length > 0 ? (
            <p className="mt-0.5 text-xs text-muted-foreground">
              Đã bật trên: {status.devices.map((d) => d.device).join(", ")}
            </p>
          ) : null}
        </div>
      </div>
      {support === "ok" ? (
        <div className="flex shrink-0 gap-2">
          {enabled ? (
            <>
              <Button type="button" variant="outline" onClick={test} disabled={pending}>
                Gửi thử
              </Button>
              <Button type="button" variant="ghost" onClick={disable} disabled={pending}>
                <BellOff aria-hidden="true" className="size-4" />
                Tắt
              </Button>
            </>
          ) : (
            <Button type="button" onClick={enable} disabled={pending} data-testid="push-enable">
              {pending ? (
                <Loader2 aria-hidden="true" className="size-4 animate-spin" />
              ) : (
                <BellRing aria-hidden="true" className="size-4" />
              )}
              Bật trên máy này
            </Button>
          )}
        </div>
      ) : null}
    </section>
  );
}
