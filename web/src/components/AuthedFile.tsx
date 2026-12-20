import { Download, FileText, Pause, Play } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { fileBlobUrl } from "../lib/api";
import { useStore } from "../lib/store";
import type { Attachment } from "../lib/types";
import { formatDuration, formatSize } from "./ui";

function useBlob(path: string, enabled: boolean) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    fileBlobUrl(path).then((u) => live && setUrl(u)).catch(() => live && setFailed(true));
    return () => { live = false; };
  }, [path, enabled]);
  return { url, failed };
}

export default function AuthedFile({ att }: { att: Attachment }) {
  const slug = useStore((s) => s.ws?.slug);
  const path = `/w/${slug}/files/${att.id}/`;
  const isAudio = att.content_type.startsWith("audio/");
  const { url, failed } = useBlob(path, att.id > 0 && (att.is_image || isAudio));

  async function download() {
    const u = await fileBlobUrl(path);
    const a = document.createElement("a");
    a.href = u;
    a.download = att.name;
    a.click();
  }

  if (isAudio) return <VoiceNote url={url} />;

  if (att.is_image && !failed) {
    return url ? (
      <button onClick={download} className="block overflow-hidden rounded-lg border border-line" title={`Download ${att.name}`}>
        <img src={url} alt={att.name} className="max-h-72 max-w-[min(20rem,70vw)] object-cover" />
      </button>
    ) : <div className="h-40 w-60 animate-pulse rounded-lg bg-sunk" />;
  }
  return (
    <button onClick={download} className="flex w-72 max-w-full items-center gap-3 rounded-lg border border-line bg-surface p-2.5 text-left hover:border-teal">
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-md bg-teal-wash text-teal"><FileText size={18} /></span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{att.name}</span>
        <span className="font-mono text-[11px] text-muted">{formatSize(att.size)}</span>
      </span>
      <Download size={16} className="text-faint" />
    </button>
  );
}

function VoiceNote({ url }: { url: string | null }) {
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [pos, setPos] = useState(0);
  const [dur, setDur] = useState(0);

  // Fixed pseudo-waveform from the URL so each note looks the same every time.
  const bars = Array.from({ length: 28 }, (_, i) => 30 + ((i * 37 + (url?.length ?? 7) * 13) % 70));

  return (
    <div className="flex w-64 max-w-full items-center gap-3 rounded-full border border-line bg-surface py-1.5 pr-4 pl-1.5">
      <button disabled={!url} onClick={() => (playing ? audio.current?.pause() : audio.current?.play())}
        className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-teal text-white disabled:opacity-40 dark:text-paper"
        aria-label={playing ? "Pause voice note" : "Play voice note"}>
        {playing ? <Pause size={15} /> : <Play size={15} className="ml-0.5" />}
      </button>
      <div className="flex h-6 flex-1 items-center gap-[2px]" aria-hidden>
        {bars.map((h, i) => (
          <span key={i} className={`w-[3px] rounded-full ${dur && i / bars.length < pos / dur ? "bg-teal" : "bg-line"}`} style={{ height: `${h}%` }} />
        ))}
      </div>
      <span className="font-mono text-[11px] text-muted">{formatDuration(playing || pos ? pos : dur)}</span>
      {url && (
        <audio ref={audio} src={url} preload="metadata"
          onLoadedMetadata={(e) => {
            const a = e.currentTarget;
            // MediaRecorder webm files often report Infinity until scanned once.
            if (a.duration === Infinity) { a.currentTime = 1e9; a.ontimeupdate = () => { a.ontimeupdate = null; setDur(a.duration); a.currentTime = 0; }; }
            else setDur(a.duration);
          }}
          onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
          onEnded={() => { setPlaying(false); setPos(0); }}
          onTimeUpdate={(e) => playing && setPos(e.currentTarget.currentTime)} />
      )}
    </div>
  );
}
