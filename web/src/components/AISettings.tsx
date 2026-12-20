import { ExternalLink, KeyRound } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { loadAiStatus, useStore } from "../lib/store";
import type { AIConfig, AIProvider } from "../lib/types";
import { Button, ErrorText, inputClass } from "./ui";

const PROVIDERS: Record<AIProvider, { name: string; keyUrl: string; model: string; note: string }> = {
  gemini: { name: "Google Gemini", keyUrl: "https://aistudio.google.com/apikey", model: "Provider default",
    note: "Has a free tier. Supports smart search by meaning." },
  openai: { name: "OpenAI", keyUrl: "https://platform.openai.com/api-keys", model: "Provider default",
    note: "Pay as you go. Supports smart search by meaning." },
  anthropic: { name: "Anthropic Claude", keyUrl: "https://console.anthropic.com/settings/keys", model: "Provider default",
    note: "Answers and summaries only. Ask will use keyword search, because Anthropic has no embedding model." },
};

function Meter({ used, cap, label, warn = false }: { used: number; cap: number; label: string; warn?: boolean }) {
  const pct = cap ? Math.min(100, Math.round((used / cap) * 100)) : 0;
  return (
    <div>
      <div className="flex justify-between text-xs text-muted"><span>{label}</span><span>{used}{cap ? ` of ${cap}` : ""}</span></div>
      {cap > 0 && <div className="mt-1 h-1.5 rounded-full bg-sunk"><div className={`h-full rounded-full ${warn && pct > 85 ? "bg-marigold" : "bg-teal"}`} style={{ width: `${pct}%` }} /></div>}
    </div>
  );
}

