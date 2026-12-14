"use client";

import { useEffect, useRef, useState } from "react";
import { Mic, MicOff } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * Đề xuất thêm 3 (UX audit): nhập bằng giọng nói trong ô trợ lý bằng Web Speech API (vi-VN). Trình
 * duyệt không hỗ trợ thì không hiện nút. Không tải script ngoài, không gửi gì lên server của app:
 * trình duyệt tự chuyển giọng thành chữ (Chrome/Safari có thể dùng dịch vụ nhận dạng của hãng),
 * chữ được điền vào ô nhập để người dùng xem lại rồi mới gửi. Quyền micro: Permissions-Policy
 * `microphone=(self)` và trình duyệt hỏi người dùng lần đầu.
 */
interface RecognitionResultEvent {
  resultIndex: number;
  results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
}
interface Recognition {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: RecognitionResultEvent) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type RecognitionCtor = new () => Recognition;

function recognitionCtor(): RecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: RecognitionCtor;
    webkitSpeechRecognition?: RecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const ERRORS: Record<string, string> = {
  "not-allowed":
    "Chưa được dùng micro. Cho phép micro cho trang này trong trình duyệt rồi thử lại.",
  "service-not-allowed": "Trình duyệt không cho nhận dạng giọng nói ở trang này.",
  "no-speech": "Không nghe thấy gì. Thử nói lại gần micro hơn.",
  "audio-capture": "Không tìm thấy micro.",
  network: "Nhận dạng giọng nói cần mạng. Thử lại sau.",
};

export function VoiceInputButton({
  disabled,
  onText,
  onError,
}: {
  disabled?: boolean;
  /** Chữ nhận dạng được (đã chốt); ô nhập tự nối vào cuối. */
  onText: (text: string) => void;
  onError: (message: string | null) => void;
}) {
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const recRef = useRef<Recognition | null>(null);

  useEffect(() => {
    // Chỉ biết sau khi hydrate (máy chủ không có Web Speech).
    // eslint-disable-next-line react-hooks/set-state-in-effect -- dò tính năng trình duyệt một lần
    setSupported(recognitionCtor() !== null);
    return () => recRef.current?.abort();
  }, []);

  if (!supported) return null;

  function toggle() {
    if (listening) {
      recRef.current?.stop();
      return;
    }
    const Ctor = recognitionCtor();
    if (!Ctor) return;
    const rec = new Ctor();
    rec.lang = "vi-VN";
    rec.interimResults = false;
    rec.continuous = false;
    rec.onresult = (e) => {
      let text = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r?.isFinal) text += r[0].transcript;
      }
      if (text.trim()) onText(text.trim());
    };
    rec.onerror = (e) => {
      if (e.error !== "aborted") onError(ERRORS[e.error] ?? "Không nhận dạng được giọng nói.");
    };
    rec.onend = () => setListening(false);
    recRef.current = rec;
    onError(null);
    try {
      rec.start();
      setListening(true);
    } catch {
      onError("Không bật được nhận dạng giọng nói.");
    }
  }

  return (
    <Button
      type="button"
      size="sm"
      variant={listening ? "default" : "ghost"}
      aria-pressed={listening}
      aria-label={listening ? "Dừng nghe" : "Nói để nhập"}
      title="Nói tiếng Việt; trình duyệt chuyển thành chữ để bạn xem lại trước khi gửi"
      onClick={toggle}
      disabled={disabled}
    >
      {listening ? <MicOff aria-hidden="true" /> : <Mic aria-hidden="true" />}
      <span className="sr-only sm:not-sr-only">{listening ? "Đang nghe…" : "Nói"}</span>
    </Button>
  );
}
