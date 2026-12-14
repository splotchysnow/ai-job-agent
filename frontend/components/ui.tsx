'use client';

import { useState } from 'react';

/** Score bands shared by every page so colors mean the same thing everywhere. */
export function scoreTone(score: number, threshold = 65) {
  if (score >= threshold) return { text: 'text-good', bg: 'bg-good-soft', stroke: 'var(--good)', label: 'Strong fit' };
  if (score >= threshold - 20) return { text: 'text-mid', bg: 'bg-mid-soft', stroke: 'var(--mid)', label: 'Partial fit' };
  return { text: 'text-low', bg: 'bg-low-soft', stroke: 'var(--low)', label: 'Weak fit' };
}

export function ScoreRing({ score, threshold, size = 96 }: { score: number; threshold?: number; size?: number }) {
  const tone = scoreTone(score, threshold);
  const stroke = size >= 80 ? 7 : 5;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const offset = c * (1 - Math.max(0, Math.min(100, score)) / 100);

  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90" aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--line)" strokeWidth={stroke} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={tone.stroke}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={offset}
          style={{ transition: 'stroke-dashoffset 700ms cubic-bezier(0.2, 0.7, 0.2, 1)' }}
        />
      </svg>
      <div className="absolute inset-0 grid place-items-center">
        <span
          className={`font-mono font-semibold tabular-nums ${tone.text}`}
          style={{ fontSize: size >= 80 ? 26 : 16 }}
          aria-label={`Match score ${score} out of 100`}
        >
          {score}
        </span>
      </div>
    </div>
  );
}

export function ScoreBadge({ score, threshold }: { score: number; threshold?: number }) {
  const tone = scoreTone(score, threshold);
  return (
    <span className={`inline-flex min-w-11 justify-center rounded-full px-2.5 py-1 font-mono text-[13px] font-semibold tabular-nums ${tone.bg} ${tone.text}`}>
      {score}
    </span>
  );
}

export function Toggle({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <label className={`inline-flex items-center gap-2.5 select-none ${disabled ? 'opacity-50' : 'cursor-pointer'}`}>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative h-[22px] w-[38px] shrink-0 rounded-full transition-colors ${checked ? 'bg-accent' : 'bg-line-strong'}`}
      >
        <span
          className={`absolute top-[3px] h-4 w-4 rounded-full bg-white shadow-sm transition-all ${checked ? 'left-[19px]' : 'left-[3px]'}`}
        />
      </button>
      <span className="text-sm text-ink-soft">{label}</span>
    </label>
  );
}

export function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        navigator.clipboard.writeText(text);
        setCopied(true);
        setTimeout(() => setCopied(false), 1800);
      }}
      className={`btn btn-ghost text-xs ${copied ? '!text-good' : ''}`}
    >
      {copied ? '✓ Copied' : label}
    </button>
  );
}

export function ErrorBanner({ message, onClose }: { message: string; onClose: () => void }) {
  return (
    <div
      role="alert"
      className="rise mb-6 flex items-start justify-between gap-4 rounded-2xl border border-low/25 bg-low-soft px-4 py-3 text-sm text-low"
    >
      <span className="select-text">{message}</span>
      <button onClick={onClose} className="shrink-0 opacity-70 hover:opacity-100" aria-label="Dismiss error">
        ✕
      </button>
    </div>
  );
}

export function Spinner({ className = '' }: { className?: string }) {
  return (
    <span
      className={`inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-r-transparent ${className}`}
      aria-hidden
    />
  );
}

export function PageHeader({ eyebrow, title, subtitle }: { eyebrow: string; title: React.ReactNode; subtitle: string }) {
  return (
    <div className="mb-10 max-w-2xl">
      <p className="eyebrow mb-3">{eyebrow}</p>
      <h1 className="font-display text-[44px] leading-[1.05] tracking-tight text-ink sm:text-[56px]">{title}</h1>
      <p className="mt-4 text-[15px] leading-relaxed text-muted">{subtitle}</p>
    </div>
  );
}