export default function AISettings() {
  const slug = useStore((s) => s.ws!.slug);
  const [cfg, setCfg] = useState<AIConfig | null>(null);
  const [provider, setProvider] = useState<AIProvider>("gemini");
  const [key, setKey] = useState("");
  const [model, setModel] = useState("");
  const [limit, setLimit] = useState("5000");
  const [baseUrl, setBaseUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");

  function apply(c: AIConfig) {
    setCfg(c);
    if (c.own_key) { setProvider(c.own_key.provider); setModel(c.own_key.model); setLimit(String(c.own_key.daily_call_limit)); setBaseUrl(c.own_key.base_url); }
  }
  useEffect(() => { api<AIConfig>(`/w/${slug}/ai/config/`).then(apply).catch((e) => setError(e.message)); }, [slug]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(""); setMsg("");
    try {
      const c = await api<AIConfig>(`/w/${slug}/ai/config/`, { method: "PUT", json: {
        provider, api_key: key || undefined, model, daily_call_limit: Number(limit), ...(cfg?.self_hosted ? { base_url: baseUrl } : {}),
      } });
      setKey(""); apply(c); loadAiStatus();
      setMsg(key ? "Key checked and saved. New messages will be indexed in the background." : "Settings saved.");
    } catch (err) { setError((err as Error).message); }
    setBusy(false);
  }

  async function remove() {
    if (!window.confirm("Remove your API key? This workspace goes back to the shared demo AI, which has a small daily limit.")) return;
    setBusy(true); setError(""); setMsg("");
    try { apply(await api<AIConfig>(`/w/${slug}/ai/config/`, { method: "DELETE" })); setKey(""); loadAiStatus(); setMsg("Key removed."); }
    catch (err) { setError((err as Error).message); }
    setBusy(false);
  }

  if (!cfg) return <p className="py-6 text-sm text-muted">{error || "Loading…"}</p>;
  const own = cfg.own_key;
  const p = PROVIDERS[provider];
  const idx = cfg.semantic.indexed;
  const used = cfg.usage_today[cfg.source === "own" ? "own" : "platform"];

  return (
    <div className="grid gap-6 md:grid-cols-[1fr_300px]">
      <form onSubmit={save} className="space-y-4">
        <div>
          <h3 className="font-display text-lg font-semibold">Use your own AI account</h3>
          <p className="mt-1 text-sm text-muted">
            AI features run on your own API key, so you pay the AI provider directly for what you use and nothing here is limited.
            Without a key, this workspace shares a small free demo.
          </p>
        </div>
        <label className="block text-sm font-medium">Provider
          <select className={`${inputClass} mt-1`} value={provider} onChange={(e) => setProvider(e.target.value as AIProvider)}>
            {(Object.keys(PROVIDERS) as AIProvider[]).map((k) => <option key={k} value={k}>{PROVIDERS[k].name}</option>)}
          </select>
        </label>
        <p className="-mt-2 text-xs text-muted">{p.note}</p>
        <label className="block text-sm font-medium">
          <span className="flex items-center justify-between">API key
            <a href={p.keyUrl} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 text-xs font-normal text-teal hover:underline">
              Get a {p.name} key<ExternalLink size={12} />
            </a>
          </span>
          <input className={`${inputClass} mt-1 font-mono`} type="password" autoComplete="off" spellCheck={false}
            placeholder={own && own.provider === provider ? `Saved (ends in ${own.key_hint})` : "Paste your API key"}
            value={key} onChange={(e) => setKey(e.target.value)} />
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-sm font-medium">Model <span className="font-normal text-muted">(optional)</span>
            <input className={`${inputClass} mt-1`} placeholder={p.model} value={model} onChange={(e) => setModel(e.target.value)} />
          </label>
          <label className="block text-sm font-medium">Daily call limit
            <input className={`${inputClass} mt-1`} inputMode="numeric" value={limit} onChange={(e) => setLimit(e.target.value.replace(/\D/g, ""))} />
          </label>
        </div>
        <p className="-mt-2 text-xs text-muted">Leave the key box empty to keep the saved key. The limit protects your own bill if something loops; use 0 for no limit.</p>
        {cfg.self_hosted && (
          <label className="block text-sm font-medium">Custom API address <span className="font-normal text-muted">(self-hosted only)</span>
            <input className={`${inputClass} mt-1`} placeholder="http://localhost:11434/v1" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} />
          </label>
        )}
        <p className="flex gap-2 rounded-lg bg-sunk p-3 text-xs text-muted">
          <KeyRound size={14} className="mt-px shrink-0" />
          <span>Your key is checked with the provider, then stored encrypted. It is never shown again and is only used for this workspace. Message text goes to the provider you choose, only when someone uses an AI feature.</span>
        </p>
        <ErrorText>{error}</ErrorText>
        {msg && <p className="text-sm text-teal">{msg}</p>}
        <div className="flex items-center justify-between gap-3">
          {own ? <button type="button" onClick={remove} disabled={busy} className="text-sm text-danger hover:underline">Remove key</button> : <span />}
          <Button disabled={busy || (!key && !own)}>{busy ? "Checking…" : key ? "Check and save key" : "Save"}</Button>
        </div>
      </form>

      <aside className="space-y-4 rounded-xl border border-line bg-surface p-4 text-sm md:self-start">
        <div>
          <div className="font-mono text-[11px] tracking-wide text-muted uppercase">Running on</div>
          <p className="mt-1 font-medium">
            {cfg.source === "own" ? `Your ${PROVIDERS[cfg.provider as AIProvider]?.name ?? cfg.provider} key`
              : cfg.source === "platform" ? "Shared demo AI" : "Nothing yet"}
          </p>
          {cfg.source === "" && <p className="mt-1 text-xs text-muted">{cfg.platform_available ? "" : "This server has no demo AI. Add a key to turn the AI features on."}</p>}
        </div>
        {cfg.source !== "" && (
          <div className="space-y-3">
            <Meter used={used.calls} cap={cfg.source === "platform" ? cfg.limits.platform_daily_calls : own?.daily_call_limit ?? 0} label="Requests today" warn />
            {cfg.source === "platform" && <Meter used={used.embeds} cap={cfg.limits.platform_daily_embeds} label="Messages indexed today" warn />}
          </div>
        )}
        <div>
          <div className="font-mono text-[11px] tracking-wide text-muted uppercase">Ask search</div>
          {cfg.semantic.available ? (
            <>
              <p className="mt-1 font-medium">Finds by meaning and by words</p>
              {idx && <><Meter used={idx.done} cap={idx.total} label="Messages indexed" />
                {idx.done < idx.total && <p className="mt-1 text-xs text-muted">Indexing continues in the background. Until then, newer messages are found by words only.</p>}</>}
            </>
          ) : (
            <p className="mt-1 text-muted">{!cfg.semantic.postgres ? "Keyword search only: this server isn't running Postgres with pgvector."
              : cfg.source === "" ? "Needs an AI account."
              : provider === "anthropic" && cfg.source === "own" ? "Keyword search only: Anthropic has no embedding model." : "Keyword search only."}</p>
          )}
        </div>
      </aside>
    </div>
  );
}
